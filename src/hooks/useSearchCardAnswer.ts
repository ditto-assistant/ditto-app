import { createSignal, onCleanup } from "solid-js"
import { onGenUIResponse } from "@/lib/genUIEvents"
import { prompt } from "@/api/LLM"
import {
  isActiveSearchCardSession,
  reusableSearchCardSession,
  SEARCH_CARD_SURFACE_CONTEXT,
  searchCardSessionMetadata,
  withSearchCardMetadata,
} from "@/api/sessions"
import { useActiveGraphKgID } from "@/hooks/useActiveGraph"
import { useAuth } from "@/hooks/useAuth"
import { useThreads } from "@/hooks/useThreads"
import { matchGenerativeCard } from "@/components/chat-message/GenerativeCardRuntime"
import { PROVISIONAL_CARD_UI_ID } from "@/components/v2/v2SearchCardMerge"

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
/**
 * The Search session, shared by every mount of this hook for the lifetime of
 * the tab. Search turns are meant to be ephemeral: they leave cards in the
 * drawer, not a trail of chats in the sidebar. Holding the id here means a
 * surface remount — or a second search before the sessions query has settled —
 * reuses the same session instead of minting another one.
 */
let sharedSearchSession: { uid: string; id: string } | null = null

/**
 * The session id also persists locally.
 *
 * In-memory reuse only survives while the tab lives, and finding the session
 * again after a reload depends on its searchCard marker surviving the round
 * trip through the sessions list. When it does not, every reload minted
 * another "Search" thread. Pinning the id here makes reuse independent of
 * that: worst case the marker is missing and the session is merely visible,
 * rather than duplicated.
 */
const SESSION_KEY_PREFIX = "ditto:v2:search-session:"

function readPinnedSession(uid: string): string | null {
  if (!uid) return null
  try {
    return localStorage.getItem(SESSION_KEY_PREFIX + uid)
  } catch {
    return null
  }
}

function pinSession(uid: string, id: string): void {
  if (!uid) return
  try {
    localStorage.setItem(SESSION_KEY_PREFIX + uid, id)
  } catch {
    /* best-effort; a lost pin costs one extra session, not correctness */
  }
}
/** In-flight create, so two quick searches cannot race into two sessions. */
let pendingSearchSession: Promise<string> | null = null

/** Test-only: the shared session outlives any single component. */
export function resetSharedSearchSession(): void {
  sharedSearchSession = null
  pendingSearchSession = null
}

export function useSearchCardAnswer(): SearchCardAnswer {
  const { user } = useAuth()
  const { sessions, createThread, updateThread } = useThreads()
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
    // Keyed by uid: signing in as someone else must not reuse the previous
    // account's Search session.
    const uid = user()?.uid ?? ""
    if (sharedSearchSession && sharedSearchSession.uid !== uid) {
      sharedSearchSession = null
    }
    const existing =
      sessionID() ?? sharedSearchSession?.id ?? readPinnedSession(uid)
    if (existing) {
      sharedSearchSession = { uid, id: existing }
      setSessionID(existing)
      return existing
    }
    if (pendingSearchSession) {
      const id = await pendingSearchSession
      setSessionID(id)
      return id
    }

    // Prefer a Search session the user already has, so a reload does not add
    // one per query.
    const reusable = reusableSearchCardSession(sessions(), "", null)
    if (reusable) {
      sharedSearchSession = { uid, id: reusable.id }
      pinSession(uid, reusable.id)
      setSessionID(reusable.id)
      return reusable.id
    }

    pendingSearchSession = (async () => {
      const session = await createThread({
        title: "Search",
        metadata: {
          searchCard: { version: 1 as const, state: "active" as const },
        },
        clientRequestID: `search-card:${crypto.randomUUID()}`,
      })
      // The create response does not always echo metadata back, and the
      // marker is what keeps this session out of the chat sidebar — without
      // it a Search turn looks like a normal chat named "Search". Patch it
      // when the response comes back unmarked, the same fallback the Cards
      // surface uses.
      if (!isActiveSearchCardSession(session)) {
        try {
          await updateThread(session.id, {
            metadata: searchCardSessionMetadata(
              withSearchCardMetadata(session)
            ),
          })
        } catch {
          // A visible Search row is worse than ideal but still usable; the
          // answer itself does not depend on the marker.
        }
      }
      return session.id
    })()

    try {
      const id = await pendingSearchSession
      sharedSearchSession = { uid, id }
      pinSession(uid, id)
      setSessionID(id)
      return id
    } finally {
      pendingSearchSession = null
    }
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
        // While Ditto works the panel shows the placeholder card, whose uiId
        // is not the answer's. Replying to it still has to reach this surface:
        // without claiming it the reply went unclaimed and surfaced as "The
        // active composer is not ready".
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
