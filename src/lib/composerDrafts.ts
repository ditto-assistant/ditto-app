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
import {
  clearTransitionInputs,
  DRAFT_KEY_PREFIX,
  isActiveDraftOwner,
  retainedDirtyDrafts,
  retainedDraftKey,
  setActiveDraftOwner,
} from "@/lib/draftSessionRetention"

/** Local-only backups of admitted remote turns, including unknown/live turns. */
export const REMOTE_TURN_RECOVERY_DRAFT_PREFIX = "remote-recovery:"
/** Pre-delivery uncertainty records; only a receipt or explicit retry retires them. */
export const REMOTE_SUBMISSION_DRAFT_PREFIX = "remote-submission:"
const CONFIRMED_KEY_PREFIX = "ditto:composer-confirmed:v1:"
const CONFIRMED_SWEEP_KEY = "ditto:composer-confirmed-sweep:v1"
const CONFIRMED_SWEEP_BUDGET = 64
const confirmedIntents = new Map<string, number>()
let confirmationSweepCursor = 0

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
  /**
   * This edit has not reached the server yet.
   *
   * `updatedAt` above is a CLIENT clock and the server's is its own, so
   * comparing them decides a conflict by clock skew. While an edit is unsynced
   * there is nothing to compare: it is the newest thing that exists for this
   * scope, whatever either clock says. Cleared, with the server's own
   * timestamp adopted, once a write succeeds -- after which any remaining
   * comparison is server-clock against server-clock.
   */
  dirty?: boolean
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

/** Read only identities from this account/graph's mirror namespace. A sender
 * can snapshot recovery identities before POST without touching newer writes
 * from another tab while that request is in flight.
 */
