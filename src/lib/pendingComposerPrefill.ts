const PREFIX = "ditto.pendingComposerPrefill:"
const DISCARD_IF_BLOCKED_PREFIX = "\u0000ditto.prefill.discard-if-blocked.v1:"

const key = (uid: string, threadId: string) =>
  `${PREFIX}${encodeURIComponent(uid)}:${encodeURIComponent(threadId)}`

export function queueComposerPrefill(
  uid: string,
  threadId: string,
  prompt: string,
  options?: { onBlocked?: "defer" | "discard" }
) {
  const value = prompt.trim()
  if (!uid || !threadId || !value) return
  try {
    sessionStorage.setItem(
      key(uid, threadId),
      options?.onBlocked === "discard"
        ? `${DISCARD_IF_BLOCKED_PREFIX}${value}`
        : value
    )
  } catch {
    // Navigation still succeeds when browser storage is unavailable.
  }
}

/** A one-visit starter must not appear after a saved draft is later cleared. */
export function discardBlockedComposerPrefill(uid: string, threadId: string) {
  if (!uid || !threadId) return
  try {
    const storageKey = key(uid, threadId)
    if (
      sessionStorage.getItem(storageKey)?.startsWith(DISCARD_IF_BLOCKED_PREFIX)
    ) {
      sessionStorage.removeItem(storageKey)
    }
  } catch {
    // Unavailable session storage does not block draft hydration.
  }
}

/** One-shot read. The caller decides whether the current draft is empty. */
export function consumeComposerPrefill(uid: string, threadId: string): string {
  if (!uid || !threadId) return ""
  try {
    const storageKey = key(uid, threadId)
    const value = sessionStorage.getItem(storageKey) ?? ""
    sessionStorage.removeItem(storageKey)
    return value.startsWith(DISCARD_IF_BLOCKED_PREFIX)
      ? value.slice(DISCARD_IF_BLOCKED_PREFIX.length)
      : value
  } catch {
    return ""
  }
}
