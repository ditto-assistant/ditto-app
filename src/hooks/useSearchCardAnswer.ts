import { createSignal, onCleanup } from "solid-js"
import { onGenUIResponse } from "@/lib/genUIEvents"
import { cancelPrompt, prompt } from "@/api/LLM"
import { SEARCH_CARD_SURFACE_CONTEXT } from "@/api/sessions"
import { useActiveGraphKgID } from "@/hooks/useActiveGraph"
import { useAuth } from "@/hooks/useAuth"
import { matchGenerativeCard } from "@/components/chat-message/GenerativeCardRuntime"
import {
  answerCardFromText,
  PROVISIONAL_CARD_UI_ID,
} from "@/components/v2/v2SearchCardMerge"

export type SearchCardAnswerStatus = "idle" | "working" | "ready" | "error"

/** How many prior exchanges ride along with a follow-up ask. */
const TRANSCRIPT_CONTEXT_TURNS = 5

/**
 * Boil a gen_ui card down to the text a follow-up needs: title, summary, and
 * the rows it showed. The full card JSON is transport, not context — resending
 * it whole would spend the window on component ids and a2ui bindings.
 */
export function searchCardDigest(rawCard: string): string {
  try {
    const parsed = JSON.parse(rawCard) as {
      title?: unknown
      summary?: unknown
      sections?: Array<{
        title?: unknown
        body?: unknown
        items?: Array<{ label?: unknown; description?: unknown }>
      }>
    }
    const lines: string[] = []
    if (typeof parsed.title === "string" && parsed.title) {
      lines.push(parsed.title)
    }
    if (typeof parsed.summary === "string" && parsed.summary) {
      lines.push(parsed.summary)
    }
    for (const section of parsed.sections ?? []) {
      if (typeof section.title === "string" && section.title) {
        lines.push(section.title + ":")
      }
      if (typeof section.body === "string" && section.body) {
        lines.push(section.body)
      }
      for (const item of section.items ?? []) {
        if (typeof item.label === "string" && item.label) {
          const description =
            typeof item.description === "string" && item.description
              ? ` — ${item.description}`
              : ""
          lines.push(`- ${item.label}${description}`)
        }
      }
    }
    return lines.join("\n").slice(0, 2000)
  } catch {
    return ""
  }
}

/**
 * True when a card is a mid-turn placeholder — the "working on it" card the
 * answer policy has the model send while it gathers. A turn must never END on
 * one of these: the user reported staring at "Working" forever because the
 * model wrote its findings as prose (which this surface discards) and the
 * status card was the last gen_ui it sent.
 */
export function isInterimStatusCard(rawCard: string): boolean {
  try {
    const parsed = JSON.parse(rawCard) as { state?: unknown }
    return parsed.state === "working"
  } catch {
    return false
  }
}

/** Retrieval happens once per turn, so its row has a fixed id. */
const SEED_STEP_ID = "seed-memories"

/** One step of the search turn, as it happens. */
export interface SearchStep {
  id: string
  /** Raw tool name, e.g. "search_memories". */
  name: string
  /** Human-readable label for the row. */
  label: string
  status: "running" | "done"
}

/**
 * Turn a snake_case (or MCP-prefixed) tool name into something a person reads.
 * "search_memories" -> "Searching memories"; "heyditto__fetch_memories" ->
 * "Fetching memories". Unknown tools still render as words rather than an id.
 */
export function searchStepLabel(name: string): string {
  const bare = name.split("__").pop() ?? name
  const words = bare.replace(/[_-]+/g, " ").trim()
  if (!words) return "Working"
  const [verb, ...rest] = words.split(" ")
  const gerund = VERB_GERUNDS[verb.toLowerCase()]
  const tail = rest.join(" ")
  if (gerund) return tail ? `${gerund} ${tail}` : gerund
  return words.charAt(0).toUpperCase() + words.slice(1)
}

// Only the verbs the search turn actually reaches for. Anything else falls
// back to the raw words, which reads fine and never invents a wrong tense.
const VERB_GERUNDS: Record<string, string> = {
  search: "Searching",
  fetch: "Fetching",
  list: "Listing",
  read: "Reading",
  get: "Reading",
  aggregate: "Counting",
  save: "Saving",
  create: "Creating",
  update: "Updating",
}

