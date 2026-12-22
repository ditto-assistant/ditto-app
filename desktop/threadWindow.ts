/**
 * Pop-out thread windows: one chat opened in a window of its own, beside the
 * main Ditto window. The renderer asks for one by thread id; the main process
 * validates the id, builds the window URL from the trusted app URL and keeps
 * at most one window per thread (asking again focuses the existing one).
 */

/** Query parameter the renderer reads to know it is a pop-out thread window. */
export const THREAD_WINDOW_PARAM = "window"
export const THREAD_WINDOW_VALUE = "thread"

/** Default and minimum size of a pop-out thread window. */
export const THREAD_WINDOW_SIZE = { width: 720, height: 820 } as const
export const THREAD_WINDOW_MIN_SIZE = { width: 480, height: 520 } as const

/** Upper bound on a thread id; real ids are far shorter. */
const MAX_THREAD_ID_LENGTH = 256

/**
 * A thread id the renderer may ask to pop out, or null. Ids become one path
 * segment, so anything that could change the path, query or fragment, any
 * whitespace or control character, and the "main" alias (no thread) are
 * refused instead of being escaped into something else.
 */
export function normalizeThreadWindowId(value: unknown): string | null {
  if (typeof value !== "string") return null
  const id = value.trim()
  if (!id || id.length > MAX_THREAD_ID_LENGTH || id !== value) return null
  if (id === "main" || id === "." || id === "..") return null
  // oxlint-disable-next-line no-control-regex -- refuse ASCII control characters in thread ids
  if (/[\s/\\?#%\u0000-\u001f\u007f]/u.test(id)) return null
  return id
}

/**
 * The URL a pop-out window loads: the trusted app URL's origin with the
 * thread's chat path, keeping the app URL's own query and marking the window.
 */
export function threadWindowURL(appURL: URL, threadId: string): URL {
  const url = new URL(appURL.toString())
  url.pathname = `/chat/${encodeURIComponent(threadId)}`
  url.hash = ""
  url.searchParams.set(THREAD_WINDOW_PARAM, THREAD_WINDOW_VALUE)
  return url
}

export interface ThreadWindowLike {
  isDestroyed(): boolean
}

/**
 * Pop-out windows by thread id. A destroyed window is forgotten, so asking for
 * its thread again opens a new one.
 */
export class ThreadWindowRegistry<W extends ThreadWindowLike> {
  private readonly windows = new Map<string, W>()

  get(threadId: string): W | undefined {
    const window = this.windows.get(threadId)
    if (window && window.isDestroyed()) {
      this.windows.delete(threadId)
      return undefined
    }
    return window
  }

  set(threadId: string, window: W): void {
    this.windows.set(threadId, window)
  }

  delete(threadId: string, window: W): void {
    if (this.windows.get(threadId) === window) this.windows.delete(threadId)
  }
}
