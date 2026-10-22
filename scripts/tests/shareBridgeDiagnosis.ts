/**
 * Why the unified preview smoke's share "Continue as" bridge (DITTO-325) did
 * not finish, decided from what the smoke observed rather than from a raw
 * Playwright error, which can carry credentials. Everything recorded here is
 * an HTTP status, a fixed error code, a page state or a host; never a token,
 * cookie, key or password.
 */

/**
 * A failure whose detail the smoke wrote itself from statuses, codes and
 * hosts, so the report may print it where any other error is suppressed.
 */
export class LabelledFailure extends Error {
  readonly detail: string
  constructor(detail: string) {
    super(detail)
    this.name = "LabelledFailure"
    this.detail = detail
  }
}

/** The wait the bridge was on, in order. */
export type ShareBridgeStep =
  | "the bridge to list the primary account"
  | "the share host's POST /auth/session"
  | "the redirect after the share session"
  | "the share sign-in page reload"

/** One answer from Identity Toolkit's accounts:signInWithCustomToken. */
export interface IdentityToolkitAnswer {
  status: number
  /** The google.rpc.ErrorInfo reason, such as API_KEY_HTTP_REFERRER_BLOCKED. */
  reason?: string
  /** The Firebase Auth server code, such as INVALID_CUSTOM_TOKEN. */
  code?: string
  /** The referrer Google says it blocked, reduced to an origin. */
  blockedReferrer?: string
}

export interface ShareBridgeObservations {
  step: ShareBridgeStep
  /** True when a Playwright wait ran out, rather than the page reporting an error. */
  timedOut: boolean
  /** #preview-session-bridge's data-state: loading, ready, empty or error. */
  bridgeState: string | null
  /** Whether the primary account's "Continue" button was on the page. */
  accountListed: boolean | null
  /** Statuses of the lane API's POST /api/v5/auth/session/handoff. */
  handoff: number[]
  identityToolkit: IdentityToolkitAnswer[]
  /** Codes read from the page's "sign-in failed" console errors. */
  consoleCodes: string[]
  /** Status of the share host's POST /auth/session, or null if never sent. */
  shareSession: number | null
  /** #sign-in-error's text when it is shown. */
  signInError: string | null
  shareHost: string
  /** The projectId of the share page's Firebase web config. */
  firebaseProject: string | null
}

export const REFERRER_BLOCKED = "API_KEY_HTTP_REFERRER_BLOCKED"

/** An origin with a trailing slash, as Google names a blocked referrer. */
function referrerOrigin(text: string): string {
  try {
    return new URL(text).origin + "/"
  } catch {
    return "an unparseable referrer"
  }
}

/**
 * Reads an error answer from Identity Toolkit. Only call it for a non-2xx
 * answer: a successful one carries ID and refresh tokens.
 */
export function readIdentityToolkitError(
  status: number,
  body: unknown
): IdentityToolkitAnswer {
  const error = (body as { error?: unknown } | null)?.error as
    | { message?: unknown; details?: unknown }
    | undefined
  const message = typeof error?.message === "string" ? error.message : ""
  const details = Array.isArray(error?.details) ? error.details : []
  const reason = details
    .map((detail) => (detail as { reason?: unknown } | null)?.reason)
    .find(
      (value): value is string =>
        typeof value === "string" && /^[A-Z][A-Z_]*$/.test(value)
    )
  const referrer = /^Requests from referer (\S+) are blocked\.?$/.exec(message)
  const code = /^([A-Z][A-Z_]*)(?: : |$)/.exec(message)?.[1]
  return {
    status,
    ...(reason || referrer ? { reason: reason ?? REFERRER_BLOCKED } : {}),
    ...(code ? { code } : {}),
    ...(referrer ? { blockedReferrer: referrerOrigin(referrer[1]) } : {}),
  }
}

/**
 * The code in one of the share page's `console.error("sign-in failed", err)`
 * lines, or null for any other console line. Firebase turns Google's referrer
 * refusal into auth/requests-from-referer-<referrer>-are-blocked.
 */
export function consoleSignInCode(text: string): string | null {
  if (!text.includes("sign-in failed")) return null
  const referrer =
    /auth\/requests-from-referer-(https?:\/\/\S+?)-are-blocked/.exec(text)
  if (referrer) return `${REFERRER_BLOCKED} ${referrerOrigin(referrer[1])}`
  const auth = /\bauth\/[a-z0-9-]+/.exec(text)
  if (auth) return auth[0]
  const http = /\b(session handoff|session request) failed: (\d{3})\b/.exec(
    text
  )
  if (http) return `${http[1]} failed: ${http[2]}`
  return "unrecognised sign-in error"
}

/**
 * The referrer the share host's Firebase web API key refused, when that is
 * why the bridge stopped: Google answered the custom-token sign-in with
 * API_KEY_HTTP_REFERRER_BLOCKED, or the page logged Firebase's code for it.
 */
export function firebaseKeyRejection(
  seen: ShareBridgeObservations
): string | null {
  for (const answer of seen.identityToolkit)
    if (answer.reason === REFERRER_BLOCKED)
      return answer.blockedReferrer ?? `https://${seen.shareHost}/`
  for (const code of seen.consoleCodes)
    if (code.startsWith(REFERRER_BLOCKED + " "))
      return code.slice(REFERRER_BLOCKED.length + 1)
  return null
}

function describeAnswer(answer: IdentityToolkitAnswer): string {
  return [`HTTP ${answer.status}`, answer.reason, answer.code]
    .filter(Boolean)
    .join(" ")
}

/** The share bridge row's detail. Never echoes a value the smoke holds. */
export function describeShareBridgeFailure(
  seen: ShareBridgeObservations
): string {
  const listed =
    seen.accountListed === null ? "unknown" : seen.accountListed ? "yes" : "no"
  const errorLine = seen.signInError
    ? JSON.stringify(seen.signInError.replace(/\s+/g, " ").trim().slice(0, 120))
    : "hidden"
  const facts = [
    `${seen.timedOut ? "timed out waiting for" : "stopped at"} ${seen.step}`,
    `bridge data-state ${seen.bridgeState ?? "unreadable"}`,
    `primary account listed: ${listed}`,
    `handoff ${seen.handoff.length ? "HTTP " + seen.handoff.join(", ") : "not sent"}`,
    `signInWithCustomToken ${seen.identityToolkit.length ? seen.identityToolkit.map(describeAnswer).join(", ") : "no answer seen"}`,
    ...(seen.consoleCodes.length
      ? [`page logged ${[...new Set(seen.consoleCodes)].join(", ")}`]
      : []),
    `share POST /auth/session ${seen.shareSession === null ? "not sent" : "HTTP " + seen.shareSession}`,
    `#sign-in-error ${errorLine}`,
  ].join("; ")
  const referrer = firebaseKeyRejection(seen)
  if (!referrer) return `share bridge did not finish: ${facts}`
  const project = seen.firebaseProject
    ? ` (Firebase project ${seen.firebaseProject})`
    : ""
  return (
    `BLOCKED BY FIREBASE KEY: the share host's Firebase web API key${project} ` +
    `refuses referrer ${referrer}, so the bridge's custom-token sign-in fails ` +
    `and the share host never gets a session. Every pr-N, be-N and br-N lane ` +
    `fails here until that key's HTTP-referrer allowlist covers the lane ` +
    `share hosts; this is a key restriction, not a smoke or bridge defect. ` +
    facts
  )
}
