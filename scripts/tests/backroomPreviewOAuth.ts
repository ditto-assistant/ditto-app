/**
 * Shared checks for Sign in with Ditto on Backroom previews (DITTO-703).
 *
 * Each `pr-N` / `br-N` lane backend mints its own public PKCE client
 * `preview-backroom-<kind>-<N>` whose only redirect is
 * `https://<kind>-<N>-backroom.heyditto.ai/auth/callback`, and publishes it at
 * `GET <lane api>/.well-known/ditto-preview-backroom`. Backroom reads that
 * document, sends the person through the lane's consent screen, and calls the
 * lane's admin API with the person's bearer token only — never the production
 * app key.
 *
 * Used by `backroom-preview-smoke.ts` (br-N) and `unified-preview-smoke.ts`
 * (pr-N). Capability gates: a lane whose discovery is a 404, a Backroom build
 * that still renders the old email/password form, and a preview proxy that
 * drops Backroom's own OAuth cookie each raise `BackroomOAuthSkip`, which the
 * smokes report as "skipped" with the reason instead of failing.
 */
import { randomBytes } from "node:crypto"
import type { BrowserContext, Page } from "playwright"
import { passOnboardingIfShown } from "./onboardingFlow"

export const PRODUCTION_API = "https://api.heyditto.ai"
export const DISCOVERY_PATH = "/.well-known/ditto-preview-backroom"
export const PREVIEW_BACKROOM_SCOPES =
  "openid email profile org offline_access operator"

export type BackroomLaneKind = "pr" | "br"

export interface BackroomLane {
  kind: BackroomLaneKind
  number: number
  api: string
  backroom: string
  clientId: string
  callback: string
}

export function backroomLane(
  kind: BackroomLaneKind,
  number: number
): BackroomLane {
  const backroom = `https://${kind}-${number}-backroom.heyditto.ai`
  return {
    kind,
    number,
    api: `https://${kind}-${number}-api.heyditto.ai`,
    backroom,
    clientId: `preview-backroom-${kind}-${number}`,
    callback: `${backroom}/auth/callback`,
  }
}

/**
 * Where the lane's backend sends consent (backend `previewConsentURL`): a
 * `pr-N` lane uses its own `pr-N-app`; a `br-N` lane has no app and uses its
 * `APP_BASE_URL`, which previewctl fixes to the shared staging app.
 */
export const BACKROOM_LANE_STAGING_APP = "https://staging-app.heyditto.ai"

export function expectedConsentOrigin(lane: BackroomLane): string {
  return lane.kind === "pr"
    ? `https://pr-${lane.number}-app.heyditto.ai`
    : BACKROOM_LANE_STAGING_APP
}

/**
 * Consent must be served by exactly this lane's consent frontend — not
 * production, not another lane. An unobserved consent screen is reported, not
 * failed, so the caller's own outcome checks decide.
 */
export function assertConsentOrigin(
  lane: BackroomLane,
  consentOrigin: string
): string {
  if (!consentOrigin) return "no consent screen observed"
  const expected = expectedConsentOrigin(lane)
  if (consentOrigin !== expected)
    throw new Error(
      `Consent was served by ${consentOrigin}, expected ${expected}`
    )
  return "consent on " + consentOrigin
}

/**
 * The account that must be refused: one with no Backroom role, preferring the
 * `member` handle, then the smoke's primary account. Undefined when every
 * roster account is staff — the refusal check is then skipped, never run
 * against an account Backroom is right to admit.
 */
export function refusalAccount<
  T extends { handle: string; backroomRole?: string },
>(accounts: readonly T[], primaryHandle?: string): T | undefined {
  const ordinary = accounts.filter((account) => !account.backroomRole)
  return (
    ordinary.find((account) => account.handle === "member") ??
    ordinary.find((account) => account.handle === primaryHandle) ??
    ordinary[0]
  )
}

/** A prerequisite that has not shipped yet; reported as skipped, not failed. */
export class BackroomOAuthSkip extends Error {
  constructor(message: string) {
    super(message)
    this.name = "BackroomOAuthSkip"
  }
}

async function get(url: string): Promise<Response> {
  return fetch(url, {
    headers: { Accept: "application/json" },
    redirect: "manual",
    signal: AbortSignal.timeout(20_000),
  })
}

