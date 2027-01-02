import { deleteTemporaryUploads } from "@/api/temporaryUploads"
import {
  recordTemporaryChatUploads,
  setTemporaryChatUploadsDroppedHandler,
  takeTemporaryChatUploads,
  temporaryChats,
  temporaryChatsScope,
} from "@/lib/temporaryChats"

/**
 * Ending a Temporary Chat session deletes what it uploaded (DITTO-2661).
 *
 * Anything uploaded in a Temporary Chat is ephemeral, "like Snapchat": its
 * files are deleted the moment the session ends — New, Delete now, switching
 * to another temporary chat, leaving the surface, closing or reloading the
 * page. The transcript keeps the words and drops the attachment parts
 * (takeTemporaryChatUploads), and the server deletes the objects. The server
 * also deletes them on a short TTL, which covers the page that dies before it
 * can say so.
 *
 * Keys are moved to a per-user pending list before the request and removed
 * when the server answers, so a delete that fails (offline, a closing page
 * that loses its request) is retried on the next load instead of waiting for
 * the TTL.
 *
 * Temporary chats are stored per user, so every tab sees every chat. A
 * session belongs to the tab that uploaded its files (`uploadOwners`, per
 * file): a tab ends only its own sessions' files, or ones whose tab is gone,
 * even when two tabs used the same chat. A tab says it is
 * alive with a heartbeat while its Temporary Chat surface is open, and its id
 * lives in sessionStorage so a reload is the same tab ending its own session.
 */

const PENDING_PREFIX = "ditto:temporary-uploads:pending:"
const LIVE_TAB_PREFIX = "ditto:temporary-uploads:tab-live:"
const TAB_ID_KEY = "ditto:temporary-uploads:tab"
const HEARTBEAT_MS = 15 * 1000
/**
 * A tab silent this long is gone (closed, crashed). Browsers throttle a
 * hidden tab's timers to about once a minute, so this is several throttled
 * beats, not several normal ones: a backgrounded tab must still read as live.
 */
const LIVE_TAB_MS = 5 * 60 * 1000
/** Leftover heartbeats from tabs that died without stopping are pruned. */
const STALE_TAB_RECORD_MS = 24 * 60 * 60 * 1000

let tabID: string | null = null

/** This tab's id: stable across a reload, new in a new tab. */
export function temporaryChatTabID(): string {
  if (tabID) return tabID
  try {
    tabID = sessionStorage.getItem(TAB_ID_KEY)
  } catch {
    tabID = null
  }
  if (!tabID) {
    tabID =
      typeof crypto !== "undefined" && "randomUUID" in crypto
        ? crypto.randomUUID()
        : `${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}`
    try {
      sessionStorage.setItem(TAB_ID_KEY, tabID)
    } catch {
      // Private mode: the id lasts this page, which still ends its sessions.
    }
  }
  return tabID
}

/**
 * One key per tab, written only by that tab: tabs never read-modify-write a
 * shared record, so one tab's heartbeat cannot erase another's.
 */
function liveTabKey(uid: string, id: string): string {
  return `${LIVE_TAB_PREFIX}${encodeURIComponent(uid)}:${id}`
}

/** When `id` last said it was alive; undefined when unknown or unreadable. */
function lastSeen(uid: string, id: string): number | undefined {
  if (typeof localStorage === "undefined") return undefined
  try {
    const seen = Number(localStorage.getItem(liveTabKey(uid, id)))
    return Number.isFinite(seen) && seen > 0 ? seen : undefined
  } catch {
    return undefined
  }
}

function markTabLive(uid: string, now = Date.now()): void {
  if (typeof localStorage === "undefined") return
  try {
    localStorage.setItem(liveTabKey(uid, temporaryChatTabID()), String(now))
  } catch {
    // Without it another tab may end this session early; the turn's own
    // "attachment did not load" note still keeps that honest.
  }
}

function forgetTab(uid: string, id: string): void {
  try {
    localStorage.removeItem(liveTabKey(uid, id))
  } catch {
    // Best effort.
  }
}

/** Drop heartbeats from tabs that died a day ago or more. */
function pruneDeadTabs(uid: string, now = Date.now()): void {
  if (typeof localStorage === "undefined") return
  const prefix = `${LIVE_TAB_PREFIX}${encodeURIComponent(uid)}:`
  try {
    for (let index = localStorage.length - 1; index >= 0; index--) {
      const key = localStorage.key(index)
      if (!key?.startsWith(prefix)) continue
      const seen = Number(localStorage.getItem(key))
      if (!Number.isFinite(seen) || now - seen > STALE_TAB_RECORD_MS) {
        localStorage.removeItem(key)
      }
    }
  } catch {
    // Best effort.
  }
}

const activeHeartbeats = new Map<string, number>()

/**
 * Say this tab is using its temporary sessions until the returned stop is
 * called (the surface closing). Ref-counted per user so stopping one handle
 * does not erase the tab's live marker while a sibling handle is still active
 * (TLA+ counterexample: Init -> startHeartbeatA -> startHeartbeatB ->
 * stopHeartbeatA).
 */
export function startTemporaryChatHeartbeat(uid: string): () => void {
  if (!uid) return () => {}
  activeHeartbeats.set(uid, (activeHeartbeats.get(uid) ?? 0) + 1)
  pruneDeadTabs(uid)
  markTabLive(uid)
  const timer = setInterval(() => markTabLive(uid), HEARTBEAT_MS)
  let stopped = false
  return () => {
    if (stopped) return
    stopped = true
    clearInterval(timer)
    const remaining = (activeHeartbeats.get(uid) ?? 1) - 1
    if (remaining <= 0) {
      activeHeartbeats.delete(uid)
      forgetTab(uid, temporaryChatTabID())
    } else {
      activeHeartbeats.set(uid, remaining)
    }
  }
}

