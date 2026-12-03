import { createSignal, flush } from "solid-js"

export interface ChatAppsPrefs {
  showLabels: boolean
  hiddenApps: readonly string[]
}

export const CHAT_APPS_PREFS_STORAGE_KEY = "ditto.v2.chatAppsPrefs"

export function chatAppsPrefsStorageKey(uid?: string | null): string {
  const normalized = uid?.trim()
  return normalized
    ? `${CHAT_APPS_PREFS_STORAGE_KEY}:${normalized}`
    : CHAT_APPS_PREFS_STORAGE_KEY
}

export const CHAT_APPS_PREFS_DEFAULTS: ChatAppsPrefs = {
  showLabels: false,
  hiddenApps: [],
}

export const messagingAppKey = (provider: string): string =>
  `provider:${provider}`

export const aiAppKey = (agentId: string): string => `agent:${agentId}`

export function parseChatAppsPrefs(value: unknown): ChatAppsPrefs {
  if (!value || typeof value !== "object") {
    return { ...CHAT_APPS_PREFS_DEFAULTS, hiddenApps: [] }
  }
  const record = value as Record<string, unknown>
  const showLabels =
    typeof record.showLabels === "boolean"
      ? record.showLabels
      : CHAT_APPS_PREFS_DEFAULTS.showLabels
  const hiddenApps = Array.isArray(record.hiddenApps)
    ? Array.from(
        new Set(
          record.hiddenApps.filter(
            (item): item is string =>
              typeof item === "string" && item.trim().length > 0
          )
        )
      )
    : []
  return { showLabels, hiddenApps }
}

let activeAccountUid: string | null = null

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

const [showLabelsSignal, setShowLabelsSignal] = createSignal<boolean>(
  initial.showLabels
)
const [hiddenAppsSignal, setHiddenAppsSignal] = createSignal<
  ReadonlySet<string>
>(new Set(initial.hiddenApps))

function applyLoadedChatAppsPrefs(loaded: ChatAppsPrefs): void {
  setShowLabelsSignal(loaded.showLabels)
  setHiddenAppsSignal(new Set(loaded.hiddenApps))
  flush()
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
 * label preference onto another account.
 */
export function setChatAppsPrefsAccount(uid: string | null | undefined): void {
  const normalized = uid?.trim() || null
  if (normalized === activeAccountUid) return
  activeAccountUid = normalized
  applyLoadedChatAppsPrefs(readStoredChatAppsPrefs(activeAccountUid))
}

function snapshotAndPersist(next: ChatAppsPrefs): void {
  persistChatAppsPrefs(next, activeAccountUid)
  flush()
}

export const chatAppsShowLabels = showLabelsSignal
export const hiddenChatAppKeys = hiddenAppsSignal

export function setChatAppsShowLabels(show: boolean): void {
  setShowLabelsSignal(show)
  snapshotAndPersist({
    showLabels: show,
    hiddenApps: [...hiddenAppsSignal()],
  })
}

export function toggleChatAppsLabels(): void {
  setChatAppsShowLabels(!showLabelsSignal())
}

export function isChatAppHidden(key: string): boolean {
  return hiddenAppsSignal().has(key)
}

export function hideChatApp(key: string): void {
  if (!key || hiddenAppsSignal().has(key)) return
  const next = new Set(hiddenAppsSignal())
  next.add(key)
  setHiddenAppsSignal(next)
  snapshotAndPersist({
    showLabels: showLabelsSignal(),
    hiddenApps: [...next],
  })
}

export function showChatApp(key: string): void {
  if (!hiddenAppsSignal().has(key)) return
  const next = new Set(hiddenAppsSignal())
  next.delete(key)
  setHiddenAppsSignal(next)
  snapshotAndPersist({
    showLabels: showLabelsSignal(),
    hiddenApps: [...next],
  })
}

export function showAllChatApps(): void {
  if (hiddenAppsSignal().size === 0) return
  const next = new Set<string>()
  setHiddenAppsSignal(next)
  snapshotAndPersist({
    showLabels: showLabelsSignal(),
    hiddenApps: [],
  })
}

/** Reloads module signals from localStorage (used by tests after seeding storage). */
export function hydrateChatAppsPrefsForTests(): void {
  applyLoadedChatAppsPrefs(readStoredChatAppsPrefs(activeAccountUid))
}

/** Resets module signals and removes stored preferences between test cases. */
export function resetChatAppsPrefsForTests(): void {
  const prevKey = chatAppsPrefsStorageKey(activeAccountUid)
  activeAccountUid = null
  applyLoadedChatAppsPrefs({ ...CHAT_APPS_PREFS_DEFAULTS, hiddenApps: [] })
  try {
    localStorage.removeItem(prevKey)
    localStorage.removeItem(CHAT_APPS_PREFS_STORAGE_KEY)
  } catch {
    // Ignore unavailable storage in non-DOM test environments.
  }
}
