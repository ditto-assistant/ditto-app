import { Accessor } from "solid-js"
import { useComposerDraft } from "@/hooks/useComposerDraft"
import { useActiveGraphState } from "@/hooks/useActiveGraph"
import { newThreadDraftAgentID } from "@/hooks/usePendingAgentThread"
import { useThreads } from "@/hooks/useThreads"
import type { DraftHydration, DraftMeta } from "@/lib/composerDrafts"
import { MAIN_SESSION_ID } from "@/lib/chatSocketBridge"
import { isOptimisticAgentId } from "@/lib/optimisticAgentCreation"
import {
  activeGraphIsStudent,
  isStudentSharedThreadId,
} from "@/lib/studentPrivateThread"
import { isConnectorDittoChatSession } from "@/components/shell/connectorDittoChatState"

interface PromptStorageData {
  /**
   * What the composer should show for the active thread, or undefined while
   * neither a local mirror nor a server answer exists yet. Recomputes if a
   * newer draft arrives from the server; ComposeContext decides whether to
   * apply it, because it alone knows whether the user has typed since.
   */
  hydration: Accessor<DraftHydration | undefined>
  /** The active agent id the draft is scoped to ("main" for the default thread). */
  agentId: Accessor<string>
  /** Stable identity for the exact agent + canonical graph draft. */
  scopeKey: Accessor<string>
  isLoading: boolean
  /** False when the draft could not be mirrored locally, i.e. text is at risk. */
  isDurable: Accessor<boolean>
  savePrompt: (prompt: string, meta?: DraftMeta) => void
  /** Confirmed send or explicit discard — drop the draft, don't just blank it. */
  discardPrompt: () => void
}

/**
 * The Ditto composer's draft, for the active thread.
 *
 * Drafts are keyed by the active thread/agent id ("main" for the default
 * thread; `newThreadDraftAgentID` for a thread not created yet) and the active
 * graph, so the root composer and each thread reply keep their own in-progress
 * text. All of the storage, keying, precedence and flush behaviour lives in
 * `useComposerDraft` / `src/lib/composerDrafts.ts`, shared with the
 * connected-chat composers — this hook is just the Ditto composer's scope.
 */
export function usePromptStorage(): PromptStorageData {
  const threads = useThreads()
  const { activeThreadId } = threads
  const activeGraph = useActiveGraphState()

  // An explicit New Thread has its own draft until its first message creates
  // the thread; keyed as "main" it showed, replaced and consumed Main's.
  const newThreadID = (): string | null =>
    activeThreadId() === null ? newThreadDraftAgentID() : null
  const agentId = (): string =>
    activeThreadId() ?? newThreadID() ?? MAIN_SESSION_ID
  // Students in a Space must never issue GET/PATCH/DELETE draft requests
  // against the shared main thread (which returns 403 while redirecting to
  // their private thread).
  const isStudentSharedTarget = (): boolean =>
    activeGraphIsStudent(activeGraph()) &&
    isStudentSharedThreadId(
      activeThreadId(),
      threads.sidebarAgents?.() ?? [],
      threads.sessions?.() ?? [],
      activeGraph().kgID,
      threads.isPending?.() ?? false
    )
  const draft = useComposerDraft({
    agentID: agentId,
    // The Ditto composer's drafts have always been graph-scoped, and its
    // threads belong to the active graph, so pass it explicitly.
    kgID: () => activeGraph().kgID,
    enabled: () => activeGraph().ready,
    localOnly: () =>
      newThreadID() !== null ||
      isOptimisticAgentId(agentId()) ||
      isStudentSharedTarget(),
  })
  const isPrivateConnectorChat = (): boolean =>
    isConnectorDittoChatSession(agentId())
  const hydration = (): DraftHydration | undefined => {
    const resolved = draft.hydration()
    if (!resolved) return undefined
    const mode = resolved.meta?.composerMode
    const belongsHere = isPrivateConnectorChat()
      ? mode === "ditto"
      : mode !== "thread"
    return belongsHere
      ? resolved
      : {
          prompt: "",
          source: "none",
          updatedAt: resolved.updatedAt,
        }
  }

  return {
    hydration,
    agentId,
    // The underlying endpoint is shared, but ComposeContext must treat a
    // destination switch as a scope switch so provider text cannot remain in
    // the private Ditto box (or vice versa) while the thread id stays equal.
    scopeKey: () =>
      `${draft.scopeKey()}\u0000${isPrivateConnectorChat() ? "ditto" : "chat"}`,
    get isLoading() {
      return draft.isLoading()
    },
    isDurable: draft.isDurable,
    savePrompt: (prompt, meta) =>
      draft.save(
        prompt,
        isPrivateConnectorChat() ? { ...meta, composerMode: "ditto" } : meta
      ),
    discardPrompt: draft.discard,
  }
}
