import { createSignal, flush } from "solid-js"

export interface ChatAppsPrefs {
  hiddenApps: readonly string[]
  order: readonly string[]
}

export const CHAT_APPS_PREFS_STORAGE_KEY = "ditto.v2.chatAppsPrefs"

export function chatAppsPrefsStorageKey(uid?: string | null): string {
  const normalized = uid?.trim()
  return normalized
    ? `${CHAT_APPS_PREFS_STORAGE_KEY}:${normalized}`
    : CHAT_APPS_PREFS_STORAGE_KEY
}

export const CHAT_APPS_PREFS_DEFAULTS: ChatAppsPrefs = {
  hiddenApps: [],
  order: [],
}

export const messagingAppKey = (provider: string): string =>
  `provider:${provider}`

export const aiAppKey = (agentId: string): string => `agent:${agentId}`

function parseKeyList(value: unknown): string[] {
  if (!Array.isArray(value)) return []
  const seen = new Set<string>()
  const result: string[] = []
  for (const item of value) {
    if (typeof item !== "string") continue
    const trimmed = item.trim()
    if (!trimmed || seen.has(trimmed)) continue
    seen.add(trimmed)
    result.push(trimmed)
  }
  return result
}

export function parseChatAppsPrefs(value: unknown): ChatAppsPrefs {
  if (!value || typeof value !== "object") {
    return { hiddenApps: [], order: [] }
  }
  const record = value as Record<string, unknown>
  return {
    hiddenApps: parseKeyList(record.hiddenApps),
    order: parseKeyList(record.order),
  }
}

/**
 * Sorts app entries according to a saved manual key order.
 * Keys in `order` come first in their saved sequence; any newly connected or
 * previously unseen keys follow in their original relative order.
 */
export function sortChatApps<T extends { key: string }>(
  entries: readonly T[],
  order: readonly string[]
): T[] {
  if (entries.length <= 1 || order.length === 0) return [...entries]
  const rank = new Map<string, number>()
  for (let i = 0; i < order.length; i++) {
    const key = order[i]
    if (!rank.has(key)) rank.set(key, i)
  }
  return entries
    .map((entry, originalIndex) => ({
      entry,
      originalIndex,
      rank: rank.get(entry.key) ?? Number.MAX_SAFE_INTEGER,
    }))
    .sort((a, b) => a.rank - b.rank || a.originalIndex - b.originalIndex)
    .map((item) => item.entry)
}

/** Moves `key` within `keys` to `toIndex` (clamped). Returns a new array. */
export function moveChatAppKeyInList(
  keys: readonly string[],
  key: string,
  toIndex: number
): string[] {
  const from = keys.indexOf(key)
  if (from === -1) return [...keys]
  const to = Math.max(0, Math.min(keys.length - 1, toIndex))
  if (from === to) return [...keys]
  const next = [...keys]
  next.splice(from, 1)
  next.splice(to, 0, key)
  return next
}

/**
 * Merges a reordered visible key list into the full saved order while
 * preserving the relative slots of hidden or currently-disconnected apps.
 */
export function mergeVisibleChatAppOrder(
  saved: readonly string[],
  visible: readonly string[]
): string[] {
  const reordered = parseKeyList(visible)
  const visibleSet = new Set(reordered)
  const complete = parseKeyList([...saved, ...reordered])
  let visibleCursor = 0
  return complete.map((key) =>
    visibleSet.has(key) ? reordered[visibleCursor++] : key
  )
}

/**
 * Computes the next persisted order after moving `fromKey` to `toKey`'s slot
 * among `visibleKeys`.
 */
export function reorderChatAppKeys(
  visibleKeys: readonly string[],
  fromKey: string,
  toKey: string,
  savedOrder: readonly string[]
): string[] {
  const toIndex = visibleKeys.indexOf(toKey)
  if (toIndex === -1 || !visibleKeys.includes(fromKey) || fromKey === toKey) {
    return parseKeyList(savedOrder)
  }
  const nextVisible = moveChatAppKeyInList(visibleKeys, fromKey, toIndex)
  return mergeVisibleChatAppOrder(savedOrder, nextVisible)
}

