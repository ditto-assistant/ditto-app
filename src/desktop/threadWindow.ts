/**
 * Pop-out thread windows on Ditto Desktop (FB-143). The main process opens a
 * chat in a window of its own at `/chat/<id>?window=thread`; this module is
 * the renderer's side: whether this build can pop a chat out, asking for it,
 * and whether the current window is such a pop-out.
 */

export const THREAD_WINDOW_PARAM = "window"
export const THREAD_WINDOW_VALUE = "thread"
const THREAD_WINDOW_SESSION_KEY = "ditto.desktop.threadWindow"

function readThreadWindowFlag(): boolean {
  if (typeof window === "undefined" || !window.dittoDesktop) return false
  try {
    const params = new URLSearchParams(window.location.search)
    if (params.get(THREAD_WINDOW_PARAM) === THREAD_WINDOW_VALUE) {
      // sessionStorage is per window, so a reload (whose URL the app has
      // since rewritten) still knows it is a pop-out.
      window.sessionStorage.setItem(THREAD_WINDOW_SESSION_KEY, "1")
      return true
    }
    return window.sessionStorage.getItem(THREAD_WINDOW_SESSION_KEY) === "1"
  } catch {
    return false
  }
}

let threadWindowFlag: boolean | undefined

/** True in a pop-out thread window, read once per page load. */
export function isThreadWindow(): boolean {
  threadWindowFlag ??= readThreadWindowFlag()
  return threadWindowFlag
}

/** Reset the cached flag (unit tests). */
export function resetThreadWindowFlag(): void {
  threadWindowFlag = undefined
}

/** A chat id that can open in its own window: a real thread, not Main's alias. */
export function canPopOutThread(threadId: string | null | undefined): boolean {
  return (
    !!threadId &&
    threadId !== "main" &&
    typeof window !== "undefined" &&
    typeof window.dittoDesktop?.openThreadWindow === "function"
  )
}

/**
 * Open the chat in its own desktop window. Resolves false when this build
 * cannot (web, mobile, an older desktop build) or the desktop refused the id.
 */
export async function openThreadWindow(threadId: string): Promise<boolean> {
  if (!canPopOutThread(threadId)) return false
  try {
    return (await window.dittoDesktop?.openThreadWindow?.(threadId)) === true
  } catch {
    return false
  }
}
