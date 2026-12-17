/**
 * Preserves a deep-link destination across the sign-in / account-switch
 * boundary so the user returns to the requested route once authenticated.
 */

const STORAGE_PREFIX = "ditto.pendingLinkHandoff."
const DEFAULT_TTL_MS = 10 * 60 * 1000
const MAX_PENDING_HANDOFFS = 16

export interface PendingLinkHandoff {
  path: string
  createdAt: number
  expiresAt: number
}

const memory = new Map<string, PendingLinkHandoff>()

function storageKey(accountID: string): string {
  return STORAGE_PREFIX + accountID
}

/**
 * Normalizes a requested post-sign-in destination so only same-origin relative
 * paths are accepted. Returns "" for empty or external targets.
 */
export function sanitizeReturnPath(raw: string): string {
  const trimmed = raw.trim()
  if (!trimmed) return ""
  if (/^[a-zA-Z][a-zA-Z0-9+.-]*:/.test(trimmed)) return ""
  if (!trimmed.startsWith("/")) return ""
  return trimmed
}

/** Extracts the `next` query parameter from a search string. */
export function parseHandoffQuery(search: string): string {
  const raw = search.startsWith("?") ? search.slice(1) : search
  const next = new URLSearchParams(raw).get("next")
  return next ? sanitizeReturnPath(next) : ""
}

export function savePendingLinkHandoff(
  accountID: string,
  rawPath: string,
  now: number = Date.now(),
  storage: Pick<Storage, "setItem"> | undefined = typeof window === "undefined"
    ? undefined
    : window.sessionStorage
): PendingLinkHandoff | null {
  if (!accountID) return null
  const path = sanitizeReturnPath(rawPath)
  if (!path) return null

  const key = storageKey(accountID)
  const record: PendingLinkHandoff = {
    path,
    createdAt: now,
    expiresAt: now + DEFAULT_TTL_MS
  }

  if (!memory.has(key) && memory.size >= MAX_PENDING_HANDOFFS) {
    const oldest = memory.keys().next().value
    if (oldest !== undefined) {
      memory.delete(oldest)
    }
  }
  memory.set(key, record)

  try {
    storage?.setItem(key, JSON.stringify(record))
  } catch {
    // Storage unavailable (private mode or quota): in-memory copy still works.
  }

  return record
}

export function readPendingLinkHandoff(
  accountID: string,
  now: number = Date.now(),
  storage: Pick<Storage, "getItem" | "removeItem"> | undefined = typeof window ===
  "undefined"
    ? undefined
    : window.sessionStorage
): PendingLinkHandoff | null {
  if (!accountID) return null
  const key = storageKey(accountID)

  let record: PendingLinkHandoff | null = null
  try {
    const raw = storage?.getItem(key)
    if (raw) {
      const parsed = JSON.parse(raw) as Partial<PendingLinkHandoff>
      if (
        typeof parsed.path === "string" &&
        typeof parsed.createdAt === "number" &&
        typeof parsed.expiresAt === "number"
      ) {
        record = {
          path: sanitizeReturnPath(parsed.path),
          createdAt: parsed.createdAt,
          expiresAt: parsed.expiresAt
        }
      }
    }
  } catch {
    // Fall back to in-memory copy when storage is unreadable.
  }

  if (!record) {
    record = memory.get(key) ?? null
  }
  if (!record || !record.path) return null

  if (record.expiresAt <= now) {
    clearPendingLinkHandoff(accountID, storage)
    return null
  }

  return record
}

export function clearPendingLinkHandoff(
  accountID: string,
  storage: Pick<Storage, "removeItem"> | undefined = typeof window ===
  "undefined"
    ? undefined
    : window.sessionStorage
): void {
  if (!accountID) return
  memory.delete(accountID)
  try {
    storage?.removeItem(storageKey(accountID))
  } catch {
    // Ignore storage removal failures.
  }
}
