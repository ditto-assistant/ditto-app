import { createEffect, type Accessor } from "solid-js"
import {
  clearPendingLinkHandoff,
  readPendingLinkHandoff,
  type PendingLinkHandoff
} from "../lib/pendingLinkHandoff"

export interface UsePendingLinkHandoffOptions {
  resolveTarget: (
    accountID: string,
    record: PendingLinkHandoff
  ) => Promise<string | null>
  onHandoff: (resolvedPath: string) => void
}

/**
 * Replays a saved deep-link handoff once the active account is available and
 * clears the entry after resolving the target route.
 */
export function usePendingLinkHandoff(
  accountID: Accessor<string | undefined>,
  options: UsePendingLinkHandoffOptions
): void {
  createEffect(() => {
    const uid = accountID()
    if (!uid) return

    const record = readPendingLinkHandoff(uid)
    if (!record) return

    void options.resolveTarget(uid, record).then((resolved) => {
      if (!resolved) return
      clearPendingLinkHandoff(uid)
      options.onHandoff(resolved)
    })
  })
}
