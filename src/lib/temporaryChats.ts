import { spaceTrial, type SpaceTrial } from "./spaceTrial"
import { createSignal, flush } from "solid-js"
import { createStore, reconcile } from "solid-js"
import { onAccountStorageForgotten } from "@/lib/accountStorage"
import { TEMPORARY_CHATS_STORAGE_PREFIX } from "@/lib/temporaryChatExpiry"
import type { ContentV2 } from "@/types/memory"

/**
 * Temporary Chats: conversations that live only in this browser.
 *
 * Nothing here touches the backend. A temporary chat's turns are sent with
 * `TEMPORARY_CHAT_SURFACE_CONTEXT` and no session, which the backend treats as
 * "read memories, write nothing" — so this store is the ONLY copy of the
 * transcript, and it is deliberately short-lived: every chat expires
 * `TEMPORARY_CHAT_TTL_MS` after it was started and is swept from storage.
 *
 * Scoped by user id so two accounts on one device never see each other's
 * chats, and kept in localStorage (not sessionStorage) so a chat survives a
 * reload and a closed tab for the rest of its day.
 */

/** How long a temporary chat lives, from the moment it is created. */
export const TEMPORARY_CHAT_TTL_MS = 24 * 60 * 60 * 1000

/** Sweep cadence for expired chats while the app is open. */
const SWEEP_INTERVAL_MS = 60 * 1000

/** Throttle for writing streamed tokens back to storage. */
const PERSIST_THROTTLE_MS = 250

/** Enough chats to be useful; the TTL keeps the list short anyway. */
const MAX_CHATS = 50

const STORAGE_PREFIX = TEMPORARY_CHATS_STORAGE_PREFIX
const ACTIVE_STORAGE_PREFIX = `${STORAGE_PREFIX}active:`

export type TemporaryChatMessageStatus = "streaming" | "done" | "error"

export interface TemporaryChatMessage {
  id: string
  /** ms since epoch. */
  timestamp: number
  input: ContentV2[]
  output: ContentV2[]
  status: TemporaryChatMessageStatus
  error?: string
  /**
   * The turn's attachments were deleted when its temporary session ended
   * (DITTO-2661); the transcript keeps the words and says the files are gone.
   */
  attachmentsRemoved?: boolean
  /** The browser tab whose session sent this turn's attachments. */
  uploadOwner?: string
}

export interface TemporaryChat {
  spaceTrial?: SpaceTrial
  id: string
  title: string
  /** ms since epoch. */
  createdAt: number
  /** ms since epoch; the chat is deleted once `Date.now()` passes this. */
  expiresAt: number
  messages: TemporaryChatMessage[]
  /**
   * Storage keys of the files this chat uploaded in its live session. They
   * are deleted when the session ends; see temporaryChatUploads.
   */
  uploads: string[]
  /**
   * Which browser tab's session made each upload (storage key -> tab). Two
   * tabs can use one chat; each ends only its own session's files, and never
   * one a live tab is still using.
   */
  uploadOwners: Record<string, string>
}

interface TemporaryChatStore {
  chats: TemporaryChat[]
}

const [store, setStore] = createStore<TemporaryChatStore>({ chats: [] })
const [activeChatID, setActiveChatIDSignal] = createSignal<string | null>(null)
/** The user whose chats are loaded; "" until hydrated. */
const [scope, setScope] = createSignal("")

let persistTimer: ReturnType<typeof setTimeout> | undefined
let sweepTimer: ReturnType<typeof setInterval> | undefined

export const temporaryChats = (): readonly TemporaryChat[] => store.chats
export const activeTemporaryChatID = activeChatID
export const temporaryChatsScope = scope

export function activeTemporaryChat(): TemporaryChat | undefined {
  const id = activeChatID()
  if (!id) return undefined
  return store.chats.find((chat) => chat.id === id)
}

export function findTemporaryChat(id: string): TemporaryChat | undefined {
  return store.chats.find((chat) => chat.id === id)
}

export function isTemporaryChatExpired(
  chat: Pick<TemporaryChat, "expiresAt">,
  now = Date.now()
): boolean {
  return chat.expiresAt <= now
}

