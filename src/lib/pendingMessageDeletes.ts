// Deleting a chat message that is still saving (ditto-app#4064).
//
// A sent turn renders under client-only ids before it has a saved pair:
// `sending-<clientMessageID>` until the server acknowledges it,
// `remote-<turnID>` while it is queued or running, `pending-<ts>` on the
// legacy stream path. None of them can be deleted server-side. Delete used to
// refuse them ("try again once it has saved"); now it tombstones the row here:
//
// - the row is hidden from the feed at once and stays hidden through
//   refetches, websocket projections and reloads (tombstones are kept in
//   localStorage per account for a day);
// - a turn the server has named (`remote-<turnID>`) is cancelled. A queued
//   turn then never runs and leaves nothing behind; a running one is stopped,
//   but the backend still saves the stopped pair;
// - so whenever the row is renamed to its saved pair id, that pair is
//   deleted for real.
//
// Every rename of a turn's id goes through `rememberMessageRenderKey`, which
// is how a tombstone follows a row from one id to the next.

import { createSignal } from "solid-js"
import { deleteConversation } from "@/api/userContent"
import { dispatchMemoryUpdated } from "@/lib/memoryEvents"
import { onMessageRenderKeyLinked } from "@/lib/messageRenderKeys"

const STORAGE_PREFIX = "ditto:pending-message-deletes:"
const TOMBSTONE_TTL_MS = 24 * 60 * 60 * 1000
const MAX_TOMBSTONES = 100
const DELETE_RETRY_DELAYS_MS = [1_000, 4_000, 15_000]

const PLACEHOLDER_PREFIXES = ["pending-", "remote-", "sending-"] as const

/** Whether `id` names a turn that has no saved pair yet. */
export function isUnsavedMessageId(id: string | null | undefined): boolean {
  if (!id) return false
  return PLACEHOLDER_PREFIXES.some((prefix) => id.startsWith(prefix))
}

export interface PendingDeleteScope {
  /** The thread (agent) the turn belongs to; "main" for the main chat. */
  agentID?: string
  /** Exact graph of the turn; "" is the personal main graph. */
  graphID?: string
}

interface Tombstone {
  /** Every id this turn has had: the first client id, then its renames. */
  ids: string[]
  /** Saved pair ids whose server delete has completed. */
  deleted: string[]
  kgID?: string
  agentID?: string
  createdAt: number
}

export interface PendingDeleteHost {
  /** The chat the user is looking at when they press Delete. */
  currentScope?: () => PendingDeleteScope
  /** Cancel a queued or running turn. */
  cancelTurn?: (turnID: string, scope: PendingDeleteScope) => Promise<unknown>
  /** Delete a saved pair. Resolves true when the server confirmed it. */
  deletePair?: (pairID: string, kgID: string | undefined) => Promise<boolean>
}

async function deleteSavedPair(
  pairID: string,
  kgID: string | undefined
): Promise<boolean> {
  const result = kgID
    ? await deleteConversation(pairID, kgID)
    : await deleteConversation(pairID)
  if (result instanceof Error || !result.success) return false
  // Drops the pair from every cached conversation view.
  dispatchMemoryUpdated({
    memoryId: pairID,
    action: "deleted",
    ...(kgID !== undefined ? { kgID } : {}),
  })
  return true
}

let host: PendingDeleteHost = {}
let activeUid = ""
let tombstones: Tombstone[] = []
// Work already started in this page, so a rename seen twice (cache updaters
// may run more than once) never sends a second cancel or delete.
const startedCancels = new Set<string>()
const startedDeletes = new Set<string>()

const [revision, setRevision] = createSignal(0, { ownedWrite: true })
const bump = () => setRevision((value) => value + 1)

const storageKey = (uid: string) => STORAGE_PREFIX + uid

function persist(): void {
  if (!activeUid) return
  try {
    if (tombstones.length === 0) localStorage.removeItem(storageKey(activeUid))
    else localStorage.setItem(storageKey(activeUid), JSON.stringify(tombstones))
  } catch {
    /* Storage is best effort; the in-memory tombstone still hides the row. */
  }
}

function readStored(uid: string, now: number): Tombstone[] {
  try {
    const raw = localStorage.getItem(storageKey(uid))
    if (!raw) return []
    const parsed: unknown = JSON.parse(raw)
    if (!Array.isArray(parsed)) return []
    return parsed.filter(
      (entry): entry is Tombstone =>
        !!entry &&
        Array.isArray(entry.ids) &&
        Array.isArray(entry.deleted) &&
        typeof entry.createdAt === "number" &&
        now - entry.createdAt < TOMBSTONE_TTL_MS
    )
  } catch {
    return []
  }
}

function prune(now: number): void {
  tombstones = tombstones
    .filter((entry) => now - entry.createdAt < TOMBSTONE_TTL_MS)
    .slice(-MAX_TOMBSTONES)
}

/**
 * Load this account's tombstones. Called with the signed-in uid; a different
 * account never sees (or acts on) another's tombstones. Saved pairs whose
 * delete had not completed before a reload are deleted again.
 */