/**
 * Production must not publish a preview Backroom client: the backend answers
 * 404 outside previews. A production backend that predates the route serves
 * its HTML catch-all (200) instead — no client either, so that is reported as
 * skipped rather than failed. A JSON client document on production fails.
 */
export async function checkProductionDiscoveryAbsent(): Promise<{
  status: "pass" | "skipped"
  detail: string
}> {
  const url = PRODUCTION_API + DISCOVERY_PATH
  const response = await get(url)
  if (response.status === 404)
    return { status: "pass", detail: `${url} is 404` }
  const type = response.headers.get("content-type") ?? ""
  if (type.includes("json")) {
    const body = (await response.json().catch(() => ({}))) as Record<
      string,
      unknown
    >
    throw new Error(
      `Production ${DISCOVERY_PATH} answered ${response.status} JSON` +
        (body.client_id ? ` naming client ${String(body.client_id)}` : "")
    )
  }
  if (response.status === 200 && type.includes("text/html"))
    return {
      status: "skipped",
      detail: `${url} is production's HTML catch-all (no client published); the explicit 404 ships with the DITTO-703 backend`,
    }
  throw new Error(
    `Production ${DISCOVERY_PATH} answered ${response.status} ${type}, expected 404`
  )
}

/**
 * The lane's discovery document names exactly this lane's issuer, client and
 * callback. A 404 (or the HTML catch-all) means the lane backend predates
 * per-lane clients: skip.
 */
export async function assertLaneDiscovery(lane: BackroomLane): Promise<string> {
  const response = await get(lane.api + DISCOVERY_PATH)
  const type = response.headers.get("content-type") ?? ""
  // An older lane backend has no route: a 404, or its HTML catch-all.
  if (
    response.status === 404 ||
    (response.status === 200 && type.includes("text/html"))
  )
    throw new BackroomOAuthSkip(
      `${lane.api}${DISCOVERY_PATH} answered ${response.status} ${type.split(";")[0] || "(no type)"}: the lane backend predates per-lane Backroom OAuth clients (DITTO-703 backend)`
    )
  if (!response.ok)
    throw new Error(`Lane discovery answered ${response.status}`)
  const body = (await response.json().catch(() => ({}))) as Record<
    string,
    unknown
  >
  const expected = {
    issuer: lane.api,
    client_id: lane.clientId,
    redirect_uri: lane.callback,
  }
  for (const [key, value] of Object.entries(expected)) {
    if (body[key] !== value)
      throw new Error(
        `Lane discovery ${key} is ${JSON.stringify(body[key])}, expected ${value}`
      )
  }
  return `issuer ${lane.api}, client ${lane.clientId}, redirect ${lane.callback}`
}

function authorizeURL(lane: BackroomLane, redirectURI: string): string {
  const url = new URL(lane.api + "/authorize")
  url.searchParams.set("client_id", lane.clientId)
  url.searchParams.set("redirect_uri", redirectURI)
  url.searchParams.set("response_type", "code")
  url.searchParams.set("scope", PREVIEW_BACKROOM_SCOPES)
  url.searchParams.set("state", randomBytes(16).toString("base64url"))
  url.searchParams.set(
    "code_challenge",
    randomBytes(32).toString("base64url").slice(0, 43)
  )
  url.searchParams.set("code_challenge_method", "S256")
  return url.href
}

/**
 * The lane's authorize endpoint refuses every redirect except the exact
 * callback (400), and accepts that one (a redirect onward to consent). The
 * positive control proves the 400s are about the redirect, not the request.
 */
export async function assertWrongRedirectsRefused(
  lane: BackroomLane
): Promise<string> {
  const other = lane.kind === "pr" ? "br" : "pr"
  const wrong = [
    `${lane.callback}/`,
    `${lane.callback}?next=%2F`,
    `${lane.backroom}/auth/callback2`,
    lane.callback.replace("https://", "http://"),
    `https://${lane.kind}-${lane.number + 1}-backroom.heyditto.ai/auth/callback`,
    `https://${other}-${lane.number}-backroom.heyditto.ai/auth/callback`,
    "https://backroom.heyditto.ai/auth/callback",
    "https://evil.example/auth/callback",
  ]
  const accepted: string[] = []
  for (const redirect of wrong) {
    const response = await get(authorizeURL(lane, redirect))
    if (response.status !== 400)
      accepted.push(`${redirect} → ${response.status}`)
  }
  if (accepted.length)
    throw new Error("Authorize did not refuse: " + accepted.join("; "))
  const control = await get(authorizeURL(lane, lane.callback))
  if (control.status < 300 || control.status >= 400)
    throw new Error(
      `Authorize with the exact callback answered ${control.status}, expected a redirect to consent`
    )
  return `${wrong.length} wrong redirects → 400; exact callback → ${control.status}`
}

