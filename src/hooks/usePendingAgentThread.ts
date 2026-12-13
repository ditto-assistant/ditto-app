import { createSignal, untrack } from "solid-js"

/**
 * A thread the user asked for but that does not exist yet.
 *
 * Clicking an agent's write icon does not create a row: the composer opens
 * with this target set, and the first message send creates the thread through
 * `POST /api/v5/chat-agents/{id}/threads`, then sends into it (an unused Main
 * draft writes Main instead; see `main` below). Leaving the
 * composer (opening another thread, switching graphs) clears it, so no empty
 * threads are ever created.
 */
export interface PendingAgentThread {
  agentId: string
  agentName: string
  /**
   * Opened as the Ditto's Main conversation (launch, New chat, Main chat)
   * rather than an explicit New Thread. While that Main has nothing in it the
   * first send writes Main itself instead of creating a child beside it; see
   * `useMainDraftWritesMain`.
   */
  main?: boolean
  /**
   * Opened from the Ditto row in the agents pane: the person picked Ditto
   * itself, so the send continues Ditto's one Main conversation. Never placed
   * into another chat and never a new thread (DITTO-1753).
   */
  continueMain?: boolean
}

const [pendingAgentThread, setPendingAgentThreadSignal] =
  createSignal<PendingAgentThread | null>(null)
const [pendingAgentThreadResetSeq, setPendingAgentThreadResetSeq] =
  createSignal(0)

export function startNewAgentThread(
  target: PendingAgentThread,
  options?: { fresh?: boolean }
) {
  const current = untrack(pendingAgentThread)
  const isExplicitNewThread = !target.main && !target.continueMain
  const restartingSameExplicitNewThread =
    isExplicitNewThread &&
    !!current &&
    !current.main &&
    !current.continueMain &&
    current.agentId === target.agentId
  setPendingAgentThreadSignal(target)
  if (
    isExplicitNewThread &&
    (options?.fresh || restartingSameExplicitNewThread)
  ) {
    setPendingAgentThreadResetSeq((seq) => seq + 1)
  }
}

export function clearPendingAgentThread() {
  setPendingAgentThreadSignal(null)
}

/**
 * Draft identity of the explicit New Thread on screen, or null when the
 * composer writes for a chat that exists. No thread exists yet, so its text
 * cannot be kept under a thread id, and "main" is Main's own draft (FB-120).
 * An explicit New Thread on Main itself counts too: its send creates a thread.
 * Not a server thread id: these drafts live in the local mirror only. A Main
 * draft (Home) sends into Main and keeps sharing Main's draft.
 */
export const NEW_THREAD_DRAFT_PREFIX = "__new_thread__:"

export const newThreadDraftAgentID = (
  pending: PendingAgentThread | null = pendingAgentThread()
): string | null =>
  pending && !pending.main && !pending.continueMain
    ? `${NEW_THREAD_DRAFT_PREFIX}${pending.agentId}`
    : null

export const isNewThreadDraftAgentID = (
  id: string | null | undefined
): boolean => typeof id === "string" && id.startsWith(NEW_THREAD_DRAFT_PREFIX)

/**
 * Personal Main's feed has settled with no pairs. ConversationProvider already
 * loads that feed under a Main draft and publishes the answer here, so where a
 * draft goes costs no request and no Suspense-tracked `.data` read. False while
 * unknown (loading, errored, another graph or thread), which keeps the child
 * thread behavior for every account whose Main may have history.
 */
const [personalMainIsEmpty, setPersonalMainIsEmpty] = createSignal(false)

export {
  pendingAgentThread,
  pendingAgentThreadResetSeq,
  personalMainIsEmpty,
  setPersonalMainIsEmpty,
}