export function loadPendingDeletesForAccount(
  uid: string,
  now = Date.now()
): void {
  if (uid === activeUid) return
  activeUid = uid
  startedCancels.clear()
  startedDeletes.clear()
  tombstones = uid ? readStored(uid, now) : []
  prune(now)
  bump()
  for (const entry of tombstones) {
    for (const id of entry.ids)
      if (!isUnsavedMessageId(id) && !entry.deleted.includes(id))
        startPairDelete(entry, id)
    // The cancel may not have reached the server before the reload. Sending
    // it again is harmless: a turn already canceled or finished nacks.
    retryUnsavedCancels(entry)
  }
}

/** Whether the turn has reached its saved pair id. */
const hasSavedId = (entry: Tombstone) =>
  entry.ids.some((id) => !isUnsavedMessageId(id))

function retryUnsavedCancels(entry: Tombstone): void {
  if (hasSavedId(entry)) return
  for (const id of entry.ids)
    if (id.startsWith("remote-")) startTurnCancel(entry, id)
}

export function setPendingDeleteHost(next: PendingDeleteHost): () => void {
  host = next
  // Turns deleted while no canceller was registered are cancelled now.
  if (next.cancelTurn)
    for (const entry of tombstones) retryUnsavedCancels(entry)
  return () => {
    if (host === next) host = {}
  }
}

function findTombstone(id: string): Tombstone | undefined {
  return tombstones.find((entry) => entry.ids.includes(id))
}

/**
 * Whether the row `id` was deleted while it was still saving. Reactive: reads
 * a revision signal, so a feed filtering with it updates when a row is added.
 */
export function isMessagePendingDelete(id: string): boolean {
  revision()
  return !!id && !!findTombstone(id)
}

/** Remove rows deleted while saving. Returns `messages` when none match. */
export function withoutPendingDeletes<T extends { id: string }>(
  messages: T[]
): T[] {
  revision()
  if (tombstones.length === 0) return messages
  const hidden = messages.filter((message) => !!findTombstone(message.id))
  return hidden.length === 0
    ? messages
    : messages.filter((message) => !findTombstone(message.id))
}

/** Whether a failed turn's `remote-<turnID>` row was deleted while saving. */
export function isTurnPendingDelete(turnID: string): boolean {
  return !!turnID && isMessagePendingDelete(`remote-${turnID}`)
}

function startTurnCancel(entry: Tombstone, id: string): void {
  const turnID = id.slice("remote-".length)
  if (!turnID || startedCancels.has(turnID)) return
  const cancel = host.cancelTurn
  // No canceller yet: setPendingDeleteHost retries when one registers.
  if (!cancel) return
  startedCancels.add(turnID)
  // Best effort: a turn that already finished nacks, and then its saved pair
  // arrives as a rename and is deleted instead.
  void cancel(turnID, { agentID: entry.agentID, graphID: entry.kgID }).catch(
    (error: unknown) => {
      console.warn("[pendingMessageDeletes] cancel failed", turnID, error)
    }
  )
}

function startPairDelete(entry: Tombstone, pairID: string): void {
  if (startedDeletes.has(pairID)) return
  startedDeletes.add(pairID)
  const uid = activeUid
  const attempt = async (index: number): Promise<void> => {
    const remove = host.deletePair ?? deleteSavedPair
    let confirmed = false
    try {
      confirmed = await remove(pairID, entry.kgID)
    } catch (error) {
      console.warn("[pendingMessageDeletes] delete failed", pairID, error)
    }
    if (uid !== activeUid) return
    if (confirmed) {
      if (!entry.deleted.includes(pairID)) entry.deleted.push(pairID)
      persist()
      return
    }
    const delay = DELETE_RETRY_DELAYS_MS[index]
    // Out of retries: the tombstone keeps the row hidden here, and the next
    // load of this account tries the delete again.
    if (delay === undefined) {
      startedDeletes.delete(pairID)
      return
    }
    setTimeout(() => void attempt(index + 1), delay)
  }
  // Out of the caller's stack: renames are reported from cache updaters.
  queueMicrotask(() => void attempt(0))
}

function follow(entry: Tombstone, id: string): void {
  if (id.startsWith("remote-")) startTurnCancel(entry, id)
  else if (!isUnsavedMessageId(id) && !entry.deleted.includes(id))
    startPairDelete(entry, id)
}

/**
 * Delete a message that is still saving: hide it now, cancel its turn when
 * the server has named one, and delete its pair once it is saved.
 */
export function requestPendingMessageDelete(
  id: string,
  options: { kgID?: string; now?: number } = {}
): void {
  if (!id || findTombstone(id)) return
  const now = options.now ?? Date.now()
  const scope = host.currentScope?.() ?? {}
  const entry: Tombstone = {
    ids: [id],
    deleted: [],
    kgID: options.kgID ?? scope.graphID,
    agentID: scope.agentID,
    createdAt: now,
  }
  tombstones.push(entry)
  prune(now)
  persist()
  bump()
  follow(entry, id)
}

// A tombstoned row renamed (sending → remote → saved pair) keeps its
// tombstone under the new id, and the new id is acted on.
onMessageRenderKeyLinked((savedId, firstId) => {
  const entry = findTombstone(firstId)
  if (!entry || entry.ids.includes(savedId)) return
  entry.ids.push(savedId)
  persist()
  queueMicrotask(bump)
  follow(entry, savedId)
})

export function resetPendingMessageDeletesForTesting(): void {
  host = {}
  activeUid = ""
  tombstones = []
  startedCancels.clear()
  startedDeletes.clear()
  bump()
}