/**
 * "23h", "45m", "moments" — the time this chat has left. Coarse on purpose:
 * the number is a reassurance ("this goes away"), not a deadline to watch.
 */
export function formatTemporaryChatTimeLeft(
  expiresAt: number,
  now = Date.now()
): string {
  const left = expiresAt - now
  if (left <= 60 * 1000) return "moments"
  const minutes = Math.round(left / (60 * 1000))
  if (minutes < 60) return `${minutes}m`
  const hours = Math.round(minutes / 60)
  return `${hours}h`
}

function storageKey(uid: string): string {
  return `${STORAGE_PREFIX}${encodeURIComponent(uid)}`
}

function activeStorageKey(uid: string): string {
  return `${ACTIVE_STORAGE_PREFIX}${encodeURIComponent(uid)}`
}

function isContentArray(value: unknown): value is ContentV2[] {
  return (
    Array.isArray(value) &&
    value.every(
      (part) =>
        part &&
        typeof part === "object" &&
        typeof (part as { type?: unknown }).type === "string"
    )
  )
}

function parseMessage(raw: unknown): TemporaryChatMessage | null {
  if (!raw || typeof raw !== "object") return null
  const value = raw as Record<string, unknown>
  if (typeof value.id !== "string" || typeof value.timestamp !== "number") {
    return null
  }
  if (!isContentArray(value.input) || !isContentArray(value.output)) {
    return null
  }
  // A turn that was streaming when the tab closed never finished. Show what
  // arrived, flagged as cut off, rather than a spinner that will never stop.
  const status: TemporaryChatMessageStatus =
    value.status === "done" || value.status === "error" ? value.status : "error"
  return {
    id: value.id,
    timestamp: value.timestamp,
    input: value.input,
    output: value.output,
    status,
    error:
      typeof value.error === "string"
        ? value.error
        : status === "error" && value.status === "streaming"
          ? "This reply was cut off."
          : undefined,
    attachmentsRemoved: value.attachmentsRemoved === true ? true : undefined,
    uploadOwner:
      typeof value.uploadOwner === "string" ? value.uploadOwner : undefined,
  }
}

function parseChat(raw: unknown): TemporaryChat | null {
  if (!raw || typeof raw !== "object") return null
  const value = raw as Record<string, unknown>
  if (
    typeof value.id !== "string" ||
    typeof value.createdAt !== "number" ||
    typeof value.expiresAt !== "number" ||
    !Array.isArray(value.messages)
  ) {
    return null
  }
  return {
    id: value.id,
    title: typeof value.title === "string" ? value.title : "",
    createdAt: value.createdAt,
    spaceTrial: spaceTrial(value.spaceTrial),
    expiresAt: value.expiresAt,
    messages: value.messages
      .map(parseMessage)
      .filter((message): message is TemporaryChatMessage => message !== null),
    uploads: Array.isArray(value.uploads)
      ? value.uploads.filter((key): key is string => typeof key === "string")
      : [],
    uploadOwners: parseUploadOwners(value.uploadOwners),
  }
}

function parseUploadOwners(raw: unknown): Record<string, string> {
  if (!raw || typeof raw !== "object") return {}
  const owners: Record<string, string> = {}
  for (const [key, owner] of Object.entries(raw)) {
    if (typeof owner === "string") owners[key] = owner
  }
  return owners
}

function readStoredChats(uid: string): TemporaryChat[] {
  if (typeof localStorage === "undefined") return []
  try {
    const raw = localStorage.getItem(storageKey(uid))
    if (!raw) return []
    const parsed: unknown = JSON.parse(raw)
    if (!Array.isArray(parsed)) return []
    return parsed
      .map(parseChat)
      .filter((chat): chat is TemporaryChat => chat !== null)
  } catch {
    return []
  }
}

function writeStoredChats(uid: string, chats: readonly TemporaryChat[]): void {
  if (typeof localStorage === "undefined") return
  try {
    if (chats.length === 0) {
      localStorage.removeItem(storageKey(uid))
      return
    }
    localStorage.setItem(storageKey(uid), JSON.stringify(chats))
  } catch {
    // Quota or private mode: the chat still works for this page's lifetime.
  }
}

