/**
 * What this browser keeps per account in localStorage and sessionStorage, and
 * who each entry belongs to. Signing one account out must leave the others'
 * entries, and removing one from the device must take all of its own, so both
 * ask here. A new per-account key belongs in this list.
 *
 * Each format says how it writes an account's id, and a key is compared with
 * exactly that. Never match on a bare prefix: one account's id can begin with
 * another's, and an id may itself hold a colon or a percent sign. A key that
 * puts more after the id must encode it, so that the separator can't be part of
 * one (see accountKeyPart).
 */
export const LAST_EVENTS_STORAGE_PREFIX = "ditto:chat-socket:last-events:"
export const PENDING_DELETES_STORAGE_PREFIX = "ditto:pending-message-deletes:"

/** An account's id as part of a key. Usual ids come out as they are. */
export const accountKeyPart = (uid: string): string => encodeURIComponent(uid)

/** Whether the part of a key after its prefix is this account's. */
const formats = {
  /** The id as it is, and nothing else. */
  raw: (rest: string, uid: string) => rest === uid,
  /** The encoded id, and nothing else. */
  encoded: (rest: string, uid: string) => rest === accountKeyPart(uid),
  /** The encoded id, a colon, and more. */
  encodedFirst: (rest: string, uid: string) =>
    rest.startsWith(accountKeyPart(uid) + ":"),
  /** As encodedFirst, with the whole of it encoded once more. */
  encodedTwice: (rest: string, uid: string) =>
    rest.startsWith(encodeURIComponent(accountKeyPart(uid) + ":")),
  /** The id as it is, a NUL, and more. */
  nul: (rest: string, uid: string) => rest.startsWith(uid + "\0"),
  /** First in a JSON array. */
  json: (rest: string, uid: string) => JSON.parse(rest)[0] === uid,
  /** Second in a JSON array. */
  jsonSecond: (rest: string, uid: string) => JSON.parse(rest)[1] === uid,
  /** Second in a JSON array that is the whole key; the prefix ends before it. */
  jsonKey: (rest: string, uid: string) => JSON.parse("[" + rest)[0] === uid,
}

/**
 * - `data`: forgotten whenever the account leaves.
 * - `work`: something the person wrote and may not have saved; see UnsavedWork.
 * - `keep`: outlives even signing out. Money and "may already have been sent"
 *   guards hold no private text, and losing one could pay or post twice.
 * - `drafts`: composer drafts, which forgetAccountDrafts decides about.
 */
type Kind = "data" | "work" | "keep" | "drafts"

/**
 * What happens to unsaved work when an account leaves:
 * - `forget`: all of it goes. The person removed the account from this device.
 * - `forget-stored`: what is in localStorage goes, and this tab keeps its own.
 *   The person signed out.
 * - `keep`: it waits for them. The session ended without them asking.
 */
export type UnsavedWork = "forget" | "forget-stored" | "keep"

