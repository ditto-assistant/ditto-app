import { createSignal } from "solid-js"
import { onAccountStorageForgotten } from "@/lib/accountStorage"

/**
 * Edits to a proposed post, kept in this tab per account.
 *
 * An earlier version kept them without the account. Which account such a draft
 * belongs to is settled once, when the tab first loads this version: with a
 * single account on the device it is that account's. With more, nobody can tell,
 * so it is shown to no one, and the proposal itself is still in the chat.
 */
const OWNED = "ditto:tweet-draft:v2:"
const UNOWNED = "ditto:tweet-draft:"
// Not text, and deliberately for every account: "check before posting again".
const UNCERTAIN = ":attempt-uncertain"
const SETTLED = "ditto:tweet-drafts-settled"

const ownedKey = (uid: string, id: string) => OWNED + JSON.stringify([uid, id])

export function readTweetDraft(uid: string, id: string): string | undefined {
  if (!uid) return undefined
  try {
    return sessionStorage.getItem(ownedKey(uid, id)) ?? undefined
  } catch {
    return undefined
  }
}

export function writeTweetDraft(
  uid: string,
  id: string,
  value: string | undefined
): void {
  if (!uid) return
  try {
    if (value === undefined) sessionStorage.removeItem(ownedKey(uid, id))
    else sessionStorage.setItem(ownedKey(uid, id), value)
  } catch {
    // Keep editing available when session storage is unavailable.
  }
}

const unownedKeys = (): string[] =>
  Array.from({ length: sessionStorage.length }, (_, index) =>
    sessionStorage.key(index)
  ).filter(
    (key): key is string =>
      !!key?.startsWith(UNOWNED) &&
      !key.startsWith(OWNED) &&
      !key.endsWith(UNCERTAIN)
  )

const [settled, setSettled] = createSignal(0, { ownedWrite: true })
/** Changes when drafts got their account: a card already open reads again. */
export const tweetDraftsSettled = settled

/** Call once it is known who is signed in. `accounts` is everyone who is. */
export function settleUnownedTweetDrafts(
  uid: string,
  accounts: readonly string[]
): void {
  try {
    if (sessionStorage.getItem(SETTLED)) return
    sessionStorage.setItem(SETTLED, "1")
    if (!uid || accounts.some((account) => account !== uid)) return
    const keys = unownedKeys()
    for (const key of keys) {
      const id = key.slice(UNOWNED.length)
      const text = sessionStorage.getItem(key)
      if (text !== null && readTweetDraft(uid, id) === undefined)
        sessionStorage.setItem(ownedKey(uid, id), text)
      sessionStorage.removeItem(key)
    }
    if (keys.length) setSettled((count) => count + 1)
  } catch {
    // Without storage there is nothing to settle.
  }
}

// An account was removed: a draft nobody can be shown may be its.
onAccountStorageForgotten((_uid, unsavedWork) => {
  if (unsavedWork !== "forget") return
  try {
    for (const key of unownedKeys()) sessionStorage.removeItem(key)
  } catch {
    // Without storage there is nothing to drop.
  }
})
