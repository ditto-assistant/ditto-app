/**
 * The secret in a full-export email link (DITTO-2790):
 * `/account-export/<id>#t=<secret>`.
 *
 * It travels in the fragment so it never reaches a server log, which also
 * means it does not survive the sign-in redirect (AuthenticatedRoute keeps the
 * path and query, not the hash). So the route captures it before anything
 * else runs, keeps it in this tab's sessionStorage for that export only, and
 * takes it out of the address bar. After sign-in the page reads it back.
 */

const STORAGE_PREFIX = "ditto.accountExport.link."

// sessionStorage can be missing or throw (private windows, blocked storage);
// the in-memory copy keeps this tab working either way.
const memory = new Map<string, string>()

function storageKey(exportID: string): string {
  return STORAGE_PREFIX + exportID
}

/** Reads `t=` from a location hash ("#t=abc"), or "" when there is none. */
export function linkTokenFromHash(hash: string): string {
  const raw = hash.startsWith("#") ? hash.slice(1) : hash
  return new URLSearchParams(raw).get("t")?.trim() ?? ""
}

/**
 * Saves the link secret from the current URL's fragment for exportID and
 * strips the fragment from the address bar. A URL without one changes
 * nothing, so a reload after sign-in keeps the saved secret.
 */
export function captureAccountExportLinkToken(
  exportID: string,
  win: Pick<Window, "location" | "history" | "sessionStorage"> = window
): void {
  if (!exportID) return
  const token = linkTokenFromHash(win.location.hash)
  if (!token) return
  memory.set(exportID, token)
  try {
    win.sessionStorage.setItem(storageKey(exportID), token)
  } catch {
    // Storage blocked: the in-memory copy covers this tab.
  }
  try {
    const { pathname, search } = win.location
    win.history.replaceState(win.history.state, "", pathname + search)
  } catch {
    // Leaving the fragment in place only costs tidiness.
  }
}

/** The saved link secret for exportID, or "" when this tab has none. */
export function accountExportLinkToken(
  exportID: string,
  storage: Pick<Storage, "getItem"> | undefined = typeof window === "undefined"
    ? undefined
    : window.sessionStorage
): string {
  if (!exportID) return ""
  try {
    const saved = storage?.getItem(storageKey(exportID))
    if (saved) return saved
  } catch {
    // Fall through to the in-memory copy.
  }
  return memory.get(exportID) ?? ""
}

/** Forgets the secret once it is no longer useful (an expired or failed export). */
export function forgetAccountExportLinkToken(
  exportID: string,
  storage: Pick<Storage, "removeItem"> | undefined = typeof window ===
  "undefined"
    ? undefined
    : window.sessionStorage
): void {
  memory.delete(exportID)
  try {
    storage?.removeItem(storageKey(exportID))
  } catch {
    // Nothing else to clear.
  }
}