export interface SearchCardAnswer {
  /** Raw `gen_ui` tool output, ready for renderGenerativeCard. */
  card: () => string | null
  status: () => SearchCardAnswerStatus
  error: () => string
  /**
   * Always null. Search turns are not saved, so there is no thread to deep
   * link into. Kept on the shape so callers do not have to special-case it.
   */
  sessionID: () => null
  /** The query the running or finished turn was asked, for the queued bubble. */
  askedQuery: () => string
  /**
   * What Ditto is doing right now, in order.
   *
   * The turn already streamed this — `prompt` has exposed onToolCalls /
   * onToolCallCompleted all along and this surface simply dropped them, so a
   * search that fans out across memories, files and connectors showed one
   * unchanging spinner for its whole duration. Surfacing the steps is the
   * difference between "it is thinking" and "it is reading your files".
   */
  steps: () => SearchStep[]
  ask: (query: string) => Promise<void>
  /** Abandon the running turn so the user can retry without waiting it out. */
  cancel: () => void
  /**
   * Put a previously answered search back on screen: its queued bubble and its
   * card, with NO turn fired.
   *
   * This is what makes Search history cheap. The card was stored whole, so
   * replaying it costs nothing and returns the exact answer the user saw --
   * re-asking would spend a turn to produce a differently-worded one.
   */
  restore: (query: string, card: string) => void
  clear: () => void
  /** Clear AND forget the flow's context. What "New search" means. */
  reset: () => void
}

/**
 * Runs one Search-pane query through the ephemeral Search card session and
 * exposes the generative card it produces.
 *
 * Why this does not reuse the composer: `ComposeContext.handleSubmit` sends to
 * whichever thread the composer is currently pointed at, and the composer is
 * owned by chat. Driving it from the Search surface would mean pushing pinned
 * thread state through SendMessage — the component AGENTS.md flags hardest as
 * part of the scroll/focus regression surface. Calling `prompt` directly keeps
 * this surface's traffic entirely out of the chat composer's state machine.
 *
 * The backend requires gen_ui via tool_choice for turns carrying
 * SEARCH_CARD_SURFACE_CONTEXT (behind the gen_ui flag), so the answer arrives
 * as a tool result rather than prose. Streamed text is intentionally dropped:
 * this surface renders cards, not bubbles.
 */
