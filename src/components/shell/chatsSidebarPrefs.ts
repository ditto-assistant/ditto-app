import type { ChatAgent } from "@/api/chatAgents"

/**
 * How the Chats rail arranges its rows, and where that choice is stored.
 *
 * Two axes, deliberately independent (Codex's sidebar is the reference):
 *   organize — chats grouped by Ditto, grouped by messaging app, or one list
 *   sort     — priority (pinned → unread → recent), last updated, or manual
 *
 * Dittos own chats by default. `by-app` and `one-list` are explicit filters;
 * the persisted account value remains compatible with older clients.
 */
export type ChatsOrganize = "by-agent" | "by-app" | "one-list"
export type ChatsSort = "priority" | "updated" | "manual"

export interface ChatsSidebarPrefs {
  organize: ChatsOrganize
  sort: ChatsSort
}

export const CHATS_SIDEBAR_DEFAULTS: ChatsSidebarPrefs = {
  organize: "by-agent",
  sort: "updated",
}

/**
 * Mirror of the last value the server sent, so the first paint after a reload
 * matches what the account says instead of flashing the default while
 * `/users/{id}` is in flight.
 */
export const CHATS_SIDEBAR_SYNCED_KEY = "ditto.v2.chatsSidebar.synced"

/**
 * An explicit "only on this device" choice. Absent means "follow the account".
 * Stored per FIELD, so pinning the sort locally still lets the organize axis
 * follow the account.
 */
export const CHATS_SIDEBAR_DEVICE_KEY = "ditto.v2.chatsSidebar.device"

/** Manual order is graph-scoped and unbounded, so it never leaves the device. */
export const chatsManualOrderKey = (uid: string, kgID: string): string =>
  `ditto.v2.chatsSidebar.manualOrder:${uid}:${kgID}`

const ORGANIZE_VALUES = new Set<string>(["by-agent", "by-app", "one-list"])
const SORT_VALUES = new Set<string>(["priority", "updated", "manual"])

/** Keeps only values this build understands; a newer one degrades, never throws. */
export function parseChatsSidebarPrefs(
  value: unknown
): Partial<ChatsSidebarPrefs> {
  if (!value || typeof value !== "object") return {}
  const record = value as Record<string, unknown>
  const parsed: Partial<ChatsSidebarPrefs> = {}
  if (
    typeof record.organize === "string" &&
    ORGANIZE_VALUES.has(record.organize)
  ) {
    parsed.organize = record.organize as ChatsOrganize
  }
  if (typeof record.sort === "string" && SORT_VALUES.has(record.sort)) {
    parsed.sort = record.sort as ChatsSort
  }
  return parsed
}

const readJSON = (key: string): unknown => {
  try {
    const raw = localStorage.getItem(key)
    return raw ? JSON.parse(raw) : null
  } catch {
    /* private mode, quota, or corrupt JSON — fall back to the defaults */
    return null
  }
}

const writeJSON = (key: string, value: unknown): void => {
  try {
    if (value === null) localStorage.removeItem(key)
    else localStorage.setItem(key, JSON.stringify(value))
  } catch {
    /* private mode / quota — the choice just won't survive a reload */
  }
}

export function loadSyncedCache(): Partial<ChatsSidebarPrefs> {
  return parseChatsSidebarPrefs(readJSON(CHATS_SIDEBAR_SYNCED_KEY))
}

export function persistSyncedCache(prefs: Partial<ChatsSidebarPrefs>): void {
  writeJSON(CHATS_SIDEBAR_SYNCED_KEY, prefs)
}

/** `null` (not `{}`) means "no device override at all". */
export function loadDeviceOverride(): Partial<ChatsSidebarPrefs> | null {
  const raw = readJSON(CHATS_SIDEBAR_DEVICE_KEY)
  if (!raw || typeof raw !== "object") return null
  return parseChatsSidebarPrefs(raw)
}

export function persistDeviceOverride(
  prefs: Partial<ChatsSidebarPrefs> | null
): void {
  writeJSON(CHATS_SIDEBAR_DEVICE_KEY, prefs)
}

/**
 * Resolved per FIELD, highest precedence first:
 *   1. this device's explicit override
 *   2. the account, once `/users/{id}` has settled and knows the field
 *   3. the last account value this device saw (first paint, offline)
 *   4. the defaults
 *
 * `server: undefined` means "not settled, or a backend that has never heard of
 * this preference" — both of which must fall through rather than reset the user
 * to the default.
 */