/** Browser requests to the lane API, and any that carried an app key. */
export interface LaneTraffic {
  requests: number
  withAppKey: string[]
  /** Status of the consent screen's POST /api/v2/oauth/authorize, if seen. */
  authorizeStatus: number | null
  /** API origins the consent screen posted its authorize call to. */
  authorizeOrigins: Set<string>
  /** Requests from Backroom pages to any *.heyditto.ai API. */
  backroomAPICalls: string[]
}

export function watchLaneTraffic(
  context: BrowserContext,
  lane: BackroomLane
): LaneTraffic {
  const traffic: LaneTraffic = {
    requests: 0,
    withAppKey: [],
    authorizeStatus: null,
    authorizeOrigins: new Set(),
    backroomAPICalls: [],
  }
  context.on("request", (request) => {
    const url = new URL(request.url())
    if (url.origin === lane.api) {
      traffic.requests++
      if (request.headers()["x-ditto-app-key"])
        traffic.withAppKey.push(url.pathname)
    }
    let frameOrigin = ""
    try {
      frameOrigin = new URL(request.frame().url()).origin
    } catch {
      frameOrigin = ""
    }
    if (
      frameOrigin === lane.backroom &&
      url.hostname.endsWith("heyditto.ai") &&
      url.pathname.startsWith("/api/")
    )
      traffic.backroomAPICalls.push(url.origin + url.pathname)
  })
  context.on("response", (response) => {
    const request = response.request()
    const url = new URL(response.url())
    if (
      request.method() === "POST" &&
      url.pathname === "/api/v2/oauth/authorize"
    ) {
      traffic.authorizeOrigins.add(url.origin)
      if (url.origin === lane.api) traffic.authorizeStatus = response.status()
    }
  })
  return traffic
}

export type BackroomOAuthOutcome =
  | {
      kind: "signed-in"
      path: string
      consentOrigin: string
    }
  | {
      kind: "refused"
      at: "consent" | "backroom"
      detail: string
      consentOrigin: string
    }

async function alertText(page: Page): Promise<string> {
  const alerts = await page
    .locator('[role="alert"]')
    .allTextContents()
    .catch(() => [] as string[])
  return alerts
    .map((text) => text.trim())
    .filter(Boolean)
    .join(" | ")
}

/**
 * Drive Backroom's "Continue with Ditto" as `email`: Backroom → lane authorize
 * → Ditto sign-in (and first-run onboarding) → consent → Backroom callback.
 * Returns where the account ended up; never throws for a refusal.
 */