function readStoredActiveID(uid: string): string | null {
  if (typeof localStorage === "undefined") return null
  try {
    return localStorage.getItem(activeStorageKey(uid))
  } catch {
    return null
  }
}

function writeStoredActiveID(uid: string, id: string | null): void {
  if (typeof localStorage === "undefined") return
  try {
    if (id) localStorage.setItem(activeStorageKey(uid), id)
    else localStorage.removeItem(activeStorageKey(uid))
  } catch {
    // Same as above: best effort.
  }
}

/**
 * Write soon, but not on every token. A throttle rather than a debounce: a
 * stream delivers tokens faster than any debounce window, so a trailing
 * debounce never settled and a reply mid-stream was never on disk — closing
 * the tab lost the whole turn. With a leading-edge timer the write is at most
 * PERSIST_THROTTLE_MS behind the screen.
 */
function persistSoon(): void {
  const uid = scope()
  if (!uid || persistTimer) return
  persistTimer = setTimeout(() => {
    persistTimer = undefined
    flush()
    writeStoredChats(uid, store.chats)
  }, PERSIST_THROTTLE_MS)
}

function persistNow(): void {
  // Persistence must include writes made by this same imperative operation.
  flush()
  const uid = scope()
  if (!uid) return
  clearTimeout(persistTimer)
  persistTimer = undefined
  writeStoredChats(uid, store.chats)
}

/** An upload a removed chat held, with the tab whose session made it. */
export interface DroppedTemporaryChatUpload {
  storageKey: string
  owner?: string
}

let onUploadsDropped: ((uploads: DroppedTemporaryChatUpload[]) => void) | null =
  null

/**
 * Called with the uploads of chats removed outright — deleted, cleared,
 * expired or past the cap — which no session end in this tab will see (see
 * temporaryChatUploads, which still leaves another live tab's to that tab).
 */
export function setTemporaryChatUploadsDroppedHandler(
  handler: ((uploads: DroppedTemporaryChatUpload[]) => void) | null
): void {
  onUploadsDropped = handler
}

/** Hand a removed chat's uploads on; call before the chats leave the store. */
function dropUploadsOf(chats: readonly TemporaryChat[]): void {
  const uploads = chats.flatMap((chat) =>
    chat.uploads.map((storageKey) => ({
      storageKey,
      owner: chat.uploadOwners[storageKey],
    }))
  )
  if (uploads.length > 0) onUploadsDropped?.(uploads)
}

/** Drop every chat past its expiry. Returns true when something was removed. */
export function sweepExpiredTemporaryChats(now = Date.now()): boolean {
  const before = store.chats.length
  const kept = store.chats.filter((chat) => !isTemporaryChatExpired(chat, now))
  if (kept.length === before) return false
  dropUploadsOf(store.chats.filter((chat) => isTemporaryChatExpired(chat, now)))
  setStore((state) => {
    reconcile(kept, "id")(state.chats)
  })
  const active = activeChatID()
  if (active && !kept.some((chat) => chat.id === active)) {
    setActiveTemporaryChatID(null)
  }
  persistNow()
  return true
}

/**
 * Load the given user's chats. Called once per signed-in user; switching
 * users (or signing out, with "") replaces the loaded set entirely.
 */
export function hydrateTemporaryChats(uid: string): void {
  if (scope() === uid) return
  // The last words of a streaming reply may still wait for their write.
  if (persistTimer) persistNow()
  setScope(uid)
  if (!uid) {
    setStore((state) => {
      state.chats = []
    })
    setActiveChatIDSignal(null)
    if (sweepTimer) {
      clearInterval(sweepTimer)
      sweepTimer = undefined
    }
    flush()
    return
  }
  const now = Date.now()
  const stored = readStoredChats(uid)
  const chats = stored
    .filter((chat) => !isTemporaryChatExpired(chat, now))
    .sort((a, b) => b.createdAt - a.createdAt)
    .slice(0, MAX_CHATS)
  setStore((state) => {
    reconcile(chats, "id")(state.chats)
  })
  const storedActive = readStoredActiveID(uid)
  setActiveChatIDSignal(
    storedActive && chats.some((chat) => chat.id === storedActive)
      ? storedActive
      : null
  )
  flush()
  writeStoredChats(uid, chats)
  // After the flush, so the scope the deletes read is this user's.
  dropUploadsOf(stored.filter((chat) => !chats.includes(chat)))
  if (!sweepTimer && typeof setInterval === "function") {
    sweepTimer = setInterval(() => {
      sweepExpiredTemporaryChats()
    }, SWEEP_INTERVAL_MS)
  }
}