// The first match wins, so a longer prefix goes before a shorter one.
const ENTRIES: ReadonlyArray<readonly [string, keyof typeof formats, Kind]> = [
  [LAST_EVENTS_STORAGE_PREFIX, "raw", "data"],
  [PENDING_DELETES_STORAGE_PREFIX, "raw", "data"],

  ["ditto:v2-temporary-chats:active:", "encoded", "work"],
  ["ditto:v2-temporary-chats:", "encoded", "work"],
  ["ditto:v2:file-draft:", "json", "work"],
  ["ditto:studio:project-draft:v1:", "json", "work"],
  ["ditto:instruction-draft:", "encodedFirst", "work"],
  ["ditto:tweet-draft:v2:", "json", "work"],
  ["ditto.pendingComposerPrefill:", "encodedFirst", "work"],
  ["ditto.crossToolBriefDraft.v1.", "raw", "work"],
  ["ditto.landingNote.v1.", "raw", "work"],
  ["ditto.crew.v3.", "raw", "work"],
  ["onboarding-selections:v1:", "encodedFirst", "work"],

  ["ditto:temporary-uploads:pending:", "encodedFirst", "data"],
  ["ditto:temporary-uploads:tab-live:", "encodedFirst", "data"],
  ["ditto:confirmed-command:", "nul", "data"],
  ["ditto:v2-notifications-history:", "encoded", "data"],
  ["ditto:v2-notifications-seen:", "encoded", "data"],
  ["ditto:v2:file-selection:", "json", "data"],
  ["ditto.v2.file-recents.v1:", "encodedFirst", "data"],
  ["ditto.v2.file-preferences.v1:", "encodedFirst", "data"],
  ["ditto:v2-card-surface:", "encodedTwice", "data"],
  ["ditto:recent-repos:", "encodedFirst", "data"],
  ["ditto.accountExport.link.v2:", "encodedFirst", "data"],
  ["ditto:tos-accepted:", "encodedFirst", "data"],
  ["ditto.billingSelection:", "encodedFirst", "data"],
  ["ditto.autoTopUpSetupHandoff:", "encodedFirst", "data"],
  ["ditto.cardAskHandoff:", "raw", "data"],
  ["ditto:recent-spaces:", "encoded", "data"],
  ["ditto:connector-threads-seen:", "json", "data"],
  ["ditto:trajectory:v1:", "encodedFirst", "data"],
  ["ditto:router-shortcuts:", "json", "data"],
  ["ditto:code-task-prefs:", "encoded", "data"],
  ["ditto:code-workspace:", "encoded", "data"],
  ["ditto:code-last-repo:", "encoded", "data"],
  ["ditto:code-runtime:", "encoded", "data"],
  ["code:selected:", "encodedFirst", "data"],
  ["tasks:selected:", "encodedFirst", "data"],
  ["ditto.v2.chatsSidebar.manualOrder:", "encodedFirst", "data"],
  ["ditto.v2.chatAppsPrefs:", "raw", "data"],
  ["ditto.desktop.discord.serverOrder:v1:", "raw", "data"],
  ["ditto.desktop.discord.pinnedChannels:v1:", "raw", "data"],
  ["ditto-launcher-chat-apps:", "raw", "data"],
  ["ditto-inline-completion:", "raw", "data"],
  ["ditto.workflowRecommendations.seen.", "raw", "data"],
  ["ditto.crossToolIntent.v1.", "raw", "data"],
  ["ditto.onboarding.v3.", "raw", "data"],
  ["ditto:onboarding-stage:", "raw", "data"],
  ["ditto.autoTopUpOfferDismissed:", "raw", "data"],
  ["apps:pending-composio:", "raw", "data"],
  ["apps:saved-composio:", "raw", "data"],
  ["apps:scan-offers:", "raw", "data"],
  ['["space-reader",', "jsonKey", "data"],
  ['["home-pins",', "jsonKey", "data"],

  ["ditto:composer-draft:v1:", "jsonSecond", "drafts"],
  ["ditto:composer-confirmed:v1:", "json", "keep"],
  ["ditto:tao-pending:", "raw", "keep"],
  ["ditto.chainGammaFinalizedSpend:", "raw", "keep"],
]

/** A preview build puts its generation before some keys. */
const withoutPreview = (key: string) => key.replace(/^preview:[^:]*:/, "")
const entryOf = (key: string) =>
  ENTRIES.find(([prefix]) => key.startsWith(prefix))

/** What kind of entry of this account `key` holds, or null for anyone else's. */
function kindFor(key: string, uid: string): Kind | null {
  key = withoutPreview(key)
  const entry = uid ? entryOf(key) : null
  if (!entry) return null
  const [prefix, format, kind] = entry
  try {
    return formats[format](key.slice(prefix.length), uid) ? kind : null
  } catch {
    // An unreadable key does not establish ownership.
    return null
  }
}

/** Whether `key` outlives even signing out, whoever's it is. */
export const isAlwaysKept = (key: string): boolean =>
  entryOf(withoutPreview(key))?.[2] === "keep"