export function useSearchCardAnswer(): SearchCardAnswer {
  const { user } = useAuth()
  const activeKgID = useActiveGraphKgID()

  const [card, setCard] = createSignal<string | null>(null)
  const [status, setStatus] = createSignal<SearchCardAnswerStatus>("idle")
  const [error, setError] = createSignal("")
  const [askedQuery, setAskedQuery] = createSignal("")
  const [steps, setSteps] = createSignal<SearchStep[]>([])
  // What was asked and answered so far in THIS search flow. Search turns are
  // sessionless by design — nothing is persisted, so the backend's short-term
  // memory (which is session-scoped) has nothing to recall and every follow-up
  // arrived cold: answering a card's question re-asked the original question
  // from scratch. The surface holds its own tail instead and sends it along.
  let transcript: Array<{ asked: string; answered: string }> = []

  const noteToolCalls = (calls: { id: string; name: string }[]): void => {
    if (calls.length === 0) return
    setSteps((current) => {
      const seen = new Set(current.map((step) => step.id))
      const added = calls
        .filter((call) => !seen.has(call.id))
        .map((call) => ({
          id: call.id,
          name: call.name,
          label: searchStepLabel(call.name),
          status: "running" as const,
        }))
      return added.length > 0 ? [...current, ...added] : current
    })
  }

  const completeToolCall = (id: string, name: string): void => {
    setSteps((current) => {
      if (current.some((step) => step.id === id)) {
        return current.map((step) =>
          step.id === id ? { ...step, status: "done" as const } : step
        )
      }
      // Some providers only announce a call once it finishes; show it done
      // rather than dropping the only evidence the work happened.
      return [
        ...current,
        { id, name, label: searchStepLabel(name), status: "done" as const },
      ]
    })
  }

  // Only the newest ask may write results. Without this, a slow first query can
  // land after a faster second one and overwrite the card the user is reading.
  let requestSeq = 0
  let disposed = false
  /**
   * Whether a prompt is still open server-side.
   *
   * Deliberately NOT `status() === "working"`. Status is UI state and flips to
   * "ready" the moment the gen_ui tool result streams in — but the turn keeps
   * running until the stream ends, so a card is interactive while its own
   * prompt is still in flight. Submitting in that window hit the backend's
   * single-prompt lock and surfaced as "HTTP 409: already streaming".
   */
  let promptInFlight = false
  onCleanup(() => {
    disposed = true
  })

  /**
   * The uiId of the card currently on screen, so this surface claims only its
   * own responses and leaves chat's cards to the chat composer.
   */
  const currentUiId = (): string | null => {
    const raw = card()
    if (!raw) return null
    try {
      const parsed = JSON.parse(raw) as { uiId?: unknown }
      return typeof parsed.uiId === "string" ? parsed.uiId : null
    } catch {
      return null
    }
  }

  // The Search panel renders cards outside the chat composer, which is the only
  // other listener. Without this, pressing an action or sending a reply here
  // produced "The active composer is not ready" — nothing had claimed the
  // event. A reply continues the search as another sessionless turn.
  onCleanup(
    onGenUIResponse(
      async (request) => {
        void ask(request.response)
        return { status: "started" }
      },
      (request) => {
        // While Ditto works the panel shows the placeholder card, whose uiId
        // is not the answer's. Replying to it still has to reach this surface.
        if (request.uiId === PROVISIONAL_CARD_UI_ID) return true
        const owned = currentUiId()
        return owned !== null && request.uiId === owned
      }
    )
  )

  const clear = (): void => {
    requestSeq += 1
    setCard(null)
    setError("")
    setAskedQuery("")
    setSteps([])
    setStatus("idle")
  }

  /**
   * End the search FLOW, not just the panel.
   *
   * These are different lifetimes and conflating them broke follow-ups: the
   * surface calls `clear()` on every query edit (typing a follow-up included),
   * so hanging the transcript off it erased the context at exactly the moment
   * it was about to be used. Only "New search" ends the flow.
   */
  const reset = (): void => {
    clear()
    transcript = []
  }

  /**
   * Abandons the running turn. Bumping the sequence orphans the in-flight
   * response so a late arrival cannot overwrite what the user sees, and the
   * server-side stop keeps the turn from running on unattended. The query is
   * kept so the user can retry it without retyping.
   */
  const cancel = (): void => {
    if (status() !== "working") return
    requestSeq += 1
    setStatus("idle")
    promptInFlight = false
    void cancelPrompt()
  }

  /**
   * Replays a stored answer. Bumping the sequence is what makes this safe while
   * a turn is in flight: the running ask is orphaned, so it cannot land later
   * and overwrite the entry the user just opened.
   */
  const restore = (query: string, card: string): void => {
    requestSeq += 1
    // A turn may still be open server-side. Restoring is a deliberate
    // abandonment of it, and leaving it running would hold the backend's
    // single-prompt lock against the user's next search.
    if (promptInFlight) {
      promptInFlight = false
      void cancelPrompt()
    }
    setError("")
    setAskedQuery(query)
    setCard(card)
    setStatus("ready")
    const digest = searchCardDigest(card)
    transcript = digest ? [{ asked: query, answered: digest }] : []
  }

  const ask = async (query: string): Promise<void> => {
    const trimmed = query.trim()
    if (!trimmed) {
      clear()
      return
    }
    const userID = user()?.uid
    if (!userID) return

    // A re-ask supersedes the previous turn: without this stop, the old
    // stream kept running server-side, the new request tripped the backend's
    // single-prompt lock (208), and the user saw an empty "no answer" while
    // the superseded stream delivered the real card to a stale sequence.
    if (promptInFlight) {
      try {
        await cancelPrompt()
      } catch {
        // The lock also frees when the old stream ends on its own.
      }
      promptInFlight = false
    }

    const seq = ++requestSeq
    const isCurrent = (): boolean => seq === requestSeq && !disposed

    setStatus("working")
    setError("")
    setAskedQuery(trimmed)
    setSteps([])

    const contextTail = transcript.slice(-TRANSCRIPT_CONTEXT_TURNS)
    promptInFlight = true
    try {
      let received: string | null = null
      // Kept so a prose answer can still be turned into a card. Without this
      // the answer is discarded: this surface renders cards, not bubbles.
      let streamedText = ""
      await prompt({
        textCallback: (chunk) => {
          streamedText = chunk
        },
        // The server retrieves memories for the turn before the model runs and
        // streams what it seeded. That is real work the panel can otherwise
        // never show: the first turn of a Search forces the gen_ui tool, so a
        // simple search can answer with NO tool calls at all and the step list
        // would sit empty. This is always true and always available.
        onSeedMemories: (seed) => {
          if (!isCurrent()) return
          const count = seed.memories?.length ?? 0
          if (count === 0) return
          setSteps((current) =>
            current.some((step) => step.id === SEED_STEP_ID)
              ? current
              : [
                  {
                    id: SEED_STEP_ID,
                    name: "seed_memories",
                    label: `Recalled ${count} ${count === 1 ? "memory" : "memories"}`,
                    status: "done" as const,
                  },
                  ...current,
                ]
          )
        },
        onToolCalls: (calls) => {
          if (isCurrent()) noteToolCalls(calls)
        },
        onToolCallCompleted: (id, name) => {
          if (isCurrent()) completeToolCall(id, name)
        },
        // The tail of this search flow rides along as a separate text part.
        // Without it a follow-up ("the second one", "closer to downtown")
        // reads as a brand-new question: search turns are sessionless, so
        // session-scoped short-term memory has nothing for them.
        // The QUERY must be the FIRST text part. The backend's
        // UserTextInput() takes the first text part as "the" query and feeds
        // it to retrieval embedding AND the search-history writer — with the
        // context first, history stored the whole context blob as the query
        // (which then leaked into recents chips, the queued bubble, and the
        // composer on restore) and retrieval embedded the blob instead of
        // what the user asked.
        input:
          contextTail.length > 0
            ? [
                { type: "text", content: trimmed },
                {
                  type: "text",
                  content:
                    "For context, earlier in this search session:\n" +
                    contextTail
                      .map(
                        (turn) =>
                          `User searched: ${turn.asked}\n` +
                          `You answered:\n${turn.answered}`
                      )
                      .join("\n---\n"),
                },
              ]
            : [{ type: "text", content: trimmed }],
        // No session: the backend skips persistence entirely for a Search-card
        // turn, so there is no thread to target and nothing is written.
        sessionId: null,
        kgID: activeKgID(),
        surfaceContext: SEARCH_CARD_SURFACE_CONTEXT,
        clientMessageID: crypto.randomUUID(),
        onToolResult: (toolResult) => {
          // Keep only gen_ui. A forced tool_choice still leaves the model free
          // to call search_memories first, and those results are inputs to the
          // card, not the card itself.
          if (matchGenerativeCard(toolResult.output)?.kind !== "gen_ui") return
          received = toolResult.output
          // Render each card as it lands, but stay "working" until the turn
          // actually ends. The backend's answer policy makes searches
          // two-phase — a brief status card while it gathers, then the real
          // answer — and flipping to "ready" on the FIRST card hid the live
          // steps and the Stop button for all of phase two: the user stared
          // at a static "Working" card with no evidence anything was moving
          // and no way out.
          if (isCurrent()) setCard(toolResult.output)
        },
      })

      if (!isCurrent()) return
      const finish = (card: string, answeredForContext: string): void => {
        setCard(card)
        setStatus("ready")
        // Record the exchange once, from the FINAL answer — digesting the
        // interim status card would waste a transcript slot on "working on
        // it" and could evict a real earlier exchange.
        if (answeredForContext) {
          transcript = [
            ...transcript.slice(-(TRANSCRIPT_CONTEXT_TURNS - 1)),
            { asked: trimmed, answered: answeredForContext },
          ]
        }
      }

      if (received !== null && !isInterimStatusCard(received)) {
        finish(received, searchCardDigest(received))
        return
      }

      // The turn ended without a real answer card: either no gen_ui at all
      // (flag off, or the model ignored the forced choice on retry paths), or
      // the model's LAST card was the mid-turn status placeholder and it wrote
      // its actual findings as prose. Both looked like a search stuck on
      // "Working" forever. The prose is real — wrap it in a card rather than
      // discard it. A Search always ends in Gen UI.
      const synthesized = answerCardFromText(trimmed, streamedText)
      if (synthesized) {
        finish(synthesized, streamedText.slice(0, 2000))
        return
      }
      if (received !== null) {
        // A status card and no prose: nothing better to show, but pretending
        // the search finished would be a lie. Say so and offer the way out.
        setStatus("error")
        setError("Ditto didn’t finish this search. Try sending it again.")
        return
      }
      setStatus("error")
      setError("Ditto did not return an answer for this search.")
    } catch (caught) {
      if (!isCurrent()) return
      setStatus("error")
      setError(
        caught instanceof Error
          ? caught.message
          : "Ditto could not answer that."
      )
    } finally {
      // Only the newest ask owns the flag; a superseded turn unwinding later
      // must not report the live one as finished.
      if (seq === requestSeq) promptInFlight = false
    }
  }

  return {
    card,
    status,
    error,
    sessionID: () => null,
    askedQuery,
    steps,
    ask,
    cancel,
    restore,
    reset,
    clear,
  }
}