// An account that left: drop its chats from memory as well, so that no timer
// writes them back. A write still waiting is made only when they are kept.
onAccountStorageForgotten((uid, unsavedWork) => {
  if (scope() !== uid) return
  if (unsavedWork !== "keep") {
    clearTimeout(persistTimer)
    persistTimer = undefined
  }
  hydrateTemporaryChats("")
})

export function setActiveTemporaryChatID(id: string | null): void {
  setActiveChatIDSignal(id)
  const uid = scope()
  if (uid) writeStoredActiveID(uid, id)
}

function newID(): string {
  if (typeof crypto !== "undefined" && "randomUUID" in crypto) {
    return crypto.randomUUID()
  }
  return `${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}`
}

/** Titles come from the first message; keep them one line long. */
export function temporaryChatTitleFor(text: string): string {
  const line = text.replace(/\s+/g, " ").trim()
  if (!line) return "Temporary chat"
  return line.length > 60 ? `${line.slice(0, 57).trimEnd()}…` : line
}

/** Start a chat and make it active. Its clock starts now. */
export function createTemporaryChat(
  now = Date.now(),
  trial?: SpaceTrial
): TemporaryChat {
  const chat: TemporaryChat = {
    id: newID(),
    title: "",
    createdAt: now,
    spaceTrial: trial,
    expiresAt: now + TEMPORARY_CHAT_TTL_MS,
    messages: [],
    uploads: [],
    uploadOwners: {},
  }
  dropUploadsOf(store.chats.slice(MAX_CHATS - 1))
  setStore((state) => {
    state.chats.unshift(chat)
    if (state.chats.length > MAX_CHATS) state.chats.length = MAX_CHATS
  })
  setActiveTemporaryChatID(chat.id)
  persistNow()
  return chat
}

export function removeTemporaryChat(id: string): void {
  dropUploadsOf(store.chats.filter((chat) => chat.id === id))
  setStore((state) => {
    state.chats = state.chats.filter((chat) => chat.id !== id)
  })
  if (activeChatID() === id) setActiveTemporaryChatID(null)
  persistNow()
}

export function clearTemporaryChats(): void {
  dropUploadsOf(store.chats)
  setStore((state) => {
    state.chats = []
  })
  setActiveTemporaryChatID(null)
  persistNow()
}

/**
 * Append a user turn with an empty, streaming assistant half. Returns the
 * message id the stream callbacks use to address it.
 */
export function beginTemporaryChatTurn(
  chatID: string,
  input: ContentV2[],
  now = Date.now(),
  uploadOwner?: string
): string {
  const id = newID()
  setStore((state) => {
    const chat = state.chats.find((chat) => chat.id === chatID)
    if (!chat) return
    const text = input.find((part) => part.type === "text")?.content ?? ""
    // A files-only first turn leaves the title to its files' names, once
    // they are uploaded (attachTemporaryChatTurnFiles), or a later message.
    if (!chat.title && text.trim()) chat.title = temporaryChatTitleFor(text)
    chat.messages.push({
      id,
      timestamp: now,
      input,
      output: [],
      status: "streaming",
      uploadOwner,
    })
  })
  persistSoon()
  return id
}

/**
 * Mutate one message's output in place. The callback gets the live array, so
 * the streaming helpers can splice into it exactly as the conversation store
 * does for a saved chat.
 */
export function updateTemporaryChatOutput(
  chatID: string,
  messageID: string,
  update: (output: ContentV2[]) => void
): void {
  setStore((state) => {
    const message = state.chats
      .find((chat) => chat.id === chatID)
      ?.messages.find((message) => message.id === messageID)
    if (!message) return
    update(message.output)
  })
  persistSoon()
}