export function localDraftAgentIDs(
  scope: Pick<DraftScope, "uid" | "accountVersion" | "kgID">,
  { requireReadable = false }: { requireReadable?: boolean } = {}
): string[] {
  const store = storage()
  if (!store) {
    if (requireReadable) throw new Error("Draft storage unavailable")
    return []
  }
  const ids: string[] = []
  try {
    for (let index = 0; index < store.length; index++) {
      const key = store.key(index)
      if (!key?.startsWith(DRAFT_KEY_PREFIX)) continue
      try {
        const parts: unknown = JSON.parse(key.slice(DRAFT_KEY_PREFIX.length))
        if (
          Array.isArray(parts) &&
          parts.length === 4 &&
          parts[0] === scope.accountVersion &&
          parts[1] === scope.uid &&
          typeof parts[2] === "string" &&
          parts[3] === (scope.kgID ?? "")
        )
          ids.push(parts[2])
      } catch {
        // Malformed/unrelated mirror keys are not deletion authority.
      }
    }
  } catch {
    // Most callers can hydrate from memory. Submission fencing instead needs
    // a complete inventory: unreadable storage is never an empty intent list.
    if (requireReadable) throw new Error("Draft storage unavailable")
  }
  return ids
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null

/** Tolerant parse: an unreadable or partial mirror is "no draft", never a throw. */
const parseDraftRecord = (raw: string | null): DraftRecord | null => {
  if (!raw) return null
  try {
    const parsed: unknown = JSON.parse(raw)
    if (!isRecord(parsed)) return null
    const { prompt, updatedAt, meta, dirty } = parsed
    if (typeof prompt !== "string") return null
    return {
      prompt,
      updatedAt:
        typeof updatedAt === "number" && Number.isFinite(updatedAt)
          ? updatedAt
          : 0,
      ...(isRecord(meta) ? { meta: meta as DraftMeta } : {}),
      // Carried through deliberately. This function rebuilds the record field
      // by field, so a field it does not name is written to storage and then
      // dropped on every read -- which made the unsynced flag inert in
      // production while every precedence test still passed. Strict `=== true`
      // because storage is untrusted: anything else means "not unsynced",
      // which falls back to comparing timestamps exactly as before.
      ...(dirty === true ? { dirty: true } : {}),
    }
  } catch {
    return null
  }
}

export const readLocalDraft = (scope: DraftScope): DraftRecord | null => {
  const store = storage()
  const retained = isActiveDraftOwner(scope)
    ? (retainedDirtyDrafts.get(retainedDraftKey(scope)) ?? null)
    : null
  let record: DraftRecord | null = retained
  try {
    const stored = store
      ? parseDraftRecord(store.getItem(draftStorageKey(scope)))
      : null
    if (
      stored &&
      (!retained || (stored.dirty && stored.updatedAt >= retained.updatedAt))
    )
      record = stored
  } catch {
    // An inaccessible store does not erase a session copy.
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
    // Live ACK backups predate the terminal marker. Protect their reserved
    // identity too, so an ordinary draft write cannot evict the only retry copy.
    try {
      const parts: unknown = JSON.parse(key.slice(DRAFT_KEY_PREFIX.length))
      if (
        Array.isArray(parts) &&
        parts.length === 4 &&
        typeof parts[2] === "string" &&
        (parts[2].startsWith(REMOTE_TURN_RECOVERY_DRAFT_PREFIX) ||
          parts[2].startsWith(REMOTE_SUBMISSION_DRAFT_PREFIX))
      )
        continue
    } catch {
      // An unrelated malformed key is still an ordinary eviction candidate.
    }
    const record = parseDraftRecord(store.getItem(key))
    // These markers may be the only proof of an uncertain provider operation.
    // Even malformed marker values are not evidence that it is safe to resend.
    if (
      record?.meta &&
      (Object.hasOwn(record.meta, "connectorSend") ||
        Object.hasOwn(record.meta, "connectorRetry") ||
        Object.hasOwn(record.meta, "remoteRecoveryTerminal"))
    )
      continue
    entries.push({ key, updatedAt: record?.updatedAt ?? 0 })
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
  record: DraftRecord,
  { evictOnQuota = true }: { evictOnQuota?: boolean } = {}
): boolean => {
  const store = storage()
  if (!store) return false
  const key = draftStorageKey(scope)
  const payload = JSON.stringify(record)
  try {
    store.setItem(key, payload)
    retainedDirtyDrafts.delete(retainedDraftKey(scope))
    return true
  } catch {
    // A recovery copy must never evict the person's current unsent input.
    if (!evictOnQuota) return false
    // Quota: make room once, then give up rather than loop.
    try {
      if (!evictOldestDrafts(store, key)) return false
      store.setItem(key, payload)
      retainedDirtyDrafts.delete(retainedDraftKey(scope))
      return true
    } catch {
      return false
    }
  }
}

export const clearLocalDraft = (scope: DraftScope): void => {
  retainedDirtyDrafts.delete(retainedDraftKey(scope))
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
  setActiveDraftOwner(keep)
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
      if (!key.startsWith(prefix)) {
        // An unresolved operation belongs to the same UID across page-local
        // account generation changes. Still remove it when another UID signs in.
        try {
          const parts: unknown = JSON.parse(key.slice(DRAFT_KEY_PREFIX.length))
          if (
            Array.isArray(parts) &&
            parts.length === 4 &&
            parts[0] === 0 &&
            parts[1] === keep.uid &&
            typeof parts[2] === "string" &&
            parts[2].startsWith(REMOTE_SUBMISSION_DRAFT_PREFIX)
          )
            continue
        } catch {
          /* An unrelated malformed mirror remains an ordinary prune candidate. */
        }
        doomed.push(key)
      }
    }
    for (const key of doomed) {
      const record = parseDraftRecord(store.getItem(key))
      try {
        const parts: unknown = JSON.parse(key.slice(DRAFT_KEY_PREFIX.length))
        if (
          record?.dirty &&
          Array.isArray(parts) &&
          parts.length === 4 &&
          typeof parts[1] === "string" &&
          typeof parts[2] === "string" &&
          typeof parts[3] === "string"
        ) {
          const retainedKey = JSON.stringify([parts[1], parts[2], parts[3]])
          const previous = retainedDirtyDrafts.get(retainedKey)
          if (!previous || previous.updatedAt <= record.updatedAt)
            retainedDirtyDrafts.set(retainedKey, record)
        }
      } catch {
        // Do not retain a record with an unknown owner.
      }
      store.removeItem(key)
    }
    // Once the owner is active again, make its unsynced session drafts durable
    // under the current version. Failed storage writes stay in memory.
    for (const [key, record] of retainedDirtyDrafts) {
      const [uid, agentID, kgID] = JSON.parse(key) as [string, string, string]
      if (uid !== keep.uid) continue
      const target = { accountVersion: keep.accountVersion, uid, agentID, kgID }
      // Storage keys do not record `localOnly`, and receipts are qualified by
      // it. Operation IDs are unique, so a receipt under either scope proves
      // the retained edit was already sent.
      const reconciled = reconcileConfirmedConnectorDraft(
        { ...target, localOnly: true },
        reconcileConfirmedConnectorDraft(target, record)
      )
      if (
        record.meta?.connectorSend &&
        !reconciled.meta?.connectorSend &&
        !reconciled.prompt &&
        !hasRestorableMeta(reconciled.meta) &&
        !reconciled.meta?.connectorRetry
      ) {
        retainedDirtyDrafts.delete(key)
        continue
      }
      const current = parseDraftRecord(store.getItem(draftStorageKey(target)))
      if (current?.dirty && current.updatedAt > reconciled.updatedAt) {
        retainedDirtyDrafts.delete(key)
        continue
      }
      writeLocalDraft(target, reconciled, { evictOnQuota: false })
    }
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
  retainedDirtyDrafts.clear()
  clearTransitionInputs()
  setActiveDraftOwner(null)
  confirmedIntents.clear()
  confirmationSweepCursor = 0
  const store = storage()
  if (!store) return 0
  const doomed: string[] = []
  try {
    for (let index = 0; index < store.length; index += 1) {
      const key = store.key(index)
      if (
        key?.startsWith(DRAFT_KEY_PREFIX) ||
        key?.startsWith(CONFIRMED_KEY_PREFIX) ||
        key === CONFIRMED_SWEEP_KEY
      )
        doomed.push(key)
    }
    for (const key of doomed) store.removeItem(key)
  } catch {
    return 0
  }
  return doomed.length
}

// Receipts contain only an account-qualified operation ID, never draft text.
// Unlike draft mirrors, they must outlive an account-version change: a request
// can succeed while its owner's account is inactive, then meet an old server
// draft when that account returns. No network request runs while switched away.
const confirmationKey = (scope: DraftScope, actionId: string) =>
  CONFIRMED_KEY_PREFIX +
  JSON.stringify([
    scope.uid,
    scope.agentID,
    scope.kgID ?? "",
    !!scope.localOnly,
    actionId,
  ])

const sweepConfirmedIntents = (store: Storage, now: number): void => {
  // Advance a persisted cursor so a large shared profile and repeated reloads
  // cannot strand old receipts behind unrelated keys. Bound each send's work.
  const cursor = store.getItem(CONFIRMED_SWEEP_KEY)
  const persisted = Number(cursor)
  if (cursor !== null && Number.isSafeInteger(persisted) && persisted >= 0)
    confirmationSweepCursor = persisted
  const budget = Math.min(store.length, CONFIRMED_SWEEP_BUDGET)
  for (let inspected = 0; inspected < budget && store.length; inspected++) {
    confirmationSweepCursor %= store.length
    const key = store.key(confirmationSweepCursor)
    if (key?.startsWith(CONFIRMED_KEY_PREFIX)) {
      const timestamp = Number(store.getItem(key))
      if (
        !Number.isFinite(timestamp) ||
        timestamp <= 0 ||
        now - timestamp > DRAFT_TOMBSTONE_TTL_MS
      ) {
        store.removeItem(key)
        confirmedIntents.delete(key)
        continue
      }
    }
    confirmationSweepCursor++
  }
  store.setItem(CONFIRMED_SWEEP_KEY, String(confirmationSweepCursor))
}

export const rememberConfirmedConnectorIntent = (
  scope: DraftScope,
  actionId: string
): void => {
  const key = confirmationKey(scope, actionId)
  const now = Date.now()
  // The memory cache is a bounded fallback; durable receipts remain readable
  // from storage until their normal expiry, including after cache eviction.
  for (const [cachedKey, timestamp] of confirmedIntents) {
    if (now - timestamp > DRAFT_TOMBSTONE_TTL_MS)
      confirmedIntents.delete(cachedKey)
  }
  const store = storage()
  if (store) {
    try {
      sweepConfirmedIntents(store, now)
    } catch {
      /* still attempt the new write */
    }
  }
  confirmedIntents.set(key, now)
  if (confirmedIntents.size > 1024)
    confirmedIntents.delete(confirmedIntents.keys().next().value!)
  try {
    store?.setItem(key, String(now))
  } catch {
    /* memory still protects this page */
  }
}

export const reconcileConfirmedConnectorDraft = <
  T extends {
    prompt: string
    meta?: DraftMeta
    updatedAt: number
  },
>(
  scope: DraftScope,
  record: T
): T => {
  const confirmed = (actionId?: string): boolean => {
    if (!actionId) return false
    const key = confirmationKey(scope, actionId)
    let timestamp = confirmedIntents.get(key)
    try {
      timestamp ??= Number(storage()?.getItem(key)) || undefined
    } catch {
      /* use memory */
    }
    if (!timestamp) return false
    if (
      !Number.isFinite(timestamp) ||
      timestamp <= 0 ||
      Date.now() - timestamp > DRAFT_TOMBSTONE_TTL_MS
    ) {
      confirmedIntents.delete(key)
      try {
        storage()?.removeItem(key)
      } catch {
        /* best effort */
      }
      return false
    }
    return true
  }
  if (confirmed(record.meta?.connectorSend?.actionId)) {
    const { connectorSend, ...meta } = record.meta!
    if (meta.connectorRetry?.actionId === connectorSend!.actionId)
      delete meta.connectorRetry
    let prompt = record.prompt
    let payload: unknown
    try {
      payload = JSON.parse(connectorSend!.payload)
    } catch {
      /* older opaque intent */
    }
    if (meta.composerMode !== "ditto" && Array.isArray(payload)) {
      if (
        payload.length === 4 &&
        typeof payload[0] === "string" &&
        typeof payload[1] === "string" &&
        Array.isArray(payload[2]) &&
        Array.isArray(payload[3])
      ) {
        const [text, reply, mentions, attachments] = payload
        if (prompt.trim() === text) prompt = ""
        if (meta.replyTo?.messageId === reply) delete meta.replyTo
        if (meta.mentions) {
          meta.mentions = meta.mentions.filter(
            (mention) =>
              !mentions.some(
                (sent) =>
                  isRecord(sent) &&
                  sent.userId === mention.userId &&
                  sent.label === mention.label
              )
          )
          if (!meta.mentions.length) delete meta.mentions
        }
        if (meta.attachments) {
          meta.attachments = meta.attachments.filter(
            (ref) =>
              !ref.sha256 ||
              !attachments.some(
                (sent) =>
                  Array.isArray(sent) &&
                  sent.length === 4 &&
                  sent[0] === ref.name &&
                  sent[1] === ref.type &&
                  sent[2] === ref.size &&
                  sent[3] === ref.sha256
              )
          )
          if (!meta.attachments.length) delete meta.attachments
        }
      } else if (
        scope.localOnly &&
        payload.length === 2 &&
        typeof payload[0] === "string" &&
        typeof payload[1] === "string" &&
        meta.editingMessageId === payload[0] &&
        prompt.trim() === payload[1]
      ) {
        prompt = ""
        delete meta.editingMessageId
        delete meta.editingMessage
      }
    } else if (
      meta.composerMode !== "ditto" &&
      !hasRestorableMeta(meta) &&
      !meta.connectorRetry
    ) {
      // An opaque legacy marker alone still owns its original draft. Sibling
      // input cannot be attributed to that payload, so retain it conservatively.
      prompt = ""
    }
    return {
      ...record,
      prompt,
      meta:
        hasRestorableMeta(meta) ||
        meta.connectorRetry ||
        meta.composerMode === "ditto"
          ? meta
          : undefined,
      updatedAt: Date.now(),
    }
  }
  if (confirmed(record.meta?.connectorRetry?.actionId)) {
    const { connectorRetry: _receipt, ...meta } = record.meta!
    return { ...record, meta, updatedAt: Date.now() }
  }
  return record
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
 *  - Unsynced local changes, including destination/reply metadata → local.
 *  - Same synced text → the server's copy, so `updatedAt` converges and no conflict
 *    is invented out of two identical strings.
 *  - Otherwise the strictly newer `updatedAt` wins, and a tie goes LOCAL:
 *    the local record is the one that may hold an edit whose PATCH never
 *    left the device.
 *
 * The consequence worth stating explicitly: an EMPTY local record beats an
 * older non-empty server draft. "I cleared this" is an edit, and a DELETE
 * that failed offline must not resurrect the text on the next load.
 */
const mergeHydratedReplyMeta = (
  localMeta: DraftMeta | undefined,
  serverMeta: DraftMeta | undefined
): DraftMeta | undefined => {
  const localReply = localMeta?.replyTo
  const serverReply = serverMeta?.replyTo
  if (
    !localMeta ||
    !localReply?.role ||
    !serverReply?.role ||
    localReply.messageId !== serverReply.messageId ||
    localReply.role !== serverReply.role
  ) {
    return localMeta
  }
  if (serverReply.available === undefined && !serverReply.preview) {
    return localMeta
  }
  return {
    ...localMeta,
    replyTo: serverReply,
  }
}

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
  const localRecord = local as DraftRecord
  const serverDraft = server as ServerDraft
  // An edit that has not reached the server is the newest thing that exists
  // for this scope, and no timestamp comparison can say otherwise: `updatedAt`
  // here is a CLIENT clock and the server's is its own, so comparing them
  // decides the conflict by clock skew. A client running behind the server
  // would lose the text it just typed to a row that is older in real time —
  // and, worse, a tombstone whose DELETE failed offline would lose to the row
  // it was meant to retract, putting already-sent text back in the composer.
  //
  // Destination and reply changes are edits even when the text is identical.
  // Resolve dirty metadata first so an older server copy cannot undo a toggle
  // or restore a reply target the user just dismissed. When both copies point
  // to the same message-reply target, still carry the server's live preview
  // and availability hydration onto the pointer-only local record.
  const localMetaWithReplyHydration = mergeHydratedReplyMeta(
    localRecord.meta,
    serverDraft.meta
  )
  if (localRecord.dirty) {
    return {
      prompt: localRecord.prompt,
      ...(localMetaWithReplyHydration
        ? { meta: localMetaWithReplyHydration }
        : {}),
      source: "local",
      updatedAt: localRecord.updatedAt,
    }
  }
  // Once local changes are synced, equal text can converge on server data
  // while retaining local metadata when the server response omits it.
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
      // Take the newer text, but do NOT drop a reply target the server row
      // simply does not carry: a reply target is content the user chose, and
      // losing it while replacing the text is the reported symptom — the
      // "Replying to …" banner vanishing. Same fallback as the identical-text
      // branch above; it was considered there and not carried down to here.
      //
      // Known, narrower race left standing: if the newer server row has no
      // meta because ANOTHER device explicitly dismissed its reply target,
      // this restores it. Dismissing on the same device clears the local meta
      // too, so that needs two devices, and silently losing a target the user
      // just picked is the worse of the two failures.
      ...((serverDraft.meta ?? localRecord.meta)
        ? { meta: serverDraft.meta ?? localRecord.meta }
        : {}),
      source: "server",
      updatedAt: serverDraft.updatedAt,
    }
  }
  return {
    prompt: localRecord.prompt,
    ...(localMetaWithReplyHydration
      ? { meta: localMetaWithReplyHydration }
      : {}),
    source: "local",
    updatedAt: localRecord.updatedAt,
  }
}

