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
//
// A saved pair deleted from the feed gets a tombstone too
// (`rememberDeletedMessage`), already marked deleted: the delete endpoint
// answers before the pair is gone and a page fetch in flight writes back the
// rows it read earlier, so without it the row came back (2026-11-24).

import { createSignal } from "solid-js"
import { deleteConversation } from "@/api/userContent"
import { PENDING_DELETES_STORAGE_PREFIX } from "@/lib/accountStorage"
import { dispatchMemoryUpdated } from "@/lib/memoryEvents"
import {
  messageRenderAliases,
  onMessageRenderKeyLinked,
} from "@/lib/messageRenderKeys"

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
  /** Every retry of a saved pair's delete failed; the next load tries again. */
  onDeleteFailed?: (pairID: string) => void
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
// Work already started in this page, keyed `<uid>:<id>`, so a rename seen
// twice (cache updaters may run more than once) or an account round trip
// never sends a second cancel or delete while one is in flight.
const startedCancels = new Set<string>()
const startedDeletes = new Set<string>()

const [revision, setRevision] = createSignal(0, { ownedWrite: true })
const bump = () => setRevision((value) => value + 1)

const storageKey = (uid: string) => PENDING_DELETES_STORAGE_PREFIX + uid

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
        entry.ids.every((id: unknown) => typeof id === "string") &&
        Array.isArray(entry.deleted) &&
        entry.deleted.every((id: unknown) => typeof id === "string") &&
        (entry.kgID === undefined || typeof entry.kgID === "string") &&
        (entry.agentID === undefined || typeof entry.agentID === "string") &&
        typeof entry.createdAt === "number" &&
        now - entry.createdAt < TOMBSTONE_TTL_MS
    )
  } catch {
    return []
  }
}

/** Whether the tombstone still has work: no saved pair yet, or one undeleted. */
const isPendingTombstone = (entry: Tombstone) =>
  !entry.ids.some((id) => !isUnsavedMessageId(id)) ||
  entry.ids.some((id) => !isUnsavedMessageId(id) && !entry.deleted.includes(id))

