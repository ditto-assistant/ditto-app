/**
 * Session-scoped persistence for scroll positions, keyed by an arbitrary
 * string (e.g. a Settings tab id).
 *
 * Built for WKWebView memory-pressure reloads on iOS: the OS can kill the web
 * content process while the app is backgrounded and reload the page on return,
 * which loses all in-memory scroll state. sessionStorage survives that reload
 * (it is scoped to the web view session, not the content process) but clears
 * on a fresh app launch — exactly the lifetime we want: resume where you were
 * after an involuntary reload, start at the top on a genuinely new session.
 *
 * Writes are cheap in-memory sets flushed to sessionStorage on a throttle,
 * plus an eager flush on `pagehide` and on `visibilitychange` → hidden. The
 * hidden flush matters most: memory-pressure terminations never fire
 * `pagehide`, and they overwhelmingly happen while the page is backgrounded,
 * so flushing when visibility goes hidden is the last reliable write.
 */
export interface PersistedScrollPositions {
  /** Last saved position for `key`, or 0 when none is stored. */
  get: (key: string) => number
  /** Record a position (0 clears the entry). Storage writes are throttled. */
  set: (key: string, scrollTop: number) => void
  /** Write all pending changes to sessionStorage immediately. */
  flush: () => void
  dispose: () => void
}

const DEFAULT_FLUSH_THROTTLE_MS = 250

export const createPersistedScrollPositions = (
  storagePrefix: string,
  throttleMs = DEFAULT_FLUSH_THROTTLE_MS
): PersistedScrollPositions => {
  const cache = new Map<string, number>()
  const dirty = new Set<string>()
  let flushTimer: ReturnType<typeof setTimeout> | undefined

  const storageKey = (key: string) => `${storagePrefix}${key}`

  const readStoredPosition = (key: string): number => {
    try {
      const raw = sessionStorage.getItem(storageKey(key))
      if (raw === null) return 0
      const value = Number(raw)
      return Number.isFinite(value) && value > 0 ? value : 0
    } catch {
      return 0
    }
  }

  const writeStoredPosition = (key: string, scrollTop: number) => {
    try {
      if (scrollTop > 0) {
        sessionStorage.setItem(storageKey(key), String(scrollTop))
      } else {
        sessionStorage.removeItem(storageKey(key))
      }
    } catch {
      // sessionStorage unavailable (private mode, storage pressure) — scroll
      // persistence is best-effort, degrade silently.
    }
  }

  const flush = () => {
    if (flushTimer !== undefined) {
      clearTimeout(flushTimer)
      flushTimer = undefined
    }
    for (const key of dirty) {
      writeStoredPosition(key, cache.get(key) ?? 0)
    }
    dirty.clear()
  }

  const scheduleFlush = () => {
    if (flushTimer !== undefined) return
    flushTimer = setTimeout(() => {
      flushTimer = undefined
      flush()
    }, throttleMs)
  }

  const flushWhenHidden = () => {
    if (document.visibilityState === "hidden") flush()
  }
  window.addEventListener("pagehide", flush)
  document.addEventListener("visibilitychange", flushWhenHidden)

  return {
    get: (key) => {
      const cached = cache.get(key)
      if (cached !== undefined) return cached
      const stored = readStoredPosition(key)
      cache.set(key, stored)
      return stored
    },
    set: (key, scrollTop) => {
      const next = scrollTop > 0 ? Math.round(scrollTop) : 0
      if (cache.get(key) === next) return
      cache.set(key, next)
      dirty.add(key)
      scheduleFlush()
    },
    flush,
    dispose: () => {
      flush()
      window.removeEventListener("pagehide", flush)
      document.removeEventListener("visibilitychange", flushWhenHidden)
    },
  }
}