// Accounts whose session ended without them asking, and whose unsaved work waits
// here. Others leaving, even the last one, must not take it.
const WAITING = "ditto:unsaved-work-waiting"
function waitingAccounts(): string[] {
  try {
    const uids: unknown = JSON.parse(localStorage.getItem(WAITING) ?? "[]")
    return Array.isArray(uids)
      ? uids.filter((uid): uid is string => typeof uid === "string")
      : []
  } catch {
    return []
  }
}
function setWaiting(uid: string, waits: boolean): void {
  const before = waitingAccounts()
  if (before.includes(uid) === waits) return
  const uids = before.filter((other) => other !== uid)
  if (waits) uids.push(uid)
  try {
    if (uids.length) localStorage.setItem(WAITING, JSON.stringify(uids))
    else localStorage.removeItem(WAITING)
  } catch {
    // Storage may be blocked; then no work waits in it either.
  }
}

/** Whether `key` holds unsaved work that waits for its account to return. */
export const isWaitingWork = (key: string): boolean =>
  key === WAITING ||
  waitingAccounts().some((uid) => kindFor(key, uid) === "work")

type ForgottenListener = (uid: string, unsavedWork: UnsavedWork) => void
const listeners = new Set<ForgottenListener>()

/**
 * For a store that keeps an account's data in memory too, or for many accounts
 * under one key: let go of it, or its next write would put it back. Called once
 * the entries are gone, in every open tab. Work that is being kept and is not
 * stored yet has to be stored here.
 */
export function onAccountStorageForgotten(
  listener: ForgottenListener
): () => void {
  listeners.add(listener)
  return () => listeners.delete(listener)
}

function forgetInThisTab(uid: string, unsavedWork: UnsavedWork): void {
  for (const [read, goes] of [
    [() => localStorage, unsavedWork !== "keep"],
    [() => sessionStorage, unsavedWork === "forget"],
  ] as const) {
    try {
      const storage = read()
      for (let index = storage.length - 1; index >= 0; index--) {
        const key = storage.key(index)
        if (key === null) continue
        const kind = kindFor(key, uid)
        if (kind === "data" || (kind === "work" && goes))
          storage.removeItem(key)
      }
    } catch {
      // Storage may be blocked; then nothing was stored either.
    }
  }
  for (const listener of [...listeners]) {
    try {
      listener(uid, unsavedWork)
    } catch (error) {
      // One store must not stop the others from letting go.
      console.error(
        "Could not forget an account's data",
        error instanceof Error ? error.name : ""
      )
    }
  }
}

// Other tabs hold their own copies, in memory and in sessionStorage. A storage
// event reaches them, and the message is taken back at once.
const ANNOUNCEMENT = "ditto:account-forgotten"
const isUnsavedWork = (value: unknown): value is UnsavedWork =>
  value === "forget" || value === "forget-stored" || value === "keep"
if (typeof window !== "undefined")
  window.addEventListener("storage", (event) => {
    if (event.key !== ANNOUNCEMENT || !event.newValue) return
    try {
      const [uid, unsavedWork]: unknown[] = JSON.parse(event.newValue)
      if (typeof uid === "string" && uid && isUnsavedWork(unsavedWork))
        forgetInThisTab(uid, unsavedWork)
    } catch {
      // Not ours.
    }
  })

/** Delete what this browser keeps for an account that left it. */
export function forgetAccountStorage(
  uid: string,
  unsavedWork: UnsavedWork
): void {
  if (!uid) return
  setWaiting(uid, unsavedWork === "keep")
  forgetInThisTab(uid, unsavedWork)
  try {
    localStorage.setItem(ANNOUNCEMENT, JSON.stringify([uid, unsavedWork]))
    localStorage.removeItem(ANNOUNCEMENT)
  } catch {
    // Storage may be blocked; then other tabs share nothing with this one.
  }
}
