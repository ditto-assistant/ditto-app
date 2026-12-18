import { createSignal } from "solid-js"

export type DraftSyncEntry = {
  accountId: string
  threadId: string
  body: string
  updatedAt: number
  revision: number
}

const STORAGE_PREFIX = "ditto:draft-sync:v1:"
const MAX_DRAFTS_PER_ACCOUNT = 50

const pendingDrafts = new Map<string, DraftSyncEntry>()
const [draftSyncRevision, setDraftSyncRevision] = createSignal(0)

function entryKey(accountId: string, threadId: string): string {
  return `${accountId}\0${threadId}`
}

function storageKey(accountId: string): string {
  return `${STORAGE_PREFIX}${accountId}`
}

function isValidEntry(value: unknown, accountId: string): value is DraftSyncEntry {
  if (typeof value !== "object" || value === null) return false
  const record = value as Record<string, unknown>
  return (
    record.accountId === accountId &&
    typeof record.threadId === "string" &&
    record.threadId.length > 0 &&
    typeof record.body === "string" &&
    typeof record.updatedAt === "number" &&
    Number.isFinite(record.updatedAt) &&
    typeof record.revision === "number" &&
    Number.isInteger(record.revision) &&
    record.revision >= 1
  )
}

function persistAccountBucket(accountId: string): void {
  if (typeof window === "undefined") return
  const entries = Array.from(pendingDrafts.values())
    .sort((a, b) => b.updatedAt - a.updatedAt)
    .slice(0, MAX_DRAFTS_PER_ACCOUNT)
  try {
    if (entries.length === 0) {
      window.localStorage.removeItem(storageKey(accountId))
    } else {
      window.localStorage.setItem(storageKey(accountId), JSON.stringify(entries))
    }
  } catch {
    // Ignore storage quota or private-browsing write failures.
  }
}

export function hydrateDraftBuffer(accountId: string): void {
  if (!accountId || typeof window === "undefined") return
  try {
    const raw = window.localStorage.getItem(storageKey(accountId))
    if (!raw) return
    const parsed: unknown = JSON.parse(raw)
    if (!Array.isArray(parsed)) return
    let changed = false
    for (const item of parsed) {
      if (!isValidEntry(item, accountId)) continue
      const key = entryKey(accountId, item.threadId)
      const existing = pendingDrafts.get(key)
      if (!existing || item.updatedAt > existing.updatedAt) {
        pendingDrafts.set(key, item)
        changed = true
      }
    }
    if (changed) setDraftSyncRevision((value) => value + 1)
  } catch {
    // Ignore malformed storage payloads.
  }
}

export function queueDraftSync(
  accountId: string,
  threadId: string,
  body: string,
  nowMs: number = Date.now()
): DraftSyncEntry | null {
  if (!accountId || !threadId) return null
  const key = entryKey(accountId, threadId)
  const existing = pendingDrafts.get(key)
  const next: DraftSyncEntry = {
    accountId,
    threadId,
    body,
    updatedAt: nowMs,
    revision: (existing?.revision ?? 0) + 1,
  }
  pendingDrafts.set(key, next)
  persistAccountBucket(accountId)
  setDraftSyncRevision((value) => value + 1)
  return next
}

export function listPendingDrafts(accountId: string): DraftSyncEntry[] {
  draftSyncRevision()
  if (!accountId) return []
  const result: DraftSyncEntry[] = []
  for (const entry of pendingDrafts.values()) {
    if (entry.accountId === accountId) result.push(entry)
  }
  return result.sort((a, b) => a.updatedAt - b.updatedAt)
}

export function pendingDraftCount(accountId: string): number {
  draftSyncRevision()
  if (!accountId) return 0
  let count = 0
  for (const entry of pendingDrafts.values()) {
    if (entry.accountId === accountId) count += 1
  }
  return count
}

export function pruneExpiredDrafts(
  accountId: string,
  nowMs: number,
  maxAgeMs: number
): number {
  if (!accountId || maxAgeMs <= 0) return 0
  const cutoff = nowMs - maxAgeMs
  let removed = 0
  for (const [key, entry] of pendingDrafts) {
    if (entry.accountId === accountId && entry.updatedAt < cutoff) {
      pendingDrafts.delete(key)
      removed += 1
    }
  }
  if (removed > 0) {
    persistAccountBucket(accountId)
    setDraftSyncRevision((value) => value + 1)
  }
  return removed
}

export async function flushPendingDrafts(
  accountId: string,
  send: (entry: DraftSyncEntry) => Promise<void>
): Promise<number> {
  const snapshot = listPendingDrafts(accountId)
  if (snapshot.length === 0) return 0
  let flushed = 0
  for (const entry of snapshot) {
    try {
      await send(entry)
      pendingDrafts.delete(entryKey(accountId, entry.threadId))
      flushed += 1
    } catch {
      break
    }
  }
  if (flushed > 0) {
    persistAccountBucket(accountId)
    setDraftSyncRevision((value) => value + 1)
  }
  return flushed
}
