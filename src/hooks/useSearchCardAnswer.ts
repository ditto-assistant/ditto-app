import { createSignal, onCleanup } from "solid-js"
import { onGenUIResponse } from "@/lib/genUIEvents"
import { prompt } from "@/api/LLM"
import {
  isActiveSearchCardSession,
  reusableSearchCardSession,
  SEARCH_CARD_SURFACE_CONTEXT,
  withSearchCardMetadata,
} from "@/api/sessions"
import { useActiveGraphKgID } from "@/hooks/useActiveGraph"
import { useAuth } from "@/hooks/useAuth"
import { useThreads } from "@/hooks/useThreads"
import { matchGenerativeCard } from "@/components/chat-message/GenerativeCardRuntime"

export type SearchCardAnswerStatus = "idle" | "working" | "ready" | "error"

export interface SearchCardAnswer {
  /** Raw `gen_ui` tool output, ready for renderGenerativeCard. */
  card: () => string | null
  status: () => SearchCardAnswerStatus
  error: () => string
  /** The ephemeral session backing the answer, for deep-linking into chat. */
  sessionID: () => string | null
  ask: (query: string) => Promise<void>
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
  const { sessions, createThread } = useThreads()
  const activeKgID = useActiveGraphKgID()

  const [card, setCard] = createSignal<string | null>(null)
  const [status, setStatus] = createSignal<SearchCardAnswerStatus>("idle")
  const [error, setError] = createSignal("")
  const [sessionID, setSessionID] = createSignal<string | null>(null)

  // Only the newest ask may write results. Without this, a slow first query can
  // land after a faster second one and overwrite the card the user is reading.
  let requestSeq = 0
  let disposed = false
  onCleanup(() => {
    disposed = true
  })

  const ensureSession = async (): Promise<string> => {
    const existing = sessionID()
    if (existing) return existing

    // Prefer a card the user already has, so Search does not accumulate an
    // empty session per query the way a fresh create would.
    const reusable = reusableSearchCardSession(sessions(), "", null)
    if (reusable) {
      setSessionID(reusable.id)
      return reusable.id
    }

    const session = await createThread({
      title: "Search",
      metadata: {
        searchCard: { version: 1 as const, state: "active" as const },
      },
      clientRequestID: `search-card:${crypto.randomUUID()}`,
    })
    // Older backends drop unknown metadata on create. The marker only affects
    // how other surfaces classify the session, and this hook holds the id
    // directly, so a missing marker degrades presentation rather than the
    // answer itself.
    const marked = isActiveSearchCardSession(session)
      ? session
      : withSearchCardMetadata(session)
    setSessionID(marked.id)
    return marked.id
  }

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
  // event. Responses continue the same ephemeral session, so the card can
  // evolve in place.
  onCleanup(
    onGenUIResponse(
      async (request) => {
        void ask(request.response)
        return { status: "started" }
      },
      (request) => {
        const owned = currentUiId()
        return owned !== null && request.uiId === owned
      }
    )
  )

  const clear = (): void => {
    requestSeq += 1
    setCard(null)
    setError("")
    setStatus("idle")
  }

  const ask = async (query: string): Promise<void> => {
    const trimmed = query.trim()
    if (!trimmed) {
      clear()
      return
    }
    const userID = user()?.uid
    if (!userID) return

    const seq = ++requestSeq
    const isCurrent = (): boolean => seq === requestSeq && !disposed

    setStatus("working")
    setError("")

    try {
      const targetSession = await ensureSession()
      if (!isCurrent()) return

      let received: string | null = null
      await prompt({
        input: [{ type: "text", content: trimmed }],
        sessionId: targetSession,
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
        // Reachable when the gen_ui flag is off for this account: the tool is
        // stripped from the catalog, nothing is forced, and the model answers
        // in prose this surface deliberately discards.
        setStatus("error")
        setError(
          "Ditto answered without a card. Gen UI may be off for this account."
        )
      }
    } catch (caught) {
      if (!isCurrent()) return
      setStatus("error")
      setError(
        caught instanceof Error
          ? caught.message
          : "Ditto could not answer that."
      )
    }
  }

  return { card, status, error, sessionID, ask, clear }
}
