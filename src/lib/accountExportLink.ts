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

import { accountKeyPart, onAccountStorageForgotten } from "@/lib/accountStorage"

const STORAGE_PREFIX = "ditto.accountExport.link."
// Where it moves once the server says whose export it is (the link can be
// opened while another account is signed in). It leaves with that account.
const ownedID = (exportID: string, uid: string) =>
  `v2:${accountKeyPart(uid)}:${exportID}`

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
    : window.sessionStorage,
  uid = ""
): string {
  if (!exportID) return ""
  if (uid) {
    const owned = accountExportLinkToken(ownedID(exportID, uid), storage)
    if (owned) return owned
  }
  try {
    const saved = storage?.getItem(storageKey(exportID))
    if (saved) return saved
  } catch {
    // Fall through to the in-memory copy.
  }
  return memory.get(exportID) ?? ""
}

/** The signed-in account owns this export: keep its secret as that account's. */
export function claimAccountExportLinkToken(
  exportID: string,
  uid: string
): void {
  const token = accountExportLinkToken(exportID)
  if (!token || !uid) return
  const owned = ownedID(exportID, uid)
  memory.set(owned, token)
  try {
    window.sessionStorage.setItem(storageKey(owned), token)
  } catch {
    // The in-memory copy covers this tab.
  }
  forgetAccountExportLinkToken(exportID)
}

onAccountStorageForgotten((uid) => {
  for (const id of [...memory.keys()])
    if (id.startsWith(ownedID("", uid))) memory.delete(id)
})

/** Forgets the secret once it is no longer useful (an expired or failed export). */
export function forgetAccountExportLinkToken(
  exportID: string,
  storage: Pick<Storage, "removeItem"> | undefined = typeof window ===
  "undefined"
    ? undefined
    : window.sessionStorage,
  uid = ""
): void {
  if (uid) forgetAccountExportLinkToken(ownedID(exportID, uid), storage)
  memory.delete(exportID)
  try {
    storage?.removeItem(storageKey(exportID))
  } catch {
    // Nothing else to clear.
  }
}
