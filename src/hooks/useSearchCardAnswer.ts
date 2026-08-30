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
    setStatus("idle")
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
        input: [{ type: "text", content: trimmed }],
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
          if (isCurrent()) {
            setCard(toolResult.output)
            setStatus("ready")
          }
        },
      })

      if (!isCurrent()) return
      if (received === null) {
        // The model can answer in prose despite the forced tool choice, and
        // the flag may be off entirely. Either way the answer is real, so it
        // is piped into a card here rather than thrown away — a Search always
        // ends in Gen UI.
        const synthesized = answerCardFromText(trimmed, streamedText)
        if (synthesized) {
          setCard(synthesized)
          setStatus("ready")
          return
        }
        setStatus("error")
        setError("Ditto did not return an answer for this search.")
      }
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
    ask,
    cancel,
    restore,
    clear,
  }
}
