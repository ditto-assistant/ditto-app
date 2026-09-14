const PREFIX = "ditto.pendingComposerPrefill:"

const key = (uid: string, threadId: string) =>
  `${PREFIX}${encodeURIComponent(uid)}:${encodeURIComponent(threadId)}`

export function queueComposerPrefill(
  uid: string,
  threadId: string,
  prompt: string
) {
  const value = prompt.trim()
  if (!uid || !threadId || !value) return
  try {
    sessionStorage.setItem(key(uid, threadId), value)
  } catch {
    // Navigation still succeeds when browser storage is unavailable.
  }
}

/** One-shot read. The caller decides whether the current draft is empty. */
export function consumeComposerPrefill(uid: string, threadId: string): string {
  if (!uid || !threadId) return ""
  try {
    const storageKey = key(uid, threadId)
    const value = sessionStorage.getItem(storageKey) ?? ""
    sessionStorage.removeItem(storageKey)
    return value
  } catch {
    return ""
  }
}