export function resolveChatsSidebarPrefs(input: {
  server: Partial<ChatsSidebarPrefs> | undefined
  cached: Partial<ChatsSidebarPrefs>
  device: Partial<ChatsSidebarPrefs> | null
}): ChatsSidebarPrefs {
  const pick = <K extends keyof ChatsSidebarPrefs>(
    field: K
  ): ChatsSidebarPrefs[K] =>
    input.device?.[field] ??
    input.server?.[field] ??
    input.cached[field] ??
    CHATS_SIDEBAR_DEFAULTS[field]
  return { organize: pick("organize"), sort: pick("sort") }
}

export function loadManualOrder(
  uid: string,
  kgID: string
): Record<string, string[]> {
  const raw = readJSON(chatsManualOrderKey(uid, kgID))
  if (!raw || typeof raw !== "object") return {}
  const record = raw as Record<string, unknown>
  const order: Record<string, string[]> = {}
  for (const [list, ids] of Object.entries(record)) {
    if (Array.isArray(ids) && ids.every((id) => typeof id === "string")) {
      order[list] = ids as string[]
    }
  }
  return order
}

export function persistManualOrder(
  uid: string,
  kgID: string,
  order: Record<string, string[]>
): void {
  writeJSON(chatsManualOrderKey(uid, kgID), order)
}

/** Moves one id to `toIndex`, clamped. Returns the same array when nothing moves. */
export function moveManualId(
  ids: readonly string[],
  id: string,
  toIndex: number
): string[] {
  const from = ids.indexOf(id)
  if (from === -1) return [...ids]
  const to = Math.max(0, Math.min(ids.length - 1, toIndex))
  if (from === to) return [...ids]
  const next = [...ids]
  next.splice(from, 1)
  next.splice(to, 0, id)
  return next
}

/** A row the rail can sort: a root contact or a nested thread. */
export interface ChatSortable {
  id: string | null
  updatedAt: string
  pinned?: boolean
}

const timestamp = (value: string): number => Date.parse(value) || 0

/**
 * Comparators for the three sort modes.
 *
 * `priority` deliberately reuses the tiering the mobile Chats surface already
 * applies (unread before recent) and adds a pin tier above it, so the two V2
 * chat surfaces agree on what "important" means.
 *
 * `manual` respects the stored order and nothing else — not even pins, because
 * a user who dragged a row below a pinned one meant it.
 */
export function compareChats(
  sort: ChatsSort,
  options: {
    isUnread: (id: string | null) => boolean
    manualOrder: readonly string[]
  }
): (left: ChatSortable, right: ChatSortable) => number {
  if (sort === "priority") {
    return (left, right) =>
      Number(!!right.pinned) - Number(!!left.pinned) ||
      Number(options.isUnread(right.id)) - Number(options.isUnread(left.id)) ||
      timestamp(right.updatedAt) - timestamp(left.updatedAt)
  }
  if (sort === "manual") {
    const rank = new Map(options.manualOrder.map((id, index) => [id, index]))
    // An id the stored order has never seen sorts last, then by recency, so a
    // brand-new chat appears predictably instead of at a random index.
    const at = (id: string | null): number =>
      rank.get(id ?? "") ?? Number.MAX_SAFE_INTEGER
    return (left, right) =>
      at(left.id) - at(right.id) ||
      timestamp(right.updatedAt) - timestamp(left.updatedAt)
  }
  return (left, right) => timestamp(right.updatedAt) - timestamp(left.updatedAt)
}

/** Menu label for the current organize choice. */
export const chatsOrganizeLabel = (
  organize: ChatsOrganize
): "Dittos" | "Apps" | "Recents" =>
  organize === "by-agent"
    ? "Dittos"
    : organize === "by-app"
      ? "Apps"
      : "Recents"

/** Menu label for the current sort choice. */
export const chatsSortLabel = (
  sort: ChatsSort
): "Priority" | "Last updated" | "Manual order" =>
  sort === "priority"
    ? "Priority"
    : sort === "manual"
      ? "Manual order"
      : "Last updated"

/**
 * Whether an agent should even be offered as a group. Mirrors the guard in
 * `buildChatContacts` so callers can reason about it without importing the
 * builder.
 */
export const isGroupingChatAgent = (agent: ChatAgent): boolean =>
  agent.kind === "chat" || agent.kind === "main"

export function mergeVisibleManualOrder(
  saved: readonly string[],
  visible: readonly string[]
): string[] {
  const reordered = [...new Set(visible)]
  const visibleIDs = new Set(reordered)
  const complete = [...new Set([...saved, ...reordered])]
  let index = 0
  return complete.map((id) => (visibleIDs.has(id) ? reordered[index++] : id))
}
