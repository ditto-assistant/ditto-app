import { createSignal } from "solid-js"
import type { ComposerContextMention } from "@/lib/contextMentions"
import { retainPendingSessionDraft } from "@/lib/draftSessionRetention"

/** An action's unsent user draft, held only in this tab across a remount. */
export type ActionDraftRecovery = {
  identity: string
  uid: string
  draft: string
  placed: string
  images: Array<string | File>
  documents: File[]
  audios: File[]
  mentions: ComposerContextMention[]
}

export const MAX_RECOVERIES_PER_IDENTITY = 5
export const RECOVERY_TTL_MS = 30 * 60 * 1000

type Entry = { data: ActionDraftRecovery; savedAt: number; release: () => void }
const recoveries = new Map<string, Entry[]>()
const [recoveryRevision, setRecoveryRevision] = createSignal(0)
export const actionDraftRecoveryRevision = recoveryRevision

const isExpired = (entry: Entry, now: number) =>
  now - entry.savedAt >= RECOVERY_TTL_MS

const forgetEntry = (identity: string, entry: Entry) => {
  const entries = recoveries.get(identity)
  if (!entries) return
  const remaining = entries.filter((value) => value !== entry)
  if (remaining.length) recoveries.set(identity, remaining)
  else recoveries.delete(identity)
  setRecoveryRevision((value) => value + 1)
}

export function rememberActionDraftRecovery(
  data: ActionDraftRecovery,
  now = Date.now()
): void {
  if (!data.uid) return
  const entry: Entry = { data, savedAt: now, release: () => {} }
  entry.release = retainPendingSessionDraft(data.uid, () =>
    forgetEntry(data.identity, entry)
  )
  const existing = recoveries.get(data.identity) ?? []
  const retained =
    existing.length >= MAX_RECOVERIES_PER_IDENTITY
      ? existing.slice(existing.length - MAX_RECOVERIES_PER_IDENTITY + 1)
      : existing
  recoveries.set(data.identity, [...retained, entry])
  setRecoveryRevision((value) => value + 1)
}

export function countActionDraftRecoveries(
  identity: string,
  now = Date.now()
): number {
  const entries = recoveries.get(identity)
  if (!entries?.length) return 0
  let count = 0
  for (const entry of entries) {
    if (!isExpired(entry, now)) count++
  }
  return count
}

export function pruneExpiredActionDraftRecoveries(now = Date.now()): number {
  let pruned = 0
  for (const [identity, entries] of recoveries) {
    const kept: Entry[] = []
    for (const entry of entries) {
      if (isExpired(entry, now)) {
        entry.release()
        pruned++
      } else {
        kept.push(entry)
      }
    }
    if (kept.length === 0) recoveries.delete(identity)
    else if (kept.length !== entries.length) recoveries.set(identity, kept)
  }
  if (pruned > 0) setRecoveryRevision((value) => value + 1)
  return pruned
}

export function takeActionDraftRecoveries(
  identity: string,
  now = Date.now()
): ActionDraftRecovery[] {
  const entries = recoveries.get(identity)
  if (!entries) return []
  recoveries.delete(identity)
  const active: ActionDraftRecovery[] = []
  for (const entry of entries) {
    entry.release()
    if (!isExpired(entry, now)) active.push(entry.data)
  }
  setRecoveryRevision((value) => value + 1)
  return active
}
