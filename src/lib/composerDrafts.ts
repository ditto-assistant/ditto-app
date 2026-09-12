/**
 * The canonical client half of Ditto's composer draft storage.
 *
 * The server side is unchanged: drafts live at
 * GET/PATCH/DELETE `/api/v5/agents/{agentID}/draft`, keyed by
 * (user, agent thread, graph), with a JSONB `metadata` object and an
 * `updatedAt` the API already returns. This module adds the two things that
 * endpoint cannot provide on its own:
 *
 *  1. A SYNCHRONOUS local mirror at the same key. The network write is
 *     debounced (a keystroke must not be a request), so on its own the last
 *     ~300 ms of typing dies with the tab — and an offline or failed PATCH
 *     loses everything, since there was never a second copy. The mirror is
 *     written on the keystroke itself, so a reload, a crash, a remount or a
 *     surprise service-worker activation can always be recovered from.
 *  2. A deterministic merge between that mirror and the server's copy, so a
 *     late-arriving GET can never overwrite a newer edit — including the
 *     newer edit "the user emptied this composer", which must not be undone
 *     by a stale non-empty server draft.
 *
 * This is deliberately ONE store with two faces rather than a second draft
 * system: every composer (the Ditto composer via `usePromptStorage`, the
 * connected-chat composers via `useComposerDraft`) goes through these
 * functions, so keys, precedence and flush behaviour cannot drift apart.
 */

import { debounce, type DebouncedReturn } from "perfect-debounce"
import {
  type AgentDraftMetadata,
  deleteAgentDraft,
  saveAgentDraft,
} from "@/api/userDrafts"
import { registerDraftFlush } from "@/lib/draftFlushRegistry"

/** Namespace for every mirrored draft. Bump on an incompatible shape change. */
const DRAFT_KEY_PREFIX = "ditto:composer-draft:v1:"

/** How long a keystroke waits before it becomes a network write. */
const DRAFT_SYNC_DEBOUNCE_MS = 300

/**
 * How long a "this draft was cleared" tombstone is honoured.
 *
 * Discarding writes an EMPTY record rather than removing the key, so a stale
 * server copy cannot resurrect text the user already sent or deleted — see
 * `discardDraft`. A tombstone has no value once the DELETE has certainly been
 * accepted, so it expires rather than accumulating forever.
 */
export const DRAFT_TOMBSTONE_TTL_MS = 7 * 24 * 60 * 60 * 1000

/**
 * Local-mirror key for the Temporary Chats composer.
 *
 * Not a thread id: a temporary chat has no server thread, so this scope is
 * `localOnly` and the name never reaches the drafts endpoint.
 */
export const TEMPORARY_CHAT_DRAFT_AGENT_ID = "__temporary_chat__"

/**
 * Identity of one composer's draft.
 *
 * `agentID` is the thread/agent id — "main" for the default Ditto thread, the
 * thread id for a Ditto thread reply, the connector session id for a
 * connected-chat conversation.
 *
 * `localOnly` marks a composer with no server thread to key a draft to, which
 * today means Temporary Chats: the backend deliberately writes nothing for
 * them, and the drafts endpoint rejects an agent id that is not a real thread.
 * Such a draft lives in the local mirror alone — still this store, still these
 * keys and this flush path, just without the network leg.
 */
export interface DraftScope {
  accountVersion: number
  uid: string
  agentID: string
  /** "" = personal/server-derived. `null` = omit `?kg=` and let the server derive it. */
  kgID: string | null
  localOnly?: boolean
}

/**
 * Everything about a draft that is not its text: staged attachments BY
 * REFERENCE (file bytes are never persisted — see the module docs), the
 * message being replied to, the message being rewritten, and any inserted
 * @mentions. The shape is the v5 endpoint's own `metadata` object, so the
 * schema in `@/api/userDrafts` stays the single source of truth and a round
 * trip through the server cannot silently reshape it.
 */
export type DraftMeta = AgentDraftMetadata

/**
 * Whether a draft's metadata is worth keeping on its own, with no text.
 *
 * A reply target IS content: the user picked a message to answer, and losing
 * that banner is a visible loss even when the textarea was still empty —
 * reported live on 2026-09-12, where the "Replying to …" banner vanished
 * together with the input. `composerMode` deliberately does NOT count; it is a
 * UI preference, not something the user composed.
 */
export const hasRestorableMeta = (meta?: DraftMeta): boolean =>
  !!meta &&
  (!!meta.replyTo ||
    (meta.attachments?.length ?? 0) > 0 ||
    (meta.mentions?.length ?? 0) > 0 ||
    !!meta.editingMessageId)
export type DraftAttachmentRef = NonNullable<DraftMeta["attachments"]>[number]

