import { strict as assert } from "node:assert"
import { test } from "node:test"
import {
  consoleSignInCode,
  describeShareBridgeFailure,
  firebaseKeyRejection,
  readIdentityToolkitError,
  REFERRER_BLOCKED,
  type ShareBridgeObservations,
} from "./shareBridgeDiagnosis"

// The share bridge stage of the unified preview smoke reports why it stopped
// from these observations. The first fixture is what pr-3301's lane showed on
// 2026-10-15: the handoff answered 200, Google refused the share host's
// Firebase web key for the lane's referrer, and the page never posted.

const shareHost = "pr-3301-share.heyditto.ai"
const secret = "eyJhbGciOiJSUzI1NiJ9.custom-token-value"

// Identity Toolkit's answer to a key whose referrer allowlist lacks the host,
// as returned for https://pr-3301-share.heyditto.ai/ on 2026-10-15.
const referrerBlocked = {
  error: {
    code: 403,
    message: `Requests from referer https://${shareHost}/ are blocked.`,
    errors: [
      {
        message: `Requests from referer https://${shareHost}/ are blocked.`,
        domain: "global",
        reason: "forbidden",
      },
    ],
    status: "PERMISSION_DENIED",
    details: [
      {
        "@type": "type.googleapis.com/google.rpc.ErrorInfo",
        reason: "API_KEY_HTTP_REFERRER_BLOCKED",
        domain: "googleapis.com",
        metadata: {
          consumer: "projects/000000000000",
          service: "identitytoolkit.googleapis.com",
        },
      },
      {
        "@type": "type.googleapis.com/google.rpc.LocalizedMessage",
        locale: "en-US",
        message: `Requests from referer https://${shareHost}/ are blocked.`,
      },
    ],
  },
}

const observed = (
  overrides: Partial<ShareBridgeObservations>
): ShareBridgeObservations => ({
  step: "the share host's POST /auth/session",
  timedOut: false,
  bridgeState: "ready",
  accountListed: true,
  handoff: [200],
  identityToolkit: [],
  consoleCodes: [],
  shareSession: null,
  signInError: "Sign-in failed. Please try again.",
  shareHost,
  firebaseProject: "ditto-app-dev",
  ...overrides,
})

test("reads Google's referrer refusal of the share host's web key", () => {
  assert.deepEqual(readIdentityToolkitError(403, referrerBlocked), {
    status: 403,
    reason: REFERRER_BLOCKED,
    blockedReferrer: `https://${shareHost}/`,
  })
  // The message alone is enough when the details are missing.
  assert.equal(
    readIdentityToolkitError(403, {
      error: {
        message: `Requests from referer https://${shareHost}/ are blocked.`,
      },
    }).reason,
    REFERRER_BLOCKED
  )
})

test("keeps only the Firebase code from any other error", () => {
  const answer = readIdentityToolkitError(400, {
    error: { code: 400, message: `INVALID_CUSTOM_TOKEN : ${secret}` },
  })
  assert.deepEqual(answer, { status: 400, code: "INVALID_CUSTOM_TOKEN" })
  assert.deepEqual(readIdentityToolkitError(502, "<html>bad gateway</html>"), {
    status: 502,
  })
})

test("reads the page's sign-in failure codes from the console", () => {
  // Firebase 10.14.1's error for the refused key on pr-3301-share, as the
  // share page logs it (2026-10-15); the referrer carries no trailing slash.
  assert.equal(
    consoleSignInCode(
      `sign-in failed FirebaseError: Firebase: Error (auth/requests-from-referer-https://${shareHost}-are-blocked.).`
    ),
    `${REFERRER_BLOCKED} https://${shareHost}/`
  )
  assert.equal(
    consoleSignInCode(
      `sign-in failed FirebaseError: Firebase: Error (auth/requests-from-referer-https://${shareHost}/-are-blocked.).`
    ),
    `${REFERRER_BLOCKED} https://${shareHost}/`
  )
  assert.equal(
    consoleSignInCode(
      "sign-in failed FirebaseError: Firebase: Error (auth/invalid-custom-token)."
    ),
    "auth/invalid-custom-token"
  )
  assert.equal(
    consoleSignInCode("sign-in failed Error: session handoff failed: 401"),
    "session handoff failed: 401"
  )
  assert.equal(
    consoleSignInCode(`sign-in failed Error: ${secret}`),
    "unrecognised sign-in error"
  )
  assert.equal(consoleSignInCode("preview session bridge unavailable"), null)
})

test("names a Firebase key that refuses the share host as the cause", () => {
  const seen = observed({
    identityToolkit: [readIdentityToolkitError(403, referrerBlocked)],
  })
  assert.equal(firebaseKeyRejection(seen), `https://${shareHost}/`)
  const detail = describeShareBridgeFailure(seen)
  assert.match(detail, /^BLOCKED BY FIREBASE KEY: /)
  assert.match(detail, /Firebase project ditto-app-dev/)
  assert.match(
    detail,
    /refuses referrer https:\/\/pr-3301-share\.heyditto\.ai\//
  )
  assert.match(detail, /not a smoke or bridge defect/)
  assert.match(detail, /stopped at the share host's POST \/auth\/session/)
  assert.match(detail, /handoff HTTP 200/)
  assert.match(
    detail,
    /signInWithCustomToken HTTP 403 API_KEY_HTTP_REFERRER_BLOCKED/
  )
  assert.match(detail, /share POST \/auth\/session not sent/)
  assert.match(detail, /#sign-in-error "Sign-in failed\. Please try again\."/)
})

test("names the key from the console when the answer body was not read", () => {
  const detail = describeShareBridgeFailure(
    observed({
      consoleCodes: [
        consoleSignInCode(
          `sign-in failed FirebaseError: Firebase: Error (auth/requests-from-referer-https://${shareHost}-are-blocked.).`
        )!,
      ],
    })
  )
  assert.match(detail, /^BLOCKED BY FIREBASE KEY: /)
  assert.match(detail, /signInWithCustomToken no answer seen/)
})

test("says which wait ran out when nothing names a cause", () => {
  const detail = describeShareBridgeFailure(
    observed({
      step: "the bridge to list the primary account",
      timedOut: true,
      bridgeState: "empty",
      accountListed: false,
      handoff: [],
      signInError: null,
    })
  )
  assert.equal(
    detail,
    "share bridge did not finish: timed out waiting for the bridge to list the primary account; " +
      "bridge data-state empty; primary account listed: no; handoff not sent; " +
      "signInWithCustomToken no answer seen; share POST /auth/session not sent; #sign-in-error hidden"
  )
})

test("reports a share session the host refused", () => {
  const detail = describeShareBridgeFailure(
    observed({
      identityToolkit: [{ status: 200 }],
      shareSession: 401,
      consoleCodes: [
        consoleSignInCode("sign-in failed Error: session request failed: 401")!,
      ],
    })
  )
  assert.match(detail, /^share bridge did not finish: stopped at/)
  assert.match(detail, /signInWithCustomToken HTTP 200/)
  assert.match(detail, /page logged session request failed: 401/)
  assert.match(detail, /share POST \/auth\/session HTTP 401/)
  assert.doesNotMatch(detail, /FIREBASE KEY/)
})