export async function continueWithDitto(
  page: Page,
  lane: BackroomLane,
  account: { email: string; password: string },
  next = "/feature-flags"
): Promise<BackroomOAuthOutcome> {
  page.setDefaultTimeout(45_000)
  const login = await page.goto(
    `${lane.backroom}/login?next=${encodeURIComponent(next)}`
  )
  if (!login?.ok()) throw new Error("Backroom login document unavailable")
  await page
    .getByRole("heading", { name: "Sign in to Backroom", exact: true })
    .waitFor()
  // Builds before DITTO-703 sign previews in with an email/password form
  // (and br-N had no Continue button at all); they cannot run this flow.
  if (
    (await page.locator('input[type="password"]').count()) > 0 ||
    (await page
      .getByRole("heading", { name: "Preview test account" })
      .count()) > 0
  )
    throw new BackroomOAuthSkip(
      "the linked Backroom build still uses the preview test-account form (predates DITTO-703 Backroom)"
    )
  const start = page.getByRole("button", { name: /Continue with Ditto$/ })
  await start.waitFor()
  // React hydrates after the server-rendered button paints; a click that lands
  // earlier does nothing.
  await page.waitForFunction(
    () =>
      [...document.querySelectorAll("button")].some(
        (button) =>
          button.textContent?.includes("Continue with Ditto") &&
          Object.keys(button).some((key) => key.startsWith("__reactProps"))
      ),
    undefined,
    { timeout: 30_000 }
  )
  await start.click()

  const deadline = Date.now() + 150_000
  let leftBackroom = false
  let cookieChecked = false
  let signedIn = false
  let consentOrigin = ""
  let consentSeenAt = 0
  let consentClickedAt = 0
  while (Date.now() < deadline) {
    const url = new URL(page.url())
    if (url.origin === lane.backroom) {
      if (!leftBackroom) {
        const alert = await alertText(page)
        if (alert) throw new Error("Backroom could not start sign-in: " + alert)
      } else if (url.pathname === "/login") {
        await page
          .locator('[role="alert"]')
          .first()
          .waitFor({ timeout: 15_000 })
          .catch(() => {})
        return {
          kind: "refused",
          at: "backroom",
          detail: (await alertText(page)) || "returned to Backroom sign-in",
          consentOrigin,
        }
      } else if (url.pathname !== "/auth/callback") {
        return { kind: "signed-in", path: url.pathname, consentOrigin }
      }
    } else {
      if (!leftBackroom) {
        leftBackroom = true
      }
      if (!cookieChecked) {
        cookieChecked = true
        // Backroom's attempt cookie must have reached the browser through the
        // preview proxy, or the callback can never complete.
        const cookies = await page.context().cookies(lane.backroom)
        if (!cookies.some((cookie) => cookie.name === "__Host-backroom_oauth"))
          throw new BackroomOAuthSkip(
            "the preview proxy dropped Backroom's __Host-backroom_oauth cookie (Caddy cookie allowlist, backend PR B, not installed on preview-1)"
          )
      }
      if (/^\/(login|signup)/.test(url.pathname) && !signedIn) {
        const email = page.locator('input[type="email"]')
        await email.waitFor({ state: "visible" })
        await email.fill(account.email)
        await page.locator('input[type="password"]').fill(account.password)
        await page.getByRole("button", { name: /^sign in$/i }).click()
        await passOnboardingIfShown(page, { graceMs: 5_000 })
        signedIn = true
        continue
      }
      if (url.pathname === "/oauth/consent") {
        consentOrigin = url.origin
        consentSeenAt ||= Date.now()
        if (!consentClickedAt) {
          const allow = page.getByRole("button", {
            name: "Continue",
            exact: true,
          })
          if (
            (await allow.isVisible().catch(() => false)) &&
            (await allow.isEnabled().catch(() => false))
          ) {
            await allow.click()
            consentClickedAt = Date.now()
          }
        }
        // A refused account stays on consent: either no Continue at all, or
        // an authorize call the backend rejected.
        const settled = consentClickedAt || consentSeenAt
        if (Date.now() - settled > 30_000)
          return {
            kind: "refused",
            at: "consent",
            detail:
              (await alertText(page)) ||
              (consentClickedAt
                ? "consent stayed on the app after Continue"
                : "consent offered no Continue"),
            consentOrigin,
          }
      }
    }
    await page.waitForTimeout(500)
  }
  throw new Error("Sign in with Ditto did not finish; last page " + page.url())
}

/** Without a Backroom session, a protected page sends the browser to /login. */
export async function assertNoBackroomSession(
  page: Page,
  lane: BackroomLane
): Promise<void> {
  await page.goto(`${lane.backroom}/feature-flags`)
  await page.waitForURL(
    (url) => url.origin === lane.backroom && url.pathname === "/login"
  )
}

/** staff-admin: Feature access with production controls (write). */
export async function assertWriteAccess(page: Page): Promise<void> {
  await page
    .getByRole("heading", { name: "Feature access", exact: true })
    .waitFor()
  await page.getByText("Editor", { exact: true }).first().waitFor()
  if (
    (await page
      .getByText("You have read-only access", { exact: false })
      .count()) > 0
  )
    throw new Error("staff-admin was shown the read-only notice")
}

/** staff-viewer: Feature access, read-only. */
export async function assertReadOnlyAccess(page: Page): Promise<void> {
  await page
    .getByRole("heading", { name: "Feature access", exact: true })
    .waitFor()
  await page
    .getByText("You have read-only access", { exact: false })
    .first()
    .waitFor()
}