export interface DraftRecord {
  prompt: string
  /** Client clock (epoch ms) of the edit this record represents. */
  updatedAt: number
  meta?: DraftMeta
}

/**
 * The server's view of a draft, normalised. `updatedAt` is 0 when the API
 * response carried no usable timestamp — an unknown age, which must lose to
 * any local edit rather than silently winning.
 */
export interface ServerDraft {
  prompt: string
  updatedAt: number
  meta?: DraftMeta
}

/** Stable local-mirror key. Account-scoped, so accounts cannot read each other. */
export const draftStorageKey = (scope: DraftScope): string =>
  DRAFT_KEY_PREFIX +
  JSON.stringify([
    scope.accountVersion,
    scope.uid,
    scope.agentID,
    scope.kgID ?? "",
  ])

const storage = (): Storage | null => {
  try {
    if (typeof localStorage === "undefined") return null
    return localStorage
  } catch {
    // Blocked storage (private mode, hardened settings) must not break typing.
    return null
  }
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null

/** Tolerant parse: an unreadable or partial mirror is "no draft", never a throw. */
const parseDraftRecord = (raw: string | null): DraftRecord | null => {
  if (!raw) return null
  try {
    const parsed: unknown = JSON.parse(raw)
    if (!isRecord(parsed)) return null
    const { prompt, updatedAt, meta } = parsed
    if (typeof prompt !== "string") return null
    return {
      prompt,
      updatedAt:
        typeof updatedAt === "number" && Number.isFinite(updatedAt)
          ? updatedAt
          : 0,
      ...(isRecord(meta) ? { meta: meta as DraftMeta } : {}),
    }
  } catch {
    return null
  }
}

export const readLocalDraft = (scope: DraftScope): DraftRecord | null => {
  const store = storage()
  if (!store) return null
  let record: DraftRecord | null = null
  try {
    record = parseDraftRecord(store.getItem(draftStorageKey(scope)))
  } catch {
    return null
  }
  if (!record) return null
  // An expired tombstone is indistinguishable from "no draft here": its only
  // job was to outlive a stale server copy, and it has.
  if (
    record.prompt === "" &&
    !hasRestorableMeta(record.meta) &&
    Date.now() - record.updatedAt > DRAFT_TOMBSTONE_TTL_MS
  ) {
    clearLocalDraft(scope)
    return null
  }
  return record
}

/**
 * Drops the oldest mirrored drafts to make room. Called only after a write
 * failed: the composer the user is typing in right now matters more than an
 * abandoned draft from last week.
 */
const evictOldestDrafts = (store: Storage, keepKey: string): boolean => {
  const entries: Array<{ key: string; updatedAt: number }> = []
  for (let index = 0; index < store.length; index += 1) {
    const key = store.key(index)
    if (!key || !key.startsWith(DRAFT_KEY_PREFIX) || key === keepKey) continue
    entries.push({
      key,
      updatedAt: parseDraftRecord(store.getItem(key))?.updatedAt ?? 0,
    })
  }
  if (entries.length === 0) return false
  entries.sort((a, b) => a.updatedAt - b.updatedAt)
  for (const entry of entries.slice(0, Math.ceil(entries.length / 2))) {
    store.removeItem(entry.key)
  }
  return true
}

/**
 * Mirrors one draft locally, synchronously. Returns whether the bytes are
 * actually durable now, so a caller can tell the user when they are not.
 */
export const writeLocalDraft = (
  scope: DraftScope,
  record: DraftRecord
): boolean => {
  const store = storage()
  if (!store) return false
  const key = draftStorageKey(scope)
  const payload = JSON.stringify(record)
  try {
    store.setItem(key, payload)
    return true
  } catch {
    // Quota: make room once, then give up rather than loop.
    try {
      if (!evictOldestDrafts(store, key)) return false
      store.setItem(key, payload)
      return true
    } catch {
      return false
    }
  }
}

export const clearLocalDraft = (scope: DraftScope): void => {
  const store = storage()
  if (!store) return
  try {
    store.removeItem(draftStorageKey(scope))
  } catch {
    // Nothing to do: a mirror we cannot remove is still account-scoped.
  }
}

/**
 * Removes every mirrored draft that does not belong to the given account.
 *
 * Keys are already account-scoped, so this is not what prevents leakage — it
 * prevents ACCUMULATION, and means a shared device does not keep one user's
 * unsent text on disk after another signs in.
 */
export const pruneDraftsOutsideAccount = (keep: {
  accountVersion: number
  uid: string
}): number => {
  const store = storage()
  if (!store) return 0
  const prefix =
    DRAFT_KEY_PREFIX +
    JSON.stringify([keep.accountVersion, keep.uid]).slice(0, -1)
  const doomed: string[] = []
  try {
    for (let index = 0; index < store.length; index += 1) {
      const key = store.key(index)
      if (!key || !key.startsWith(DRAFT_KEY_PREFIX)) continue
      if (!key.startsWith(prefix)) doomed.push(key)
    }
    for (const key of doomed) store.removeItem(key)
  } catch {
    return 0
  }
  return doomed.length
}

/**
 * Forgets every mirrored draft, for every account.
 *
 * Used by the simulator harnesses, which share one browser profile across
 * scenarios: durable drafts otherwise leak from a scenario that types into a
 * composer into whatever opens that thread next.
 */
export const clearAllLocalDrafts = (): number => {
  const store = storage()
  if (!store) return 0
  const doomed: string[] = []
  try {
    for (let index = 0; index < store.length; index += 1) {
      const key = store.key(index)
      if (key?.startsWith(DRAFT_KEY_PREFIX)) doomed.push(key)
    }
    for (const key of doomed) store.removeItem(key)
  } catch {
    return 0
  }
  return doomed.length
}

type DraftHydrationSource = "local" | "server" | "none"

export interface DraftHydration {
  prompt: string
  meta?: DraftMeta
  source: DraftHydrationSource
  updatedAt: number
}

/**
 * Decides which copy of a draft the composer should show.
 *
 * The rules, in order:
 *  - Nothing anywhere → empty.
 *  - One side only → that side.
 *  - Same text → the server's copy, so `updatedAt` converges and no conflict
 *    is invented out of two identical strings.
 *  - Otherwise the strictly newer `updatedAt` wins, and a tie goes LOCAL:
 *    the local record is the one that may hold an edit whose PATCH never
 *    left the device.
 *
 * The consequence worth stating explicitly: an EMPTY local record beats an
 * older non-empty server draft. "I cleared this" is an edit, and a DELETE
 * that failed offline must not resurrect the text on the next load.
 */
export const resolveDraftHydration = (
  local: DraftRecord | null,
  server: ServerDraft | undefined
): DraftHydration => {
  if (!local && !server) return { prompt: "", source: "none", updatedAt: 0 }
  if (!local && server) {
    return {
      prompt: server.prompt,
      ...(server.meta ? { meta: server.meta } : {}),
      source: "server",
      updatedAt: server.updatedAt,
    }
  }
  if (local && !server) {
    return {
      prompt: local.prompt,
      ...(local.meta ? { meta: local.meta } : {}),
      source: "local",
      updatedAt: local.updatedAt,
    }
  }
  // Identical text on both sides still has to pick the richer metadata: a
  // reply-only draft has prompt "" on both and differs only in its meta.
  const localRecord = local as DraftRecord
  const serverDraft = server as ServerDraft
  if (localRecord.prompt === serverDraft.prompt) {
    return {
      prompt: serverDraft.prompt,
      ...((serverDraft.meta ?? localRecord.meta)
        ? { meta: serverDraft.meta ?? localRecord.meta }
        : {}),
      source: "server",
      updatedAt: Math.max(serverDraft.updatedAt, localRecord.updatedAt),
    }
  }
  if (serverDraft.updatedAt > localRecord.updatedAt) {
    return {
      prompt: serverDraft.prompt,
      ...(serverDraft.meta ? { meta: serverDraft.meta } : {}),
      source: "server",
      updatedAt: serverDraft.updatedAt,
    }
  }
  return {
    prompt: localRecord.prompt,
    ...(localRecord.meta ? { meta: localRecord.meta } : {}),
    source: "local",
    updatedAt: localRecord.updatedAt,
  }
}

// ---------------------------------------------------------------- server sync

interface PendingWrite {
  scope: DraftScope
  record: DraftRecord
  saver: DebouncedReturn<[], void>
}

/**
 * One debounced writer per draft key.
 *
 * Per-key (not one shared debouncer) because perfect-debounce keeps only the
 * last call's arguments: a single writer would let a thread switch made
 * mid-debounce save thread A's text under thread B.
 */
const pending = new Map<string, PendingWrite>()

/** Set by the auth layer so a debounced write can be abandoned if the account changed. */
let writeGuard: ((scope: DraftScope) => boolean) | null = null

export const setDraftWriteGuard = (
  guard: ((scope: DraftScope) => boolean) | null
): void => {
  writeGuard = guard
}

const runWrite = async (key: string): Promise<void> => {
  const entry = pending.get(key)
  if (!entry) return
  pending.delete(key)
  const { scope, record } = entry
  // A debounced write belongs to the account that typed it. If auth moved on
  // before the timer fired, drop it rather than writing A's text as B.
  if (writeGuard && !writeGuard(scope)) return
  const result =
    record.prompt === "" && !hasRestorableMeta(record.meta)
      ? await deleteAgentDraft(scope.agentID, scope.kgID)
      : // An empty prompt with a reply target is still a draft: the v5
        // endpoint stores `metadata`, so PATCH it rather than deleting the row
        // and losing the target.
        await saveAgentDraft(
          scope.agentID,
          scope.kgID,
          record.prompt,
          record.meta
        )
  if (result.err) {
    // The local mirror already holds this text, so a failed write is recoverable
    // rather than lost. Surface it for diagnosis and leave the mirror in place.
    console.error("Error saving draft:", result.err)
  }
}

/**
 * Persists one draft: local mirror NOW, server write soon.
 *
 * Returns false when the local mirror could not be written, which is the only
 * case where the text is genuinely at risk.
 */
export const saveDraft = (scope: DraftScope, record: DraftRecord): boolean => {
  const mirrored = writeLocalDraft(scope, record)
  if (scope.localOnly) return mirrored
  const key = draftStorageKey(scope)
  const existing = pending.get(key)
  if (existing) {
    existing.record = record
    void existing.saver()
    return mirrored
  }
  const saver = debounce(() => runWrite(key), DRAFT_SYNC_DEBOUNCE_MS)
  pending.set(key, { scope, record, saver })
  void saver()
  return mirrored
}

/**
 * Drops a draft everywhere — the confirmed-send and explicit-discard path.
 *
 * The pending debounce is cancelled first so an in-flight keystroke cannot
 * re-create the row a moment after it was deleted.
 *
 * Locally this leaves a TOMBSTONE (an empty record, timestamped now) rather
 * than removing the key, because "I sent that" and "I cleared that" are edits
 * like any other. Without it, a DELETE that fails offline plus a later refetch
 * would put already-sent text back in the composer; with it, the merge rule in
 * `resolveDraftHydration` sees the newer empty record and keeps the composer
 * clear. A local-only draft has no server copy to outlive, so it is simply
 * removed.
 */
export const discardDraft = (scope: DraftScope): void => {
  const key = draftStorageKey(scope)
  pending.get(key)?.saver.cancel()
  pending.delete(key)
  if (scope.localOnly) {
    clearLocalDraft(scope)
    return
  }
  writeLocalDraft(scope, { prompt: "", updatedAt: Date.now() })
  void deleteAgentDraft(scope.agentID, scope.kgID).then((result) => {
    if (result.err) console.error("Error clearing draft:", result.err)
  })
}

/** Cancels pending writes for an account that is going away. */
export const cancelDraftWrites = (): void => {
  for (const entry of pending.values()) entry.saver.cancel()
  pending.clear()
}

/**
 * Writes every pending draft immediately.
 *
 * Called when the page is being hidden or unloaded and before an approved
 * update activation. The local mirror is already durable at this point — this
 * is what keeps the SERVER copy current so the draft survives on the user's
 * other devices too.
 */
export const flushDraftWrites = (): Promise<void> => {
  const keys = [...pending.keys()]
  const writes: Array<Promise<void>> = []
  for (const key of keys) {
    pending.get(key)?.saver.cancel()
    writes.push(runWrite(key))
  }
  return Promise.all(writes).then(() => undefined)
}

/** True while a keystroke is still waiting to become a network write. */
export const hasPendingDraftWrites = (): boolean => pending.size > 0

let unloadFlushInstalled = false

/**
 * Flushes drafts when the page goes away.
 *
 * `pagehide` and `visibilitychange`→hidden, not `beforeunload`: those two are
 * the events mobile browsers actually deliver when an app is backgrounded or
 * killed, and they also cover the bfcache case. Requests are issued with
 * `keepalive` so the browser finishes them after the document is gone.
 */
export const installDraftUnloadFlush = (): (() => void) => {
  if (unloadFlushInstalled || typeof window === "undefined") return () => {}
  unloadFlushInstalled = true
  const flush = () => {
    if (!hasPendingDraftWrites()) return
    void flushDraftWrites()
  }
  const onVisibility = () => {
    if (document.visibilityState === "hidden") flush()
  }
  window.addEventListener("pagehide", flush)
  document.addEventListener("visibilitychange", onVisibility)
  return () => {
    window.removeEventListener("pagehide", flush)
    document.removeEventListener("visibilitychange", onVisibility)
    unloadFlushInstalled = false
  }
}

// Let the update service flush drafts before it activates an update, without
// making it import this module's API dependencies. See draftFlushRegistry.
registerDraftFlush(flushDraftWrites, hasPendingDraftWrites)
