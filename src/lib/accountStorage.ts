/**
 * What this browser keeps per account in localStorage and sessionStorage, and
 * who each entry belongs to. Signing one account out must leave the others'
 * entries, and removing one from the device must take all of its own, so both
 * ask here. A new per-account key belongs in this list.
 *
 * An owner is read out of the key and compared whole. Never match on a prefix:
 * one account's id can begin with another's.
 */
export const LAST_EVENTS_STORAGE_PREFIX = "ditto:chat-socket:last-events:"
export const PENDING_DELETES_STORAGE_PREFIX = "ditto:pending-message-deletes:"

/** How the uid sits in the part of a key after its prefix. */
const owners = {
  /** All of it. */
  whole: (rest: string): unknown => decodeURIComponent(rest),
  /** Before the first colon. */
  first: (rest: string): unknown =>
    rest.includes(":") ? decodeURIComponent(rest.split(":")[0]) : null,
  /** Before the first colon, with the whole part encoded. */
  encodedFirst: (rest: string): unknown =>
    decodeURIComponent(rest).split(":")[0],
  /** Before the first NUL. */
  nul: (rest: string): unknown => rest.split("\0")[0],
  /** First in a JSON array. */
  json: (rest: string): unknown => JSON.parse(rest)[0],
  /** Second in a JSON array. */
  jsonSecond: (rest: string): unknown => JSON.parse(rest)[1],
  /** Second in a JSON array that is the whole key; the prefix ends before it. */
  jsonKey: (rest: string): unknown => JSON.parse("[" + rest)[0],
}

/**
 * - `data`: forgotten whenever the account leaves.
 * - `work`: something the person wrote and may not have saved. Forgotten when
 *   they remove the account from this device, kept when the session ended
 *   without them asking.
 * - `keep`: never forgotten here. Money and "may already have been sent" guards
 *   hold no private text, and losing one could pay or post twice.
 */
type Kind = "data" | "work" | "keep"

// The first match wins, so a longer prefix goes before a shorter one.
const ENTRIES: ReadonlyArray<readonly [string, keyof typeof owners, Kind]> = [
  [LAST_EVENTS_STORAGE_PREFIX, "whole", "data"],
  [PENDING_DELETES_STORAGE_PREFIX, "whole", "data"],

  ["ditto:v2-temporary-chats:active:", "whole", "work"],
  ["ditto:v2-temporary-chats:", "whole", "work"],
  ["ditto:v2:file-draft:", "json", "work"],
  ["ditto:studio:project-draft:v1:", "json", "work"],
  ["ditto:instruction-draft:", "first", "work"],
  ["ditto:tweet-draft:v2:", "json", "work"],
  ["ditto.pendingComposerPrefill:", "first", "work"],
  ["ditto.crossToolBriefDraft.v1.", "whole", "work"],
  ["ditto.landingNote.v1.", "whole", "work"],
  ["ditto.crew.v3.", "whole", "work"],
  ["onboarding-selections:v1:", "first", "work"],

  ["ditto:temporary-uploads:pending:", "first", "data"],
  ["ditto:temporary-uploads:tab-live:", "first", "data"],
  ["ditto:confirmed-command:", "nul", "data"],
  ["ditto:v2-notifications-history:", "whole", "data"],
  ["ditto:v2-notifications-seen:", "whole", "data"],
  ["ditto:v2:file-selection:", "json", "data"],
  ["ditto.v2.file-recents.v1:", "first", "data"],
  ["ditto.v2.file-preferences.v1:", "first", "data"],
  ["ditto:v2-card-surface:", "encodedFirst", "data"],
  ["ditto:recent-spaces:", "whole", "data"],
  ["ditto:connector-threads-seen:", "json", "data"],
  ["ditto:trajectory:v1:", "first", "data"],
  ["ditto:router-shortcuts:", "json", "data"],
  ["ditto:code-task-prefs:", "whole", "data"],
  ["ditto:code-workspace:", "whole", "data"],
  ["ditto:code-last-repo:", "whole", "data"],
  ["ditto:code-runtime:", "whole", "data"],
  ["code:selected:", "first", "data"],
  ["tasks:selected:", "first", "data"],
  ["ditto.v2.chatsSidebar.manualOrder:", "first", "data"],
  ["ditto.v2.chatAppsPrefs:", "whole", "data"],
  ["ditto.desktop.discord.serverOrder:v1:", "whole", "data"],
  ["ditto.desktop.discord.pinnedChannels:v1:", "whole", "data"],
  ["ditto-launcher-chat-apps:", "whole", "data"],
  ["ditto-inline-completion:", "whole", "data"],
  ["ditto.workflowRecommendations.seen.", "whole", "data"],
  ["ditto.crossToolIntent.v1.", "whole", "data"],
  ["ditto.onboarding.v3.", "whole", "data"],
  ["ditto:onboarding-stage:", "whole", "data"],
  ["ditto.autoTopUpOfferDismissed:", "whole", "data"],
  ["apps:pending-composio:", "whole", "data"],
  ["apps:saved-composio:", "whole", "data"],
  ["apps:scan-offers:", "whole", "data"],
  ['["space-reader",', "jsonKey", "data"],
  ['["home-pins",', "jsonKey", "data"],

  // forgetAccountDrafts decides when a composer draft goes.
  ["ditto:composer-draft:v1:", "jsonSecond", "keep"],
  ["ditto:composer-confirmed:v1:", "json", "keep"],
  ["ditto:tao-pending:", "whole", "keep"],
  ["ditto.chainGammaFinalizedSpend:", "whole", "keep"],
]

function entryOf(key: string): { uid: string; kind: Kind } | null {
  const entry = ENTRIES.find(([prefix]) => key.startsWith(prefix))
  if (!entry) return null
  const [prefix, shape, kind] = entry
  try {
    const uid = owners[shape](key.slice(prefix.length))
    return typeof uid === "string" && uid ? { uid, kind } : null
  } catch {
    // An unreadable key does not establish ownership.
    return null
  }
}

/** Whether `key` holds an entry of one of these accounts. */
export function isStoredForAccount(key: string, uids: string[]): boolean {
  const entry = entryOf(key)
  return !!entry && uids.includes(entry.uid)
}

const listeners = new Set<(uid: string) => void>()

/**
 * For a store that holds an account's entries in memory too: let go of them, or
 * its next write would put them back. Called once the entries are gone.
 */
export function onAccountStorageForgotten(
  listener: (uid: string) => void
): () => void {
  listeners.add(listener)
  return () => listeners.delete(listener)
}

/**
 * Delete what this browser keeps for an account that left it. `keepUnsavedWork`
 * is for a session that ended without a request to remove the account.
 */
export function forgetAccountStorage(
  uid: string,
  { keepUnsavedWork = false }: { keepUnsavedWork?: boolean } = {}
): void {
  if (!uid) return
  for (const read of [() => localStorage, () => sessionStorage]) {
    try {
      const storage = read()
      for (let index = storage.length - 1; index >= 0; index--) {
        const key = storage.key(index)
        const entry = key === null ? null : entryOf(key)
        if (key === null || entry?.uid !== uid || entry.kind === "keep")
          continue
        if (entry.kind === "work" && keepUnsavedWork) continue
        storage.removeItem(key)
      }
    } catch {
      // Storage may be blocked; then nothing was stored either.
    }
  }
  for (const listener of listeners) listener(uid)
}
