// A `pr-N` preview links Backroom at `https://pr-N-backroom.heyditto.ai`, and
// its "Continue with Ditto" button signs operators in through this app at
// `https://pr-N-app.heyditto.ai/login?redirect=<Backroom URL>`. Both hosts
// share the lane's `__session_pr_N` cookie, so once the app has signed in the
// operator only needs to be sent back.
//
// This is the ONLY absolute URL Login will leave for. Everything else stays on
// the same-origin path rules in pendingRedirect, and production (or any host
// that is not exactly `pr-N-app.heyditto.ai`) never accepts an absolute URL.

const PREVIEW_APP_HOST = /^pr-([1-9]\d*)-app\.heyditto\.ai$/

/**
 * Returns `target` normalised when it is a URL on the current lane's own
 * Backroom (same N, https, default port, no credentials), otherwise null.
 * `host` is `window.location.host`, which includes any port.
 */
export function previewBackroomReturn(
  target: string,
  host: string
): string | null {
  const lane = PREVIEW_APP_HOST.exec(host.toLowerCase())
  if (!lane) return null
  const backroomOrigin = `https://pr-${lane[1]}-backroom.heyditto.ai`
  // Compare the raw text as well as the parsed origin, so URL parsing quirks
  // (backslashes, explicit default ports, userinfo, odd casing) cannot turn a
  // string we would not have written into one that parses as the lane origin.
  if (!target.startsWith(`${backroomOrigin}/`)) return null
  let url: URL
  try {
    url = new URL(target)
  } catch {
    return null
  }
  if (url.origin !== backroomOrigin || url.username || url.password) {
    return null
  }
  return url.href
}

/**
 * The in-app destination for a post-login redirect that is not a Backroom
 * return: app-internal paths pass through, anything absolute or
 * protocol-relative falls back to the app root.
 */
export function sameOriginPostLoginPath(target: string): string {
  return target.startsWith("/") &&
    !target.startsWith("//") &&
    !target.startsWith("/\\")
    ? target
    : "/"
}
