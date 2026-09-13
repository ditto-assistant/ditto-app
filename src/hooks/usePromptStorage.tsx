import { Accessor } from "solid-js"
import { useComposerDraft } from "@/hooks/useComposerDraft"
import { useActiveGraphState } from "@/hooks/useActiveGraph"
import { useThreads } from "@/hooks/useThreads"
import type { DraftHydration, DraftMeta } from "@/lib/composerDrafts"
import { MAIN_SESSION_ID } from "@/lib/chatSocketBridge"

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
 * thread) and the active graph, so the root composer and each thread reply
 * keep their own in-progress text. All of the storage, keying, precedence and
 * flush behaviour lives in `useComposerDraft` / `src/lib/composerDrafts.ts`,
 * shared with the connected-chat composers — this hook is just the Ditto
 * composer's scope.
 */
export function usePromptStorage(): PromptStorageData {
  const { activeThreadId } = useThreads()
  const activeGraph = useActiveGraphState()

  const agentId = (): string => activeThreadId() ?? MAIN_SESSION_ID
  const draft = useComposerDraft({
    agentID: agentId,
    // The Ditto composer's drafts have always been graph-scoped, and its
    // threads belong to the active graph, so pass it explicitly.
    kgID: () => activeGraph().kgID,
    enabled: () => activeGraph().ready,
  })

  return {
    hydration: draft.hydration,
    agentId,
    scopeKey: draft.scopeKey,
    get isLoading() {
      return draft.isLoading()
    },
    isDurable: draft.isDurable,
    savePrompt: draft.save,
    discardPrompt: draft.discard,
  }
}