/**
 * Whether this tab may end the session that `owner` (a tab id) made uploads
 * in: its own, an unowned one, or one whose tab has stopped saying it is
 * alive. An unreadable heartbeat counts as stopped, so a corrupt record never
 * blocks cleanup.
 */
function mayEndOwner(owner: string | undefined, now = Date.now()): boolean {
  if (!owner || owner === temporaryChatTabID()) return true
  const seen = lastSeen(temporaryChatsScope(), owner)
  return seen === undefined || now - seen > LIVE_TAB_MS
}

/**
 * One localStorage entry per pending upload, so tabs never read-modify-write
 * a shared list: two tabs adding and removing at once cannot erase each
 * other's entries.
 */
function pendingPrefix(uid: string): string {
  return `${PENDING_PREFIX}${encodeURIComponent(uid)}:`
}

function readPending(uid: string): string[] {
  if (typeof localStorage === "undefined") return []
  const prefix = pendingPrefix(uid)
  const keys: string[] = []
  try {
    for (let index = 0; index < localStorage.length; index++) {
      const entry = localStorage.key(index)
      if (!entry?.startsWith(prefix)) continue
      try {
        keys.push(decodeURIComponent(entry.slice(prefix.length)))
      } catch {
        // Not one of ours; leave it.
      }
    }
  } catch {
    return []
  }
  return keys
}

function addPending(uid: string, keys: readonly string[]): void {
  if (typeof localStorage === "undefined") return
  try {
    for (const key of keys) {
      localStorage.setItem(pendingPrefix(uid) + encodeURIComponent(key), "1")
    }
  } catch {
    // Quota or private mode: the server TTL still deletes them.
  }
}

function removePending(uid: string, keys: readonly string[]): void {
  if (typeof localStorage === "undefined") return
  try {
    for (const key of keys) {
      localStorage.removeItem(pendingPrefix(uid) + encodeURIComponent(key))
    }
  } catch {
    // Best effort: a stale entry is retried and the server ignores it.
  }
}

/** The server refuses a longer list rather than drop part of it. */
export const DELETE_BATCH_SIZE = 100

async function flushPending(uid: string, keepalive: boolean): Promise<void> {
  const keys = readPending(uid)
  // Every batch is dispatched before any is awaited: a closing page (the
  // keepalive pagehide flush) may never run a continuation that would have
  // sent the next one.
  const batches: Array<Promise<void>> = []
  for (let start = 0; start < keys.length; start += DELETE_BATCH_SIZE) {
    const batch = keys.slice(start, start + DELETE_BATCH_SIZE)
    batches.push(
      deleteTemporaryUploads(batch, { expectedUserID: uid, keepalive }).then(
        (result) => {
          // Answered: the server deleted them or holds them for its sweeper.
          if (!(result instanceof Error)) removePending(uid, batch)
        }
      )
    )
  }
  await Promise.all(batches)
}

/**
 * End one chat's temporary session: drop its attachments from the transcript
 * and delete its uploads. Safe to call for a chat with nothing uploaded.
 */
export function endTemporaryChatSession(
  chatID: string | null | undefined,
  options: { keepalive?: boolean } = {}
): Promise<void> {
  const uid = temporaryChatsScope()
  if (!uid || !chatID) return Promise.resolve()
  const keys = takeTemporaryChatUploads(chatID, (owner) => mayEndOwner(owner))
  if (keys.length > 0) addPending(uid, keys)
  return flushPending(uid, options.keepalive ?? false)
}

/**
 * End every session this tab may end. Used when the page goes away
 * (keepalive) and when it loads: this tab's own sessions are over on a close
 * or reload, and so is any session whose tab is gone. A session another live
 * tab is still using is left to that tab.
 */
export function endAllTemporaryChatSessions(
  options: { keepalive?: boolean } = {}
): Promise<void> {
  const uid = temporaryChatsScope()
  if (!uid) return Promise.resolve()
  for (const chat of temporaryChats()) {
    const keys = takeTemporaryChatUploads(chat.id, (owner) =>
      mayEndOwner(owner)
    )
    if (keys.length > 0) addPending(uid, keys)
  }
  return flushPending(uid, options.keepalive ?? false)
}

/** Remember an upload as this tab's, so only its session end deletes it. */
export function recordTemporaryChatUpload(
  chatID: string,
  storageKey: string
): void {
  recordTemporaryChatUploads(chatID, [storageKey], temporaryChatTabID())
}

/**
 * Delete uploads that finished after their turn was cancelled or their
 * session ended: nothing will end a session for them any more.
 */
export function discardTemporaryUploads(
  storageKeys: readonly string[]
): Promise<void> {
  const uid = temporaryChatsScope()
  if (!uid || storageKeys.length === 0) return Promise.resolve()
  addPending(uid, storageKeys)
  return flushPending(uid, false)
}

// A chat removed outright (deleted from the list, cleared, expired, past the
// cap) has no session left to end in this tab: its files are deleted with it,
// except those of another live tab, which still holds the chat in memory and
// deletes them when its own session ends.
setTemporaryChatUploadsDroppedHandler((uploads) => {
  void discardTemporaryUploads(
    uploads
      .filter((upload) => mayEndOwner(upload.owner))
      .map((upload) => upload.storageKey)
  )
})

/** Test hooks. */
export function resetTemporaryChatTabForTests(id: string | null = null): void {
  tabID = id
  activeHeartbeats.clear()
}

export function markTemporaryChatTabLiveForTests(
  uid: string,
  id: string,
  at: number | string
): void {
  localStorage.setItem(liveTabKey(uid, id), String(at))
}

/** Test hook. */
export function pendingTemporaryUploadsForTests(uid: string): string[] {
  return readPending(uid)
}