export function finishTemporaryChatTurn(
  chatID: string,
  messageID: string,
  result: { status: "done" } | { status: "error"; error: string }
): void {
  setStore((state) => {
    const message = state.chats
      .find((chat) => chat.id === chatID)
      ?.messages.find((message) => message.id === messageID)
    if (!message) return
    message.status = result.status
    message.error = result.status === "error" ? result.error : undefined
    for (const part of message.output) {
      if (part.isStreaming) part.isStreaming = false
    }
  })
  persistNow()
}

/**
 * Add a turn's uploaded files to its input once they exist, with the tab
 * whose session owns them.
 */
export function attachTemporaryChatTurnFiles(
  chatID: string,
  messageID: string,
  parts: readonly ContentV2[],
  uploadOwner: string
): void {
  if (parts.length === 0) return
  setStore((state) => {
    const chat = state.chats.find((chat) => chat.id === chatID)
    const message = chat?.messages.find((message) => message.id === messageID)
    if (!chat || !message) return
    message.input.push(...parts)
    message.uploadOwner = uploadOwner
    if (!chat.title) {
      const named = parts.find((part) => part.originalFilename)
      chat.title = temporaryChatTitleFor(
        named?.originalFilename ?? (parts[0]?.type === "image" ? "Image" : "")
      )
    }
  })
  persistNow()
}

/** Remember files a chat uploaded, so its session end can delete them. */
export function recordTemporaryChatUploads(
  chatID: string,
  storageKeys: readonly string[],
  owner?: string
): void {
  if (storageKeys.length === 0) return
  setStore((state) => {
    const chat = state.chats.find((chat) => chat.id === chatID)
    if (!chat) return
    // The first tab keeps ownership: a second tab recording into the same
    // chat must not take over (and later delete) the first tab's files.
    for (const key of storageKeys) {
      if (owner && !chat.uploadOwners[key]) chat.uploadOwners[key] = owner
      if (!chat.uploads.includes(key)) chat.uploads.push(key)
    }
  })
  persistNow()
}

/** A part that points at an uploaded file rather than carrying words. */
export function isTemporaryChatAttachmentPart(part: ContentV2): boolean {
  return part.type !== "text"
}

/**
 * End temporary sessions in a chat locally: forget the uploads `mayEnd`
 * allows (by the tab that made each) and drop the attachment parts of the
 * turns those tabs sent, so no link to a deleted file stays in storage or on
 * screen. Uploads and turns of a tab `mayEnd` refuses — another live tab
 * still using this chat — are left alone. Returns the storage keys the
 * caller must delete.
 */
export function takeTemporaryChatUploads(
  chatID: string,
  mayEnd: (owner: string | undefined) => boolean = () => true
): string[] {
  const chat = store.chats.find((chat) => chat.id === chatID)
  if (!chat) return []
  const keys = chat.uploads.filter((key) => mayEnd(chat.uploadOwners[key]))
  const stripsParts = chat.messages.some(
    (message) =>
      mayEnd(message.uploadOwner) &&
      message.input.some(isTemporaryChatAttachmentPart)
  )
  if (keys.length === 0 && !stripsParts) return []
  const taken = new Set(keys)
  setStore((state) => {
    const chat = state.chats.find((chat) => chat.id === chatID)
    if (!chat) return
    chat.uploads = chat.uploads.filter((key) => !taken.has(key))
    for (const key of taken) delete chat.uploadOwners[key]
    for (const message of chat.messages) {
      if (!mayEnd(message.uploadOwner)) continue
      const kept = message.input.filter(
        (part) => !isTemporaryChatAttachmentPart(part)
      )
      if (kept.length === message.input.length) continue
      message.input = kept
      message.attachmentsRemoved = true
      message.uploadOwner = undefined
    }
  })
  persistNow()
  return keys
}

/** Test hook: forget everything without touching storage. */
export function resetTemporaryChatsForTests(): void {
  clearTimeout(persistTimer)
  persistTimer = undefined
  if (sweepTimer) {
    clearInterval(sweepTimer)
    sweepTimer = undefined
  }
  setScope("")
  setStore((state) => {
    state.chats = []
  })
  setActiveChatIDSignal(null)
  flush()
}