function sameStringList(a: readonly string[], b: readonly string[]): boolean {
  if (a.length !== b.length) return false
  for (let i = 0; i < a.length; i++) {
    if (a[i] !== b[i]) return false
  }
  return true
}

function sameChatAppsPrefs(a: ChatAppsPrefs, b: ChatAppsPrefs): boolean {
  return (
    sameStringList(a.hiddenApps, b.hiddenApps) &&
    sameStringList(a.order, b.order)
  )
}

export type ChatAppsPrefsChangeListener = (
  prefs: ChatAppsPrefs,
  uid: string | null
) => void

const changeListeners = new Set<ChatAppsPrefsChangeListener>()

/**
 * Subscribe to local user mutations (reorder / hide / show) so account sync
 * hooks can persist changes to the backend.
 */
export function subscribeChatAppsPrefsChanges(
  listener: ChatAppsPrefsChangeListener
): () => void {
  changeListeners.add(listener)
  return () => {
    changeListeners.delete(listener)
  }
}

let activeAccountUid: string | null = null

export function activeChatAppsPrefsAccount(): string | null {
  return activeAccountUid
}

function readStoredChatAppsPrefs(
  uid: string | null = activeAccountUid
): ChatAppsPrefs {
  try {
    const raw = localStorage.getItem(chatAppsPrefsStorageKey(uid))
    return raw ? parseChatAppsPrefs(JSON.parse(raw)) : parseChatAppsPrefs(null)
  } catch {
    return parseChatAppsPrefs(null)
  }
}

function persistChatAppsPrefs(
  prefs: ChatAppsPrefs,
  uid: string | null = activeAccountUid
): void {
  try {
    localStorage.setItem(chatAppsPrefsStorageKey(uid), JSON.stringify(prefs))
  } catch {
    // Private mode / quota — keep the choice for this session.
  }
}

const initial = readStoredChatAppsPrefs(activeAccountUid)

let currentPrefs: ChatAppsPrefs = {
  hiddenApps: [...initial.hiddenApps],
  order: [...initial.order],
}

const [hiddenAppsSignal, setHiddenAppsSignal] = createSignal<
  ReadonlySet<string>
>(new Set(initial.hiddenApps))

const [appOrderSignal, setAppOrderSignal] = createSignal<readonly string[]>(
  initial.order
)

function currentSnapshot(): ChatAppsPrefs {
  return {
    hiddenApps: [...currentPrefs.hiddenApps],
    order: [...currentPrefs.order],
  }
}

function applyLoadedChatAppsPrefs(
  loaded: ChatAppsPrefs,
  shouldFlush = true
): void {
  currentPrefs = {
    hiddenApps: [...loaded.hiddenApps],
    order: [...loaded.order],
  }
  setHiddenAppsSignal(new Set(loaded.hiddenApps))
  setAppOrderSignal([...loaded.order])
  if (shouldFlush) flush()
}

if (typeof window !== "undefined") {
  window.addEventListener("storage", (event) => {
    const key = chatAppsPrefsStorageKey(activeAccountUid)
    if (event.key === key || event.key === null) {
      applyLoadedChatAppsPrefs(readStoredChatAppsPrefs(activeAccountUid))
    }
  })
}

/**
 * Scope chat-app sidebar preferences to the active signed-in UID so switching
 * accounts in the same browser never carries one account's hidden apps or
 * ordering onto another account.
 */
export function setChatAppsPrefsAccount(
  uid: string | null | undefined,
  options?: { flush?: boolean }
): void {
  const normalized = uid?.trim() || null
  if (normalized === activeAccountUid) return
  activeAccountUid = normalized
  applyLoadedChatAppsPrefs(
    readStoredChatAppsPrefs(activeAccountUid),
    options?.flush ?? true
  )
}

/**
 * Reconciles preferences synced from the backend user profile into the active
 * account's local signals and storage without re-emitting a local mutation.
 */
