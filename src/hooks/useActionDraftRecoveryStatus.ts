import { createMemo, onMount } from "solid-js"
import {
  type ActionDraftRecovery,
  actionDraftRecoveryRevision,
  countActionDraftRecoveries,
  pruneExpiredActionDraftRecoveries,
  takeActionDraftRecoveries,
} from "@/lib/actionDraftRecovery"

export type UseActionDraftRecoveryStatusOptions = {
  autoRecoverOnVisible?: boolean
}

/**
 * Tracks pending in-memory draft recoveries for the active composer surface
 * and prunes stale entries when the tab returns to the foreground.
 */
export function useActionDraftRecoveryStatus(
  identity: () => string,
  onRecover: (items: ActionDraftRecovery[]) => void,
  options?: UseActionDraftRecoveryStatusOptions
) {
  const scopedIdentity = identity()

  const pendingCount = createMemo(() => {
    void actionDraftRecoveryRevision()
    return countActionDraftRecoveries(scopedIdentity)
  })

  const recover = (): boolean => {
    const items = takeActionDraftRecoveries(scopedIdentity)
    if (!items.length) return false
    onRecover(items)
    return true
  }

  onMount(() => {
    if (typeof document === "undefined") return
    const handleVisibilityChange = () => {
      if (document.visibilityState !== "visible") return
      pruneExpiredActionDraftRecoveries()
      if (options?.autoRecoverOnVisible) {
        recover()
      }
    }
    document.addEventListener("visibilitychange", handleVisibilityChange)
  })

  return {
    pendingCount,
    recover,
  }
}
