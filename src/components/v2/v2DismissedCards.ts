/**
 * Durable record of which cards the user has dismissed.
 *
 * Attention cards are *derived* from message tool results on every load, not
 * stored — there is no card table in the backend, and dismissal was previously
 * held in a plain signal. So a dismissed card came straight back on refresh,
 * and once the drawer started stacking resolved cards too, every card the user
 * had ever cleared came back with it.
 *
 * Card ids are stable across reloads (`messageID:toolCallID:kind`), so
 * recording the dismissed ones is enough to keep them gone.
 *
 * Scoped per user: a shared device must not carry one account's dismissals
 * into another's drawer.
 */
const KEY_PREFIX = "ditto:v2:dismissed-cards:"

/**
 * Ids are retained newest-first and capped. Without a cap this grows for the
 * lifetime of the account, and it is only ever consulted for cards still
 * present in recent history — an id old enough to fall off the end belongs to
 * a message the user would have to scroll a very long way to reach again.
 */
const MAX_RETAINED = 500

const storageKey = (userID: string): string => `${KEY_PREFIX}${userID}`

/** Storage throws in private-mode Safari and when quota is exhausted. A lost
 * dismissal is a re-appearing card, not a broken app, so every access is
 * best-effort. */
function safeRead(key: string): string | null {
  try {
    return localStorage.getItem(key)
  } catch {
    return null
  }
}

function safeWrite(key: string, value: string): void {
  try {
    localStorage.setItem(key, value)
  } catch {
    /* best-effort */
  }
}

export function loadDismissedCardIDs(userID: string): Set<string> {
  if (!userID) return new Set()
  const raw = safeRead(storageKey(userID))
  if (!raw) return new Set()
  try {
    const parsed: unknown = JSON.parse(raw)
    if (!Array.isArray(parsed)) return new Set()
    return new Set(parsed.filter((id): id is string => typeof id === "string"))
  } catch {
    return new Set()
  }
}

export function saveDismissedCardIDs(userID: string, ids: Set<string>): void {
  if (!userID) return
  // Newest last in insertion order, so drop from the front when over cap.
  const all = [...ids]
  const retained = all.length > MAX_RETAINED ? all.slice(-MAX_RETAINED) : all
  safeWrite(storageKey(userID), JSON.stringify(retained))
}

export function clearDismissedCardIDs(userID: string): void {
  if (!userID) return
  try {
    localStorage.removeItem(storageKey(userID))
  } catch {
    /* best-effort */
  }
}
