import { createSignal } from "solid-js"

/**
 * Closing the window a sign-in finished in, without trusting `window.opener`.
 *
 * Every hosted sign-in (Composio, a native app, an MCP server) runs in a popup
 * Ditto opened. Microsoft's and Google's sign-in pages send
 * Cross-Origin-Opener-Policy, and once the popup has visited one the browser
 * severs it from Ditto for good: back on Ditto's own callback page
 * `window.opener` is null, and the tab that opened the popup reads
 * `popup.closed === true` while it is still on screen. Verified in Chromium,
 * Chrome and Edge (DITTO-1818). A window opened by script may still close
 * itself, so the callback always tries; code that waited for an opener left
 * the window open.
 *
 * Some windows still cannot close: one the browser opened as a tab, a mobile
 * browser, an embedded webview. Those get a short "you can close this window"
 * notice instead of the whole app, so nobody is left wondering which of two
 * Ditto windows is the real one.
 */

/** How long a window gets to close before the notice appears. */
export const CONNECTION_WINDOW_CLOSE_GRACE_MS = 600

const [noticeVisible, setNoticeVisible] = createSignal(false)

/** True once a finished sign-in window failed to close itself. */
export const connectionWindowNoticeVisible = noticeVisible

export function dismissConnectionWindowNotice(): void {
  setNoticeVisible(false)
}

export function closeConnectionWindow(target: Window = window): void {
  try {
    target.close()
  } catch {
    // Some embedded browsers throw instead of ignoring the request.
  }
  target.setTimeout(() => {
    if (!target.closed) setNoticeVisible(true)
  }, CONNECTION_WINDOW_CLOSE_GRACE_MS)
}
