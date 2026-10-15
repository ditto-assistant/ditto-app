/**
 * The unified preview smoke's session-cookie scope row (DITTO-325), decided
 * from the browser jar alone so its pass, warn and fail branches can be tested
 * without a lane. Details carry cookie names, hosts and sizes, never values.
 */

export interface JarCookie {
  name: string
  value: string
  /** Playwright reports a Domain cookie as ".heyditto.ai", a host-only one by its exact host. */
  domain: string
}

export interface CookieScopeVerdict {
  status: "pass" | "warn" | "fail"
  detail: string
}

const SESSION_COOKIE = /^(?:__Host-)?_*session(?:_|$)/
const HOST_ONLY_LANE_PREFIX = "__Host-session_"
/**
 * The parent-domain lane names a backend from before DITTO-325 writes:
 * __session_pr_N, __session_be_N, __session_br_N, __session_staging_N and
 * their _a_<16 hex> roster slots. The backend's own cookie-scope tests keep
 * them from coming back, so the smoke only reports them.
 */
const LEGACY_LANE_COOKIE =
  /^__session_(?:(?:pr|be|br)_[1-9][0-9]*|staging_[1-9][0-9]*)(?:_a_[0-9a-f]{16})?$/
const PARENT_DOMAIN = ".heyditto.ai"

/**
 * Whether the lane's backend is the DITTO-325 generation, which writes
 * __Host-session_ cookies; the older one never does. Such a lane's share host
 * keeps its own sessions and no longer sees the API's, so the smoke reaches
 * share through its "Continue as" bridge.
 */
export function laneWritesHostOnlyCookies(jar: readonly JarCookie[]): boolean {
  return jar.some((cookie) => cookie.name.startsWith(HOST_ONLY_LANE_PREFIX))
}

/**
 * Every session cookie must sit host-only on one of the lane's hosts, and at
 * least one on its API host, or nothing was checked. A lane that writes only
 * legacy names on the parent domain gets a warning instead of a failure, so
 * every PR pinned to an older backend branch does not go red until that
 * branch is rebased. Once the lane writes __Host-session_ cookies, any
 * session cookie off its hosts fails.
 */
export function sessionCookieScope(
  jar: readonly JarCookie[],
  apiHost: string,
  laneHosts: ReadonlySet<string>
): CookieScopeVerdict {
  const sessions = jar.filter((cookie) => SESSION_COOKIE.test(cookie.name))
  if (!sessions.length)
    return {
      status: "fail",
      detail: "no session cookie in the jar, so nothing was checked",
    }
  const escaped = sessions.filter(
    (cookie) => cookie.domain.startsWith(".") || !laneHosts.has(cookie.domain)
  )
  if (escaped.length) {
    const bytes = escaped.reduce(
      (sum, cookie) => sum + cookie.name.length + cookie.value.length + 3,
      0
    )
    const where = escaped
      .map((cookie) => cookie.name + "@" + cookie.domain)
      .join(", ")
    const legacy =
      !laneWritesHostOnlyCookies(sessions) &&
      escaped.every(
        (cookie) =>
          cookie.domain === PARENT_DOMAIN &&
          LEGACY_LANE_COOKIE.test(cookie.name)
      )
    return legacy
      ? {
          status: "warn",
          detail: `lane backend predates DITTO-325 host-only cookies (${escaped.length} cookies, ${bytes} B off the lane): ${where}`,
        }
      : {
          status: "fail",
          detail: `${escaped.length} of ${sessions.length} session cookies leave the lane (${bytes} B): ${where}`,
        }
  }
  if (!sessions.some((cookie) => cookie.domain === apiHost))
    return {
      status: "fail",
      detail: `no session cookie on ${apiHost}, so nothing was checked`,
    }
  return {
    status: "pass",
    detail: `${sessions.length} session cookies, all host-only on ${[...new Set(sessions.map((cookie) => cookie.domain))].join(", ")}`,
  }
}