export function applyRemoteChatAppsPrefs(
  uid: string | null | undefined,
  remote:
    | {
        order?: readonly string[]
        hiddenApps?: readonly string[]
      }
    | null
    | undefined,
  options?: { flush?: boolean }
): void {
  const normalizedUid = uid?.trim() || null
  if (!normalizedUid || normalizedUid !== activeAccountUid) return
  if (!remote) return
  const parsed = parseChatAppsPrefs({
    order: remote.order ? [...remote.order] : [],
    hiddenApps: remote.hiddenApps ? [...remote.hiddenApps] : [],
  })
  if (sameChatAppsPrefs(currentSnapshot(), parsed)) return
  applyLoadedChatAppsPrefs(parsed, options?.flush ?? true)
  persistChatAppsPrefs(parsed, normalizedUid)
}

function snapshotAndPersist(next: ChatAppsPrefs): void {
  currentPrefs = {
    hiddenApps: [...next.hiddenApps],
    order: [...next.order],
  }
  persistChatAppsPrefs(next, activeAccountUid)
  flush()
  const uid = activeAccountUid
  for (const listener of changeListeners) {
    listener(next, uid)
  }
}

export const hiddenChatAppKeys = hiddenAppsSignal
export const chatAppOrder = appOrderSignal

export function isChatAppHidden(key: string): boolean {
  return hiddenAppsSignal().has(key)
}

export function hideChatApp(key: string): void {
  if (!key || hiddenAppsSignal().has(key)) return
  const next = new Set(hiddenAppsSignal())
  next.add(key)
  setHiddenAppsSignal(next)
  snapshotAndPersist({
    hiddenApps: [...next],
    order: [...appOrderSignal()],
  })
}

export function showChatApp(key: string): void {
  if (!hiddenAppsSignal().has(key)) return
  const next = new Set(hiddenAppsSignal())
  next.delete(key)
  setHiddenAppsSignal(next)
  snapshotAndPersist({
    hiddenApps: [...next],
    order: [...appOrderSignal()],
  })
}

export function showAllChatApps(): void {
  if (hiddenAppsSignal().size === 0) return
  const next = new Set<string>()
  setHiddenAppsSignal(next)
  snapshotAndPersist({
    hiddenApps: [],
    order: [...appOrderSignal()],
  })
}

export function setChatAppOrder(order: readonly string[]): void {
  const normalized = parseKeyList(order)
  if (sameStringList(appOrderSignal(), normalized)) return
  setAppOrderSignal(normalized)
  snapshotAndPersist({
    hiddenApps: [...hiddenAppsSignal()],
    order: normalized,
  })
}

export function moveChatAppToIndex(
  visibleKeys: readonly string[],
  key: string,
  toIndex: number
): boolean {
  const from = visibleKeys.indexOf(key)
  if (from === -1) return false
  const clamped = Math.max(0, Math.min(visibleKeys.length - 1, toIndex))
  if (from === clamped) return false
  const nextVisible = moveChatAppKeyInList(visibleKeys, key, clamped)
  const nextOrder = mergeVisibleChatAppOrder(appOrderSignal(), nextVisible)
  if (sameStringList(appOrderSignal(), nextOrder)) return false
  setAppOrderSignal(nextOrder)
  snapshotAndPersist({
    hiddenApps: [...hiddenAppsSignal()],
    order: nextOrder,
  })
  return true
}

export function reorderChatApps(
  visibleKeys: readonly string[],
  fromKey: string,
  toKey: string
): boolean {
  const toIndex = visibleKeys.indexOf(toKey)
  if (toIndex === -1) return false
  return moveChatAppToIndex(visibleKeys, fromKey, toIndex)
}

/** Reloads module signals from localStorage (used by tests after seeding storage). */
export function hydrateChatAppsPrefsForTests(): void {
  applyLoadedChatAppsPrefs(readStoredChatAppsPrefs(activeAccountUid))
}

/** Resets module signals and removes stored preferences between test cases. */
export function resetChatAppsPrefsForTests(): void {
  const prevKey = chatAppsPrefsStorageKey(activeAccountUid)
  activeAccountUid = null
  applyLoadedChatAppsPrefs({ hiddenApps: [], order: [] })
  try {
    localStorage.removeItem(prevKey)
    localStorage.removeItem(CHAT_APPS_PREFS_STORAGE_KEY)
  } catch {
    // Ignore unavailable storage in non-DOM test environments.
  }
}