// ---------------------------------------------------------------- server sync

interface PendingWrite {
  scope: DraftScope
  record: DraftRecord
  saver: DebouncedReturn<[], void>
  onSynced?: (record: DraftRecord) => void
  canSync?: () => boolean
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

/**
 * The tail of the network writes already issued for each draft key.
 *
 * A PATCH and the DELETE that follows a send travel on separate requests, and
 * the server applies whichever it receives last. Issued concurrently, a PATCH
 * of half-typed text that was still in flight when the user pressed Enter can
 * land AFTER the send's DELETE and leave that fragment as the thread's draft —
 * which the next page load then hydrates into the composer, in front of what
 * the user types. So every write for one key waits for the previous one to
 * finish before it is sent.
 */
const writeChains = new Map<string, Promise<void>>()

/**
 * Bumped by every discard. A write captured before a discard, still waiting
 * behind an in-flight request, is dropped instead of re-creating the row.
 */
const discardGenerations = new Map<string, number>()

const enqueueNetworkWrite = (
  key: string,
  write: () => Promise<void>
): Promise<void> => {
  const previous = writeChains.get(key) ?? Promise.resolve()
  const tail = previous.then(write).catch((error: unknown) => {
    console.error("Error saving draft:", error)
  })
  writeChains.set(key, tail)
  void tail.then(() => {
    if (writeChains.get(key) === tail) {
      writeChains.delete(key)
      discardGenerations.delete(key)
    }
  })
  return tail
}

const runWrite = (key: string): Promise<void> => {
  const entry = pending.get(key)
  if (!entry) return Promise.resolve()
  pending.delete(key)
  const generation = discardGenerations.get(key) ?? 0
  return enqueueNetworkWrite(key, async () => {
    if ((discardGenerations.get(key) ?? 0) !== generation) return
    await sendWrite(entry)
  })
}

const sendWrite = async ({
  scope,
  record,
  onSynced,
  canSync,
}: PendingWrite): Promise<void> => {
  // A debounced write belongs to the account that typed it. If auth moved on
  // before the timer fired, drop it rather than writing A's text as B.
  if (writeGuard && !writeGuard(scope)) return
  if (record.prompt === "" && !hasRestorableMeta(record.meta)) {
    const deleted = await deleteAgentDraft(scope.agentID, scope.kgID, scope.uid)
    if (deleted.err) {
      // The local mirror already holds this text, so a failed write is
      // recoverable rather than lost. Surface it and leave the mirror alone —
      // the tombstone stays `dirty`, which is what keeps the retracted text
      // from coming back on the next GET.
      console.error("Error saving draft:", deleted.err)
    }
    return
  }
  // An empty prompt with a reply target is still a draft: the v5 endpoint
  // stores `metadata`, so PATCH it rather than deleting the row and losing the
  // target.
  const result = await saveAgentDraft(
    scope.agentID,
    scope.kgID,
    record.prompt,
    record.meta,
    scope.uid
  )
  if (result.err) {
    console.error("Error saving draft:", result.err)
    return
  }
  // The write landed, so adopt the SERVER's timestamp and drop `dirty`. This
  // is what makes the comparison in `resolveDraftHydration` honest: after a
  // successful sync both sides of it are server-stamped, and anything typed
  // since is `dirty` and wins outright. Without this the mirror keeps a client
  // timestamp forever and the two clocks are compared directly.
  const serverAt = "ok" in result && result.ok ? result.ok.updatedAt : 0
  if (serverAt <= 0) return
  // Only if the mirror still holds exactly what was sent. A keystroke that
  // landed while this request was in flight is newer than the response, and
  // overwriting it here would be the very race this file exists to prevent.
  if (canSync && !canSync()) return
  const current = readLocalDraft(scope)
  if (!current || current.prompt !== record.prompt) return
  if (
    JSON.stringify(current.meta ?? null) !== JSON.stringify(record.meta ?? null)
  ) {
    return
  }
  const synced = {
    prompt: record.prompt,
    ...(record.meta ? { meta: record.meta } : {}),
    updatedAt: serverAt,
    dirty: false,
  }
  // Only a persisted, still-owned acknowledgement may release the dirty
  // mirror fence and replace reads captured before this write landed.
  if (writeLocalDraft(scope, synced)) onSynced?.(synced)
}

/**
 * Persists one draft: local mirror NOW, server write soon.
 *
 * Returns false when the local mirror could not be written, which is the only
 * case where the text is genuinely at risk.
 */
export const saveDraft = (
  scope: DraftScope,
  record: DraftRecord,
  options: {
    requireLocalMirror?: boolean
    onSynced?: (record: DraftRecord) => void
    canSync?: () => boolean
  } = {}
): boolean => {
  // Every local write is unsynced until a server write confirms it. Set here
  // rather than at each call site so no caller can forget.
  const mirrored = writeLocalDraft(scope, { ...record, dirty: true })
  if (!mirrored && options.requireLocalMirror) return false
  if (scope.localOnly) return mirrored
  const key = draftStorageKey(scope)
  const existing = pending.get(key)
  if (existing) {
    existing.record = record
    existing.onSynced = options.onSynced
    existing.canSync = options.canSync
    void existing.saver()
    return mirrored
  }
  const saver = debounce(() => runWrite(key), DRAFT_SYNC_DEBOUNCE_MS)
  pending.set(key, {
    scope,
    record,
    saver,
    onSynced: options.onSynced,
    canSync: options.canSync,
  })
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
export const discardDraft = (scope: DraftScope): boolean => {
  const key = draftStorageKey(scope)
  pending.get(key)?.saver.cancel()
  pending.delete(key)
  if (scope.localOnly) {
    // A retained unsynced copy would otherwise be read back or rematerialized.
    retainedDirtyDrafts.delete(retainedDraftKey(scope))
    const store = storage()
    if (!store) return false
    try {
      store.removeItem(key)
      return store.getItem(key) === null
    } catch {
      return false
    }
  }
  discardGenerations.set(key, (discardGenerations.get(key) ?? 0) + 1)
  const mirrored = writeLocalDraft(scope, {
    prompt: "",
    updatedAt: Date.now(),
    dirty: true,
  })
  // Behind any write already in flight, so the DELETE is the last thing the
  // server applies for this key.
  void enqueueNetworkWrite(key, async () => {
    if (writeGuard && !writeGuard(scope)) return
    const result = await deleteAgentDraft(scope.agentID, scope.kgID, scope.uid)
    if (result.err) console.error("Error clearing draft:", result.err)
  })
  return mirrored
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
