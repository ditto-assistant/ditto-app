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
 * Which backend generation wrote a lane's session cookies, which decides how
 * the smoke reaches share:
 * - "host-only": the DITTO-325 backend's __Host-session_ cookies. The share
 *   host keeps its own sessions and no longer sees the API's, so the smoke
 *   goes through its "Continue as" bridge.
 * - "legacy": the old lane names on .heyditto.ai, from a backend before
 *   DITTO-325. The share host reads the same cookies and renders its roster.
 * - "legacy-guarded": only the old lane names, none on .heyditto.ai. A
 *   backend before DITTO-325 behind the lane routes' Caddy guard, which
 *   strips Domain from every cookie it passes, so the cookies stay on the
 *   host that set them. Its share host cannot see the API's sign-in and has
 *   no bridge either, so share cannot pass until the backend branch is
 *   rebased onto DITTO-325.
 * - "unknown": neither shape, including an empty jar.
 */
export type LaneCookieGeneration =
  | "host-only"
  | "legacy"
  | "legacy-guarded"
  | "unknown"

export function laneCookieGeneration(
  jar: readonly JarCookie[]
): LaneCookieGeneration {
  if (jar.some((cookie) => cookie.name.startsWith(HOST_ONLY_LANE_PREFIX)))
    return "host-only"
  const legacy = jar.filter((cookie) => LEGACY_LANE_COOKIE.test(cookie.name))
  if (!legacy.length) return "unknown"
  return legacy.some((cookie) => cookie.domain.startsWith("."))
    ? "legacy"
    : "legacy-guarded"
}

/** Whether the lane is the DITTO-325 generation (see laneCookieGeneration). */
export function laneWritesHostOnlyCookies(jar: readonly JarCookie[]): boolean {
  return laneCookieGeneration(jar) === "host-only"
}

/**
 * The share stage's explanation for a "legacy-guarded" lane, so its failure
 * names the cause instead of a bare roster assertion.
 */
export const LEGACY_GUARDED_SHARE =
  "pre-DITTO-325 lane backend behind the host-only cookie guard: its " +
  "old-named session cookies now stay on the API host, so the share host " +
  "cannot see this sign-in and has no Continue-as bridge. Rebase the pinned " +
  "backend branch onto the DITTO-325 change"

/**
 * Every session cookie must sit host-only on one of the lane's hosts, and at
 * least one on requiredHost (the API host for the lane row, the share host
 * for the share row), or nothing was checked. A lane that writes only legacy
 * names on the parent domain gets a warning instead of a failure, so every PR
 * pinned to an older backend branch does not go red until that branch is
 * rebased. Once the lane writes __Host-session_ cookies, any session cookie
 * off its hosts fails.
 */
export function sessionCookieScope(
  jar: readonly JarCookie[],
  requiredHost: string,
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
  if (!sessions.some((cookie) => cookie.domain === requiredHost))
    return {
      status: "fail",
      detail: `no session cookie on ${requiredHost}, so nothing was checked`,
    }
  // Host-only old names pass: nothing rides on .heyditto.ai. Say which
  // generation it is, because its share stage cannot pass.
  const guarded =
    laneCookieGeneration(sessions) === "legacy-guarded"
      ? "; old __session_ lane names, so a pre-DITTO-325 backend behind the host-only cookie guard"
      : ""
  return {
    status: "pass",
    detail: `${sessions.length} session cookies, all host-only on ${[...new Set(sessions.map((cookie) => cookie.domain))].join(", ")}${guarded}`,
  }
}
