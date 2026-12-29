/**
 * Removes expired Temporary Chats from this device when the app starts, when
 * somebody comes back to it, and now and then while it is open.
 *
 * The chat store (temporaryChats) sweeps too, but only once somebody opens
 * Temporary Chats. This works on storage alone, for every account that used
 * this device, and loads nothing: a second tab that kept a store of its own
 * would write an old list over the first one's. What such a chat uploaded is
 * already gone, because uploads end with the session or on the server's TTL.
 */

/** Followed by the user's id; the value is that user's list of chats. */
export const TEMPORARY_CHATS_STORAGE_PREFIX = "ditto:v2-temporary-chats:"

const CLEANUP_INTERVAL_MS = 10 * 60 * 1000

export function removeExpiredTemporaryChats(now = Date.now()): void {
  if (typeof localStorage === "undefined") return
  const keys: string[] = []
  try {
    for (let index = 0; index < localStorage.length; index++) {
      const key = localStorage.key(index)
      if (key?.startsWith(TEMPORARY_CHATS_STORAGE_PREFIX)) keys.push(key)
    }
  } catch {
    return // storage is blocked, so nothing was kept there either
  }
  for (const key of keys) {
    try {
      const chats: unknown = JSON.parse(localStorage.getItem(key) ?? "")
      if (!Array.isArray(chats)) continue
      const kept = chats.filter(
        (chat: { expiresAt?: unknown } | null) =>
          typeof chat?.expiresAt === "number" && chat.expiresAt > now
      )
      if (kept.length === chats.length) continue
      if (kept.length === 0) localStorage.removeItem(key)
      else localStorage.setItem(key, JSON.stringify(kept))
    } catch {
      // Not a list of chats (the open chat's id is kept under the same prefix).
    }
  }
}

let timer: ReturnType<typeof setInterval> | undefined

/** Call once when the app starts. */
export function startTemporaryChatCleanup(): void {
  removeExpiredTemporaryChats()
  if (timer) return
  timer = setInterval(() => removeExpiredTemporaryChats(), CLEANUP_INTERVAL_MS)
  // A phone or a sleeping computer stops timers; coming back is opening the app.
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "visible") removeExpiredTemporaryChats()
  })
}
