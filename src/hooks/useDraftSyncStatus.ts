import { type Accessor, createEffect, createSignal, onCleanup } from "solid-js"
import {
  type DraftSyncEntry,
  flushPendingDrafts,
  hydrateDraftBuffer,
  pendingDraftCount,
  pruneExpiredDrafts,
} from "@/lib/draftSyncBuffer"

const DEFAULT_POLL_INTERVAL_MS = 30_000
const DEFAULT_MAX_DRAFT_AGE_MS = 7 * 24 * 60 * 60 * 1000

export type DraftSyncStatusOptions = {
  accountId: Accessor<string | null | undefined>
  sendDraft: (entry: DraftSyncEntry) => Promise<void>
  pollIntervalMs?: number
  maxDraftAgeMs?: number
}

export function useDraftSyncStatus(options: DraftSyncStatusOptions) {
  const [syncing, setSyncing] = createSignal(false)

  createEffect(() => {
    const accountId = options.accountId()
    if (!accountId) return

    let disposed = false
    hydrateDraftBuffer(accountId)
    pruneExpiredDrafts(
      accountId,
      Date.now(),
      options.maxDraftAgeMs ?? DEFAULT_MAX_DRAFT_AGE_MS
    )

    const runFlush = async () => {
      if (disposed || syncing()) return
      if (pendingDraftCount(accountId) === 0) return
      setSyncing(true)
      try {
        await flushPendingDrafts(accountId, options.sendDraft)
      } finally {
        if (!disposed) setSyncing(false)
      }
    }

    const handleOnline = () => {
      void runFlush()
    }

    window.addEventListener("online", handleOnline)
    window.setInterval(
      () => {
        void runFlush()
      },
      options.pollIntervalMs ?? DEFAULT_POLL_INTERVAL_MS
    )

    onCleanup(() => {
      disposed = true
      window.removeEventListener("online", handleOnline)
    })
  })

  return {
    syncing,
    pendingCount: () => {
      const accountId = options.accountId()
      return accountId ? pendingDraftCount(accountId) : 0
    },
  }
}