function prune(now: number): void {
  const fresh = tombstones.filter(
    (entry) => now - entry.createdAt < TOMBSTONE_TTL_MS
  )
  // The cap only ever drops finished tombstones; one still waiting on a
  // cancel or a pair delete is kept until it expires. The newest finished one
  // is always kept: it can be a delete confirmed a moment ago whose pair an
  // in-flight page is about to write back.
  const pending = fresh.filter(isPendingTombstone)
  const finished = fresh.filter((entry) => !isPendingTombstone(entry))
  const room = Math.max(1, MAX_TOMBSTONES - pending.length)
  const keptFinished = new Set(finished.slice(finished.length - room))
  tombstones = fresh.filter(
    (entry) => isPendingTombstone(entry) || keptFinished.has(entry)
  )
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

/** The chat on screen, as the composer reports it. */
export const openChatScope = (): PendingDeleteScope =>
  host.currentScope?.() ?? {}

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

/**
 * Whether a failed turn's row was deleted while saving. `turnID` is a server
 * turn id (`remote-<turnID>`) or the clientMessageID of a send that failed
 * before its acknowledgement (`sending-<clientMessageID>`).
 */
export function isTurnPendingDelete(turnID: string): boolean {
  return (
    !!turnID &&
    (isMessagePendingDelete(`remote-${turnID}`) ||
      isMessagePendingDelete(`sending-${turnID}`))
  )
}

function startTurnCancel(entry: Tombstone, id: string): void {
  const turnID = id.slice("remote-".length)
  const key = `${activeUid}:${turnID}`
  if (!turnID || startedCancels.has(key)) return
  const cancel = host.cancelTurn
  // No canceller yet: setPendingDeleteHost retries when one registers.
  if (!cancel) return
  startedCancels.add(key)
  // Best effort: a turn that already finished nacks, and then its saved pair
  // arrives as a rename and is deleted instead.
  void cancel(turnID, { agentID: entry.agentID, graphID: entry.kgID }).catch(
    (error: unknown) => {
      console.warn("[pendingMessageDeletes] cancel failed", turnID, error)
      // No cancel is in flight any more: let a later load or host retry it.
      startedCancels.delete(key)
    }
  )
}

function startPairDelete(entry: Tombstone, pairID: string): void {
  const uid = activeUid
  const key = `${uid}:${pairID}`
  if (startedDeletes.has(key)) return
  startedDeletes.add(key)
  const attempt = async (index: number): Promise<void> => {
    // A retry timer can outlive an account switch: never act for another.
    // Releasing the claim lets this account's next load start it again.
    if (uid !== activeUid) {
      startedDeletes.delete(key)
      return
    }
    // Another delete of this pair was confirmed meanwhile.
    if ((findTombstone(pairID) ?? entry).deleted.includes(pairID)) {
      startedDeletes.delete(key)
      return
    }
    const remove = host.deletePair ?? deleteSavedPair
    let confirmed = false
    try {
      confirmed = await remove(pairID, entry.kgID)
    } catch (error) {
      console.warn("[pendingMessageDeletes] delete failed", pairID, error)
    }
    if (uid !== activeUid) {
      startedDeletes.delete(key)
      return
    }
    if (confirmed) {
      // The account may have been reloaded meanwhile: mark the live entry.
      const live = findTombstone(pairID) ?? entry
      if (!live.deleted.includes(pairID)) live.deleted.push(pairID)
      persist()
      return
    }
    const delay = DELETE_RETRY_DELAYS_MS[index]
    // Out of retries: the tombstone keeps the row hidden here, and the next
    // load of this account tries the delete again.
    if (delay === undefined) {
      startedDeletes.delete(key)
      host.onDeleteFailed?.(pairID)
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
  const scope = openChatScope()
  const entry: Tombstone = {
    ids: [id],
    deleted: [],
    kgID: options.kgID ?? scope.graphID,
    agentID: scope.agentID,
    createdAt: now,
  }
  // The row may have been renamed between opening the confirmation and
  // confirming it (the turn saved meanwhile): act on every id it has had.
  for (const alias of messageRenderAliases(id))
    if (!entry.ids.includes(alias)) entry.ids.push(alias)
  tombstones.push(entry)
  prune(now)
  persist()
  bump()
  // A turn that already has its saved pair needs no cancel, only the delete.
  if (hasSavedId(entry)) {
    for (const alias of entry.ids)
      if (!isUnsavedMessageId(alias)) startPairDelete(entry, alias)
  } else for (const alias of entry.ids) follow(entry, alias)
}

/**
 * Hide a saved pair the server has accepted a delete for. The delete endpoint
 * answers before the pair is gone, and a page fetch already in flight writes
 * back the rows it read before the delete, so either can draw the pair again;
 * this tombstone keeps it out of the feed until it expires.
 */
export function rememberDeletedMessage(
  pairID: string,
  options: { now?: number } = {}
): void {
  if (!pairID || isUnsavedMessageId(pairID)) return
  // A row deleted while saving whose own delete gave up (or is still
  // retrying): this delete is confirmed, so no later load sends it again.
  const tracked = findTombstone(pairID)
  if (tracked) {
    if (!tracked.deleted.includes(pairID)) {
      tracked.deleted.push(pairID)
      persist()
    }
    return
  }
  const now = options.now ?? Date.now()
  tombstones.push({ ids: [pairID], deleted: [pairID], createdAt: now })
  prune(now)
  persist()
  bump()
}

/** Record that `newId` is the same turn as the tombstoned `knownId`. */
function link(newId: string, knownId: string): void {
  const entry = findTombstone(knownId)
  if (!entry || entry.ids.includes(newId)) return
  entry.ids.push(newId)
  persist()
  queueMicrotask(bump)
  follow(entry, newId)
}

// A tombstoned row renamed (sending → remote → saved pair) keeps its
// tombstone under the new id, and the new id is acted on.
onMessageRenderKeyLinked((savedId, firstId) => link(savedId, firstId))

/**
 * A queue row names the pair its turn saved (`metadata.resultPairID`). After
 * a reload no rename links a deleted turn to that pair, so the feed reports
 * the queue's link here: the pair is hidden and deleted.
 */
export function linkPendingDeleteTurn(
  turnID: string,
  pairID: string,
  clientMessageID = ""
): void {
  if (!pairID || isUnsavedMessageId(pairID)) return
  if (turnID) link(pairID, `remote-${turnID}`)
  if (clientMessageID) link(pairID, `sending-${clientMessageID}`)
}

export function resetPendingMessageDeletesForTesting(): void {
  host = {}
  activeUid = ""
  tombstones = []
  startedCancels.clear()
  startedDeletes.clear()
  bump()
}
