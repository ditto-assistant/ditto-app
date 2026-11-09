import { deleteTemporaryUploads } from "@/api/temporaryUploads"
import {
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
 */

const PENDING_PREFIX = "ditto:temporary-uploads:pending:"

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
  for (let start = 0; start < keys.length; start += DELETE_BATCH_SIZE) {
    const batch = keys.slice(start, start + DELETE_BATCH_SIZE)
    const result = await deleteTemporaryUploads(batch, {
      expectedUserID: uid,
      keepalive,
    })
    // Answered: the server deleted them or holds them for its sweeper.
    if (!(result instanceof Error)) removePending(uid, batch)
  }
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
  const keys = takeTemporaryChatUploads(chatID)
  if (keys.length > 0) addPending(uid, keys)
  return flushPending(uid, options.keepalive ?? false)
}

/**
 * End every loaded chat's session. Used when the page goes away (keepalive)
 * and when it loads: whatever a chat still holds then was uploaded by a page
 * that has since closed or reloaded, so its session is over.
 */
export function endAllTemporaryChatSessions(
  options: { keepalive?: boolean } = {}
): Promise<void> {
  const uid = temporaryChatsScope()
  if (!uid) return Promise.resolve()
  for (const chat of temporaryChats()) {
    const keys = takeTemporaryChatUploads(chat.id)
    if (keys.length > 0) addPending(uid, keys)
  }
  return flushPending(uid, options.keepalive ?? false)
}

/** Test hook. */
export function pendingTemporaryUploadsForTests(uid: string): string[] {
  return readPending(uid)
}
