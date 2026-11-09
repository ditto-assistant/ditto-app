import { deleteTemporaryUploads } from "@/api/temporaryUploads"
import {
  findTemporaryChat,
  recordTemporaryChatUploads,
  takeTemporaryChatUploads,
  type TemporaryChat,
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
 * session belongs to the tab that uploaded its files (`uploadOwner`): a tab
 * ends only its own sessions, or ones whose tab is gone. A tab says it is
 * alive with a heartbeat while its Temporary Chat surface is open, and its id
 * lives in sessionStorage so a reload is the same tab ending its own session.
 */

const PENDING_PREFIX = "ditto:temporary-uploads:pending:"
const LIVE_TABS_PREFIX = "ditto:temporary-uploads:tabs:"
const TAB_ID_KEY = "ditto:temporary-uploads:tab"
const HEARTBEAT_MS = 15 * 1000
/** A tab silent this long is gone (closed, crashed or frozen). */
const LIVE_TAB_MS = 45 * 1000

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

function liveTabsKey(uid: string): string {
  return `${LIVE_TABS_PREFIX}${encodeURIComponent(uid)}`
}

function readLiveTabs(uid: string): Record<string, number> {
  if (typeof localStorage === "undefined") return {}
  try {
    const parsed: unknown = JSON.parse(
      localStorage.getItem(liveTabsKey(uid)) ?? "{}"
    )
    return parsed && typeof parsed === "object"
      ? (parsed as Record<string, number>)
      : {}
  } catch {
    return {}
  }
}

function writeLiveTabs(uid: string, tabs: Record<string, number>): void {
  if (typeof localStorage === "undefined") return
  try {
    localStorage.setItem(liveTabsKey(uid), JSON.stringify(tabs))
  } catch {
    // Without it another tab may end this session early; the turn's own
    // "attachment did not load" note still keeps that honest.
  }
}

function markTabLive(uid: string, now = Date.now()): void {
  const tabs = readLiveTabs(uid)
  for (const [id, seen] of Object.entries(tabs)) {
    if (now - seen > LIVE_TAB_MS) delete tabs[id]
  }
  tabs[temporaryChatTabID()] = now
  writeLiveTabs(uid, tabs)
}

/**
 * Say this tab is using its temporary sessions until the returned stop is
 * called (the surface closing). Stopping forgets the tab at once.
 */
export function startTemporaryChatHeartbeat(uid: string): () => void {
  if (!uid) return () => {}
  markTabLive(uid)
  const timer = setInterval(() => markTabLive(uid), HEARTBEAT_MS)
  return () => {
    clearInterval(timer)
    const tabs = readLiveTabs(uid)
    delete tabs[temporaryChatTabID()]
    writeLiveTabs(uid, tabs)
  }
}

/**
 * Whether this tab may end `chat`'s session: its own, one with no uploads to
 * guard, or one whose tab has stopped saying it is alive.
 */
function mayEndSession(chat: TemporaryChat, now = Date.now()): boolean {
  const owner = chat.uploadOwner
  if (!owner || owner === temporaryChatTabID()) return true
  const seen = readLiveTabs(temporaryChatsScope())[owner]
  return seen === undefined || now - seen > LIVE_TAB_MS
}

function pendingKey(uid: string): string {
  return `${PENDING_PREFIX}${encodeURIComponent(uid)}`
}

function readPending(uid: string): string[] {
  if (typeof localStorage === "undefined") return []
  try {
    const parsed: unknown = JSON.parse(
      localStorage.getItem(pendingKey(uid)) ?? "[]"
    )
    return Array.isArray(parsed)
      ? parsed.filter((key): key is string => typeof key === "string")
      : []
  } catch {
    return []
  }
}

function writePending(uid: string, keys: readonly string[]): void {
  if (typeof localStorage === "undefined") return
  try {
    if (keys.length === 0) localStorage.removeItem(pendingKey(uid))
    else localStorage.setItem(pendingKey(uid), JSON.stringify(keys))
  } catch {
    // Quota or private mode: the server TTL still deletes them.
  }
}

function addPending(uid: string, keys: readonly string[]): void {
  const pending = readPending(uid)
  writePending(uid, [...new Set([...pending, ...keys])])
}

function removePending(uid: string, keys: readonly string[]): void {
  const done = new Set(keys)
  writePending(
    uid,
    readPending(uid).filter((key) => !done.has(key))
  )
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
  const chat = findTemporaryChat(chatID)
  if (chat && !mayEndSession(chat)) return Promise.resolve()
  const keys = takeTemporaryChatUploads(chatID)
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
    if (!mayEndSession(chat)) continue
    const keys = takeTemporaryChatUploads(chat.id)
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

/** Test hooks. */
export function resetTemporaryChatTabForTests(id: string | null = null): void {
  tabID = id
}

export function markTemporaryChatTabLiveForTests(
  uid: string,
  id: string,
  at: number
): void {
  const tabs = readLiveTabs(uid)
  tabs[id] = at
  writeLiveTabs(uid, tabs)
}

/** Test hook. */
export function pendingTemporaryUploadsForTests(uid: string): string[] {
  return readPending(uid)
}
