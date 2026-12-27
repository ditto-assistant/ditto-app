import {
  appendFileSync,
  existsSync,
  mkdirSync,
  readFileSync,
  writeFileSync,
} from "node:fs"
import {
  chromium,
  type ConsoleMessage,
  type Page,
  type Response,
} from "playwright"
import {
  assertConsentOrigin,
  assertLaneDiscovery,
  assertNoBackroomSession,
  assertReadOnlyAccess,
  assertWriteAccess,
  assertWrongRedirectsRefused,
  backroomLane,
  type BackroomOAuthOutcome,
  BackroomOAuthSkip,
  checkProductionDiscoveryAbsent,
  continueWithDitto,
  type LaneTraffic,
  refusalAccount,
  watchLaneTraffic,
} from "./backroomPreviewOAuth"
import { partnerStorefrontSmoke } from "./partnerStorefrontSmoke"
import { passOnboardingIfShown } from "./onboardingFlow"
import {
  consoleSignInCode,
  describeShareBridgeFailure,
  LabelledFailure,
  readIdentityToolkitError,
  type ShareBridgeObservations,
} from "./shareBridgeDiagnosis"
import {
  laneCookieGeneration,
  LEGACY_GUARDED_SHARE,
  sessionCookieScope,
} from "./sessionCookieScope"
import {
  defaultOrgSlug,
  parseRoster,
  previewQAPassword,
  previewTestEmail,
  previewTestUID,
  prScope,
  resolveRoster,
  routineAccounts,
} from "../preview-test-accounts"

const pr = Number(process.env.PR_NUMBER)
const scope = prScope(pr)
const qaPassword = previewQAPassword(scope)
const manifestFile = process.env.PREVIEW_SERVICES_FILE
if (!qaPassword || !manifestFile)
  throw new Error("Missing preview QA password or services manifest")
const services = JSON.parse(readFileSync(manifestFile, "utf8")) as Record<
  string,
  { url: string; sha: string }
>
// Prefer the roster the mint step actually used (PREVIEW_ROSTER_OUT → this
// file): the preview backend may serve a Backroom-managed roster that differs
// from the repository default, and asserting against the wrong one produces
// false failures. Fall back to the repository default plus any PR-body override.
const rosterFile = process.env.PREVIEW_ROSTER_FILE
const roster =
  rosterFile && existsSync(rosterFile)
    ? parseRoster(JSON.parse(readFileSync(rosterFile, "utf8")))
    : resolveRoster(
        JSON.parse(
          readFileSync(
            new URL("../preview-test-accounts.json", import.meta.url),
            "utf8"
          )
        ),
        process.env.PR_BODY
      )
const accounts = routineAccounts(roster.accounts)
const accountSpec =
  accounts.find((account) => account.handle === "hero") ?? accounts[0]
const account = accountSpec?.handle
// When the signed-in account was seeded into an organization, the consoles
// must list it in the workspace switcher with the seeded role.
const org = accountSpec?.orgRole
  ? {
      slug: accountSpec.orgSlug ?? defaultOrgSlug(scope),
      role: accountSpec.orgRole,
    }
  : null
if (!account) {
  const note = roster.accounts.length
    ? "Unified preview QA skipped: every roster account is fresh, and signing in would accept its Terms. Add an account without fixtureState fresh to run it."
    : "Unified preview QA skipped: preview account roster explicitly disabled."
  console.log(note)
  if (process.env.GITHUB_STEP_SUMMARY)
    appendFileSync(process.env.GITHUB_STEP_SUMMARY, note + "\n")
  process.exit(0)
}
const email = previewTestEmail(scope, account)
const uid = previewTestUID(scope, account)
const api = `https://pr-${pr}-api.heyditto.ai`
const origin = (name: string) => `https://pr-${pr}-${name}.heyditto.ai`
// The hosts a lane's session cookies may sit on (DITTO-325).
const apiHost = new URL(api).hostname
const shareHost = new URL(origin("share")).hostname
const laneHosts = new Set([apiHost, shareHost])
const firebasePreviewURL = process.env.FIREBASE_PREVIEW_URL
// Passed only after verifyUnifiedLink validates exact companion metadata and
// all canonical primary services. Never accept an arbitrary share backlink.
const linkedAppURL = process.env.PREVIEW_LINKED_APP_URL || origin("app")
if (
  linkedAppURL !== origin("app") &&
  !/^https:\/\/ditto-app-dev--[a-z0-9-]+\.web\.app\/?$/.test(linkedAppURL)
)
  throw new Error("Invalid validated app backlink origin")
const shareAppOrigin = new URL(linkedAppURL).origin
const output = "test-results/unified-preview"
mkdirSync(output, { recursive: true })
const checks: Array<{ service: string; status: string; detail?: string }> = []
const browser = await chromium.launch({ headless: true })
const context = await browser.newContext({
  viewport: { width: 1280, height: 900 },
  locale: "en-US",
  serviceWorkers: "block",
})
const page = await context.newPage()
page.setDefaultTimeout(45_000)
let stage = "app"
let wrongBackend = ""
const sessionHTTP: string[] = []
context.on("response", (response) => {
  if (response.url() === api + "/api/v5/auth/session") {
    sessionHTTP.push(`${response.request().method()}:${response.status()}`)
    if (sessionHTTP.length > 100) sessionHTTP.shift()
  }
})
await context.route("**/*", async (route) => {
  const url = new URL(route.request().url())
  if (
    url.hostname.endsWith("heyditto.ai") &&
    url.pathname.startsWith("/api/") &&
    url.origin !== api
  ) {
    // Log only the target hostname and known endpoint families, never
    // query strings, identifiers, request bodies or headers.
    const family =
      url.pathname.match(
        /^\/api\/(?:v[0-9]+\/)?(?:auth|users|companies|profile|public|agents|telemetry|billing|notifications|oauth|apps|events|analytics|files|share|memory|sessions|chat|info|config)\b/
      )?.[0] ?? "/api/other"
    wrongBackend ||=
      url.hostname +
      family +
      " during " +
      stage +
      " (" +
      route.request().resourceType() +
      ")"
    return route.abort()
  }
  return route.continue()
})
/**
 * Sign in with Ditto on the linked Backroom through this lane's own OAuth
 * client (DITTO-703). Runs in fresh browser contexts, records its own rows,
 * and never throws: a missing prerequisite is "skipped", anything else "fail".
 */
async function backroomOAuthChecks(): Promise<void> {
  const lane = backroomLane("pr", pr)
  const password = qaPassword
  const redact = (text: string) => text.split(password).join("[password]")
  const staffAdmin = accounts.find((spec) => spec.backroomRole === "admin")
  const staffViewer = accounts.find((spec) => spec.backroomRole === "viewer")
  // An account with no Backroom role: `member`, else the primary account,
  // else any other ordinary account. None → the refusal check is skipped.
  const refused = refusalAccount(accounts, account)
  const traffic: LaneTraffic[] = []
  let current = "backroom oauth: production discovery"
  let lastPage: Page | undefined
  const flow = async (
    handle: string
  ): Promise<{ page: Page; outcome: BackroomOAuthOutcome }> => {
    const oauthContext = await browser.newContext({
      viewport: { width: 1280, height: 900 },
      locale: "en-US",
      serviceWorkers: "block",
    })
    traffic.push(watchLaneTraffic(oauthContext, lane))
    const oauthPage = await oauthContext.newPage()
    lastPage = oauthPage
    const outcome = await continueWithDitto(oauthPage, lane, {
      email: previewTestEmail(scope, handle),
      password,
    })
    await oauthPage.screenshot({ path: `${output}/backroom-${handle}.png` })
    assertConsentOrigin(lane, outcome.consentOrigin)
    return { page: oauthPage, outcome }
  }
  try {
    checks.push({
      service: current,
      ...(await checkProductionDiscoveryAbsent()),
    })
    current = "backroom oauth: lane discovery"
    checks.push({
      service: current,
      status: "pass",
      detail: await assertLaneDiscovery(lane),
    })
    current = "backroom oauth: authorize redirect allowlist"
    checks.push({
      service: current,
      status: "pass",
      detail: await assertWrongRedirectsRefused(lane),
    })
    if (staffAdmin) {
      current = "backroom oauth: staff-admin"
      const { page: adminPage, outcome } = await flow(staffAdmin.handle)
      if (outcome.kind !== "signed-in" || outcome.path !== "/feature-flags")
        throw new Error("staff-admin did not reach /feature-flags")
      await assertWriteAccess(adminPage)
      checks.push({
        service: current,
        status: "pass",
        detail: `Continue with Ditto → ${assertConsentOrigin(lane, outcome.consentOrigin)} → Feature access with write controls`,
      })
      await adminPage.context().close()
    } else {
      checks.push({
        service: "backroom oauth: staff-admin",
        status: "skipped",
        detail: "roster has no backroomRole admin",
      })
    }
    if (staffViewer) {
      current = "backroom oauth: staff-viewer"
      const { page: viewerPage, outcome } = await flow(staffViewer.handle)
      if (outcome.kind !== "signed-in" || outcome.path !== "/feature-flags")
        throw new Error("staff-viewer did not reach /feature-flags")
      await assertReadOnlyAccess(viewerPage)
      checks.push({
        service: current,
        status: "pass",
        detail: "Feature access, read-only",
      })
      await viewerPage.context().close()
    } else {
      checks.push({
        service: "backroom oauth: staff-viewer",
        status: "skipped",
        detail: "roster has no backroomRole viewer",
      })
    }
    if (refused) {
      current = `backroom oauth: ${refused.handle} refused`
      const { page: refusedPage, outcome } = await flow(refused.handle)
      if (outcome.kind !== "refused")
        throw new Error(`${refused.handle} was admitted to Backroom`)
      await assertNoBackroomSession(refusedPage, lane)
      checks.push({
        service: current,
        status: "pass",
        detail: `refused at ${outcome.at}; /feature-flags still requires sign-in`,
      })
      await refusedPage.context().close()
    } else {
      checks.push({
        service: "backroom oauth: refusal",
        status: "skipped",
        detail: "roster has no account without a backroomRole",
      })
    }
    current = "backroom oauth: no app key on lane requests"
    const withAppKey = traffic.flatMap((row) => row.withAppKey)
    const backroomAPICalls = traffic.flatMap((row) => row.backroomAPICalls)
    if (withAppKey.length) throw new Error("X-Ditto-App-Key sent to the lane")
    if (backroomAPICalls.length)
      throw new Error("Backroom pages called an API from the browser")
    checks.push({
      service: current,
      status: "pass",
      detail: `${traffic.reduce((sum, row) => sum + row.requests, 0)} browser requests to ${lane.api}, none with X-Ditto-App-Key (Backroom's server-side calls are not observable from the browser)`,
    })
  } catch (error) {
    if (error instanceof BackroomOAuthSkip) {
      checks.push({
        service: current,
        status: "skipped",
        detail: error.message,
      })
      // The skipped flow's context (and its traffic listeners) ends here.
      await lastPage
        ?.context()
        .close()
        .catch(() => {})
      return
    }
    checks.push({
      service: current,
      status: "fail",
      detail: redact(
        (error instanceof Error ? error.message : String(error)).split(
          "\n"
        )[0] +
          "; page " +
          (lastPage?.url() ?? "n/a")
      ),
    })
    await lastPage
      ?.screenshot({
        path: `${output}/backroom-oauth-failure.png`,
        mask: [lastPage.locator('input[type="password"]')],
      })
      .catch(() => {})
    await lastPage
      ?.context()
      .close()
      .catch(() => {})
    process.exitCode = 1
  }
}

/**
 * A lane's session cookies must stay on the lane's own hosts (DITTO-325). A
 * Domain=heyditto.ai lane cookie rides along on every heyditto.ai request,
 * production included, and those piled up across previews until Cloudflare
 * answered 431. Files a second account into the roster and switches back, so
 * the create, enroll and switch writers have all set cookies before the jar
 * is read. Records its own rows and never throws; details carry cookie names,
 * hosts and HTTP statuses only, never values. A lane whose backend predates
 * host-only lane cookies gets a warning row rather than a failure (see
 * sessionCookieScope).
 */
async function cookieScopeChecks(): Promise<void> {
  const password = qaPassword
  const second =
    accounts.find((spec) => spec.handle === "friend") ??
    accounts.find((spec) => spec.handle !== account)
  const webKey = process.env.FIREBASE_WEB_API_KEY
  let secondToken = ""
  let current = "cookie scope: second account and switch"
  const redact = (text: string) =>
    [password, secondToken]
      .filter(Boolean)
      .reduce((out, value) => out.split(value).join("[redacted]"), text)
  try {
    if (second && webKey) {
      const response = await fetch(
        "https://identitytoolkit.googleapis.com/v1/accounts:signInWithPassword?key=" +
          encodeURIComponent(webKey),
        {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            // The web key only accepts heyditto.ai referrers.
            Referer: origin("app") + "/",
          },
          body: JSON.stringify({
            email: previewTestEmail(scope, second.handle),
            password,
            returnSecureToken: true,
          }),
        }
      )
      const body = (await response.json().catch(() => ({}))) as {
        idToken?: string
      }
      if (!response.ok || !body.idToken)
        throw new Error(`${second.handle} sign-in HTTP ${response.status}`)
      secondToken = body.idToken
    }
    // From the app page, so the real browser stores whatever the lane sets.
    const writes = await page.evaluate(
      async ({ api, token, activeUID }) => {
        const post = async (path: string, init: RequestInit) =>
          (
            await fetch(api + path, {
              ...init,
              method: "POST",
              credentials: "include",
            })
          ).status
        const bearer = { Authorization: `Bearer ${token}` }
        const created = token
          ? await post("/api/v5/auth/session", { headers: bearer })
          : 0
        const enrolled = token
          ? await post("/api/v5/auth/session/enroll", { headers: bearer })
          : 0
        const switched = await post("/api/v5/auth/session/switch", {
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ userID: activeUID }),
        })
        const response = await fetch(api + "/api/v5/auth/session", {
          credentials: "include",
        })
        const body = (await response.json().catch(() => ({}))) as {
          userID?: string
          accounts?: Array<{ userID?: string }>
        }
        return {
          created,
          enrolled,
          switched,
          userID: body.userID ?? "",
          accounts: (body.accounts ?? []).map((entry) => entry.userID ?? ""),
        }
      },
      { api, token: secondToken, activeUID: uid }
    )
    const statuses = `create ${writes.created}, enroll ${writes.enrolled}, switch ${writes.switched}`
    if (
      writes.switched !== 204 ||
      (secondToken && (writes.created !== 204 || writes.enrolled !== 204))
    )
      throw new Error(`session writes answered ${statuses}`)
    if (writes.userID !== uid)
      throw new Error("switch did not return the session to the first account")
    if (
      second &&
      secondToken &&
      !writes.accounts.includes(previewTestUID(scope, second.handle))
    )
      throw new Error(`${second.handle} missing from the session roster`)
    checks.push({
      service: current,
      status: secondToken ? "pass" : "skipped",
      detail: secondToken
        ? `${second?.handle} added (${statuses}); roster holds ${writes.accounts.length}`
        : `${second ? "FIREBASE_WEB_API_KEY unset" : "roster has one account that isn't fresh"}; first account only (switch ${writes.switched})`,
    })

    current = "cookie scope"
    const verdict = sessionCookieScope(
      await context.cookies(),
      apiHost,
      laneHosts
    )
    checks.push({ service: current, ...verdict })
    if (verdict.status === "fail") process.exitCode = 1
  } catch (error) {
    checks.push({
      service: current,
      status: "fail",
      detail: redact(
        (error instanceof Error ? error.message : String(error)).split("\n")[0]
      ),
    })
    process.exitCode = 1
  }
}

/**
 * Continues as the primary account through the share sign-in page's "Continue
 * as" bridge (DITTO-325), then reloads the sign-in page. When it does not
 * finish, throws a LabelledFailure naming the wait it was on and what the
 * page and network showed: the bridge's data-state, the handoff, the
 * custom-token sign-in and share POST statuses, Firebase's error code and the
 * page's #sign-in-error text. A Firebase web key that refuses the share host
 * is called out by name. Never reads a token, cookie or key.
 */
async function shareSessionBridge(
  sharePage: Page,
  shareSignIn: string
): Promise<void> {
  const shareOrigin = origin("share")
  const seen: ShareBridgeObservations = {
    step: "the bridge to list the primary account",
    timedOut: false,
    bridgeState: null,
    accountListed: null,
    handoff: [],
    identityToolkit: [],
    consoleCodes: [],
    shareSession: null,
    signInError: null,
    shareHost,
    firebaseProject: null,
  }
  const reads: Array<Promise<void>> = []
  const onResponse = (response: Response) => {
    const url = new URL(response.url())
    const method = response.request().method()
    if (
      url.origin === api &&
      url.pathname === "/api/v5/auth/session/handoff" &&
      method === "POST"
    )
      seen.handoff.push(response.status())
    else if (
      url.origin === shareOrigin &&
      url.pathname === "/auth/session" &&
      method === "POST"
    )
      seen.shareSession = response.status()
    else if (
      url.hostname === "identitytoolkit.googleapis.com" &&
      url.pathname.endsWith(":signInWithCustomToken") &&
      method === "POST"
    ) {
      // A successful answer carries ID and refresh tokens: read error bodies only.
      if (response.ok())
        seen.identityToolkit.push({ status: response.status() })
      else
        reads.push(
          response
            .json()
            .catch(() => null)
            .then((body) => {
              seen.identityToolkit.push(
                readIdentityToolkitError(response.status(), body)
              )
            })
        )
    }
  }
  const onConsole = (message: ConsoleMessage) => {
    const code = consoleSignInCode(message.text())
    if (code) seen.consoleCodes.push(code)
  }
  sharePage.on("response", onResponse)
  sharePage.on("console", onConsole)
  const bridge = sharePage.locator("#preview-session-bridge")
  const errorLine = sharePage.locator("#sign-in-error")
  const continueAs = bridge
    .locator("#preview-session-accounts")
    .getByText(email, { exact: true })
  try {
    await continueAs.waitFor()
    seen.step = "the share host's POST /auth/session"
    // The page shows #sign-in-error instead of posting when the Firebase
    // sign-in or the handoff fails, so stop at whichever comes first.
    const posted = sharePage
      .waitForResponse(
        (response) =>
          response.url() === shareOrigin + "/auth/session" &&
          response.request().method() === "POST"
      )
      .then((response) => response.status())
    const refused = errorLine
      .waitFor({ state: "visible" })
      .then(() => "sign-in error" as const)
    // The loser keeps waiting; mark both handled so a later rejection, or one
    // left behind when the click throws, cannot crash the report.
    for (const pending of [posted, refused]) pending.catch(() => {})
    await continueAs.click()
    const answer = await Promise.race([posted, refused])
    if (answer !== 204) throw new Error("bridge did not get a share session")
    seen.step = "the redirect after the share session"
    // The page returns to the redirect path once the share host has a session.
    await sharePage.waitForURL(shareOrigin + "/")
    seen.step = "the share sign-in page reload"
    if (!(await sharePage.goto(shareSignIn))?.ok())
      throw new Error("share sign-in document unavailable after the bridge")
  } catch (error) {
    seen.timedOut = error instanceof Error && error.name === "TimeoutError"
    const brief = { timeout: 2_000 }
    seen.bridgeState = await bridge
      .getAttribute("data-state", brief)
      .catch(() => null)
    seen.accountListed = await continueAs
      .count()
      .then((count) => count > 0)
      .catch(() => null)
    seen.signInError = (await errorLine.isVisible().catch(() => false))
      ? await errorLine.textContent(brief).catch(() => null)
      : null
    seen.firebaseProject = await sharePage
      .locator("#firebase-web-config")
      .textContent(brief)
      .then((text) => {
        const projectId = (JSON.parse(text ?? "{}") as { projectId?: unknown })
          .projectId
        return typeof projectId === "string" ? projectId : null
      })
      .catch(() => null)
    await Promise.race([
      Promise.allSettled(reads),
      new Promise((resolve) => setTimeout(resolve, 5_000)),
    ])
    const password = qaPassword
    throw new LabelledFailure(
      describeShareBridgeFailure(seen).split(password).join("[redacted]")
    )
  } finally {
    sharePage.off("response", onResponse)
    sharePage.off("console", onConsole)
  }
}

try {
  stage = "firebase preview redirect"
  if (!firebasePreviewURL)
    throw new Error("Raw Firebase preview URL was not passed to QA")
  const rawPage = await context.newPage()
  const rawLogin = new URL(
    "/login?redirect=%2Fsettings%2Fapps",
    firebasePreviewURL
  )
  await rawPage.goto(rawLogin.href)
  await rawPage.waitForURL(origin("app") + "/login?redirect=%2Fsettings%2Fapps")
  await rawPage.getByRole("heading", { name: "Sign in to Ditto" }).waitFor()
  await rawPage.close()
  checks.push({
    service: "firebase preview redirect",
    status: "pass",
    detail:
      "Raw Firebase PR link reaches the matching first-party sign-in origin",
  })
  stage = "app"
  await page.goto(origin("app") + "/login?redirect=%2Fsettings%2Fapps")
  await page.locator('input[type="email"]').fill(email)
  await page.locator('input[type="password"]').fill(qaPassword)
  await page.getByRole("button", { name: /^sign in$/i }).click()
  // An account without consent accepts the terms on /onboarding and, as it came
  // on a deep link, returns straight to Settings → Apps.
  await passOnboardingIfShown(page)
  await page.locator(".settings-apps-content").waitFor()
  // Wait for the normal app sign-in mirror; no bearer/session injection.
  const mirrored = await page.evaluate(
    async ({ api, uid }) => {
      for (let attempt = 0; attempt < 20; attempt++) {
        const response = await fetch(api + "/api/v5/auth/session", {
          credentials: "include",
        })
        const body = await response.json().catch(() => ({}))
        if (response.ok && body.userID === uid) return true
        await new Promise((resolve) => setTimeout(resolve, 500))
      }
      return false
    },
    { api, uid }
  )
  if (!mirrored) {
    stage = "app session mirror"
    throw new Error("App session mirror failed")
  }
  checks.push({
    service: "app",
    status: "pass",
    detail: "Email/password login and first-party shared session",
  })
  await page.screenshot({ path: `${output}/app.png` })
  if (
    account === "builder" &&
    accountSpec?.features?.includes("partner_program")
  ) {
    stage = "partner storefront"
    const buyer = accounts.find(
      (a) =>
        a.handle === "buyer" && a.orgRole === "owner" && a.planTier === "hero"
    )
    await partnerStorefrontSmoke(
      page,
      pr,
      output,
      buyer
        ? {
            email: previewTestEmail(scope, buyer.handle),
            uid: previewTestUID(scope, buyer.handle),
            password: qaPassword,
          }
        : undefined
    )
    checks.push({
      service: stage,
      status: "pass",
      detail: buyer
        ? "Partner MCP, buyer sign-in, simulated Pro install, buyer-owned Space and agents, withdrawal"
        : "Draft, agent, template, publication, anonymous and signed-in pages, withdrawal",
    })
  }
  for (const service of ["platform", "admin"]) {
    stage = service
    if (!services[service])
      throw new Error(`Required ${service} artifact absent`)
    const consolePage = await context.newPage()
    for (const phase of ["navigation", "reload"]) {
      const session = consolePage.waitForResponse(
        (response) =>
          response.url() === api + "/api/v5/auth/session" &&
          response.request().method() === "GET"
      )
      if (phase === "navigation") await consolePage.goto(origin(service))
      else await consolePage.reload()
      const response = await session
      const body = await response.json()
      const headers = await response.request().allHeaders()
      if (!response.ok() || body.userID !== uid || headers.authorization)
        throw new Error("Console did not reuse the matching cookie session")
      await consolePage.getByTestId("context-switcher").waitFor()
    }
    await consolePage.screenshot({ path: `${output}/${service}.png` })
    let orgDetail = ""
    if (org) {
      // The API is the authority on membership: the cookie session must list
      // the seeded company with the seeded role. The switcher then has to show
      // that company (by display name, falling back to @slug) with its role chip.
      const companies = await context.request.get(api + "/api/v5/companies")
      const listed = (
        (await companies.json().catch(() => ({}))) as {
          companies?: Array<{ slug?: string; name?: string; role?: string }>
        }
      ).companies?.find((company) => company.slug === org.slug)
      if (!companies.ok() || !listed)
        throw new Error("Seeded organization missing from /api/v5/companies")
      if (listed.role !== org.role)
        throw new Error(
          `Seeded organization role is ${listed.role}, expected ${org.role}`
        )
      await consolePage.getByTestId("context-switcher").click()
      const option = consolePage
        .getByTestId("workspace-option")
        .filter({ hasText: listed.name || "@" + org.slug })
        .filter({ hasText: org.role })
      await option.first().waitFor()
      await consolePage.screenshot({ path: `${output}/${service}-org.png` })
      await consolePage.keyboard.press("Escape")
      orgDetail = `; org ${listed.name || "@" + org.slug} (@${org.slug}) as ${listed.role} per /api/v5/companies and the switcher`
    }
    checks.push({
      service,
      status: "pass",
      detail:
        "Shared identity on navigation and reload, no Firebase bearer injection" +
        orgDetail,
    })
    await consolePage.close()
  }
  for (const service of ["landing", "backroom"]) {
    stage = service
    if (!services[service]) {
      checks.push({
        service,
        status: "unlinked",
        detail: "No explicit source marker",
      })
      continue
    }
    const servicePage = await context.newPage()
    servicePage.setDefaultTimeout(45_000)
    if (service === "landing") {
      const session = servicePage.waitForResponse(
        (response) =>
          response.url() === api + "/api/v5/auth/session" &&
          response.request().method() === "GET"
      )
      const document = await servicePage.goto(origin(service))
      if (!document?.ok()) throw new Error("Landing document unavailable")
      const response = await session
      const body = await response.json()
      const headers = await response.request().allHeaders()
      if (!response.ok() || body.userID !== uid || headers.authorization)
        throw new Error("Landing did not reuse the matching cookie session")
      const appLink = servicePage
        .getByRole("link", { name: "Open Ditto", exact: true })
        .first()
      await appLink.waitFor()
      const href = await appLink.getAttribute("href")
      if (
        !href ||
        new URL(href).origin !== origin("app") ||
        new URL(href).pathname !== "/"
      )
        throw new Error("Landing signed-in app link is incorrect")
    } else {
      // This synthetic account is signed in but has no staff membership.
      const access = await context.request.get(
        api + "/api/v5/admin/backroom-access"
      )
      if (access.status() !== 403)
        throw new Error("Synthetic account staff access was not denied")
      const document = await servicePage.goto(
        origin(service) + "/feature-flags"
      )
      if (!document?.ok()) throw new Error("Backroom document unavailable")
      // An app session is not a Backroom session: Backroom asks the person to
      // Sign in with Ditto through the lane's own OAuth client (checked below).
      stage = "backroom sign-in page"
      await servicePage.waitForURL(
        (url) => url.origin === origin(service) && url.pathname === "/login"
      )
      await servicePage
        .getByRole("heading", { name: "Sign in to Backroom", exact: true })
        .waitFor()
      stage = "backroom continue button"
      await servicePage
        .getByRole("button", { name: /Continue with Ditto$/ })
        .waitFor()
    }
    await servicePage.screenshot({ path: `${output}/${service}.png` })
    checks.push({
      service,
      status: "pass",
      detail:
        service === "landing"
          ? "Shared cookie identity and signed-in canonical app link"
          : "Signed-in synthetic account denied staff access by the lane; Backroom asks for Sign in with Ditto",
    })
    await servicePage.close()
  }
  stage = "cookie scope"
  await cookieScopeChecks()
  stage = "share"
  const shareSignIn = origin("share") + "/auth/sign-in?redirect=%2F"
  // A DITTO-325 lane keeps the share host's sessions apart from the API's, so
  // its sign-in page renders no roster until this browser signs in there
  // too. Its "Continue as" bridge does that from the API's roster.
  const generation = laneCookieGeneration(await context.cookies())
  const shareBridge = generation === "host-only"
  const sharePage = await context.newPage()
  sharePage.setDefaultTimeout(45_000)
  const shareDocument = await sharePage.goto(shareSignIn)
  if (!shareDocument?.ok())
    throw new Error("Share sign-in document unavailable")
  if (shareBridge) {
    stage = "share session bridge"
    await shareSessionBridge(sharePage, shareSignIn)
    // The share host's own cookies are held to the same scope, and it must
    // now hold a session of its own.
    const shareScope = sessionCookieScope(
      await context.cookies(),
      shareHost,
      laneHosts
    )
    checks.push({ service: "share cookie scope", ...shareScope })
    if (shareScope.status !== "pass") process.exitCode = 1
    stage = "share"
  }
  const rosterEntry = sharePage.locator(
    'form[action="/auth/switch"] input[name="uid"]'
  )
  if (
    !(await rosterEntry.evaluateAll(
      (inputs, expectedUID) =>
        inputs.some(
          (input) => (input as HTMLInputElement).value === expectedUID
        ),
      uid
    ))
  )
    throw generation === "legacy-guarded"
      ? new LabelledFailure(LEGACY_GUARDED_SHARE)
      : new Error("Share server did not recognize the preview account roster")
  const shareLinks = await sharePage
    .locator("a[href]")
    .evaluateAll((anchors) =>
      anchors.map((anchor) => (anchor as HTMLAnchorElement).href)
    )
  if (!shareLinks.some((href) => new URL(href).origin === shareAppOrigin))
    throw new Error("Share controller-validated app backlink missing")
  const productionHosts = new Set([
    "heyditto.ai",
    "app.heyditto.ai",
    "developer.heyditto.ai",
    "admin.heyditto.ai",
    "share.heyditto.ai",
  ])
  if (shareLinks.some((href) => productionHosts.has(new URL(href).hostname)))
    throw new Error("Share links escaped preview")
  await sharePage.screenshot({ path: `${output}/share.png` })
  checks.push({
    service: "share",
    status: "pass",
    detail:
      (shareBridge
        ? `Bridge continued as ${account} from the lane API roster; `
        : "") +
      "Server-rendered signed-in account roster and controller-validated app backlink",
  })
  if (process.env.PR_BODY?.includes("<!-- qa:inline-share-chat -->")) {
    // The app session assertions are complete. Keep only the surface under
    // test open during the two inference requests.
    await page.close()
    stage = "inline share chat"
    await inlineShareChat(sharePage)
  }
  if (wrongBackend)
    throw new LabelledFailure(
      "Blocked unexpected API request to " + wrongBackend
    )
  await sharePage.close()
  if (services.backroom) await backroomOAuthChecks()
} catch (error) {
  // A LabelledFailure's detail was written by this smoke from statuses, codes
  // and hosts; every other error may carry credentials and stays suppressed.
  checks.push({
    service: stage,
    status: "fail",
    detail:
      (error instanceof LabelledFailure
        ? error.detail
        : "UI/session assertion failed") +
      "; session HTTP " +
      sessionHTTP.join(", ") +
      (error instanceof LabelledFailure
        ? ""
        : "; raw error suppressed to protect credentials"),
  })
  const failedPage = context.pages().at(-1) ?? page
  await failedPage
    .screenshot({
      path: `${output}/failure.png`,
      mask: [failedPage.locator('input[type="password"]')],
    })
    .catch(() => {})
  process.exitCode = 1
} finally {
  await browser.close()
  writeFileSync(
    `${output}/report.json`,
    JSON.stringify({ pr, checks }, null, 2) + "\n"
  )
  const summary =
    "### Unified preview QA\n" +
    checks
      .map((row) => `- ${row.service}: ${row.status} — ${row.detail ?? ""}`)
      .join("\n")
  console.log(summary)
  if (process.env.GITHUB_STEP_SUMMARY)
    appendFileSync(process.env.GITHUB_STEP_SUMMARY, summary + "\n")
}

// Opt in only on paired Share PRs. This uses two funded turns on the
// isolated preview and removes the synthetic publications in finally.
async function inlineShareChat(share: Page) {
  const base = origin("share")
  const subject = "/api/v4/users/" + uid
  const artifacts = "/api/v5/agents/main/artifacts"
  async function request(path: string, method = "GET", data?: object) {
    const response = await share.request.fetch(api + path, {
      method,
      data,
      maxRedirects: 0,
      headers: { Origin: origin("app") },
    })
    if (!response.ok() && !(method === "DELETE" && response.status() === 404))
      throw new LabelledFailure(
        "Inline Share fixture " + method + " HTTP " + response.status()
      )
    return response
  }
  const session = await (await request("/api/v5/auth/session")).json()
  if (session.userID !== uid || !uid.startsWith("preview-pr" + pr + "-"))
    throw new LabelledFailure("Preview identity mismatch")
  const profile = await (await request(subject)).json()
  const handle = profile.username || "trial" + pr + account
  if (!profile.username)
    await request(subject + "/username", "PUT", { username: handle })
  const notes: string[] = []
  try {
    for (const [episode, subnet] of [
      [100, 42],
      [101, 12],
      [102, 42],
      [103, 42],
    ]) {
      const note = await (
        await request(artifacts, "POST", {
          path: "notes/qa-" + crypto.randomUUID() + ".md",
          title: "Novelty Search episode " + episode,
          content:
            "In episode " +
            episode +
            ", Const discussed subnet " +
            subnet +
            ".",
        })
      ).json()
      if (!note.id) throw new LabelledFailure("Missing preview note")
      const path = artifacts + "/" + encodeURIComponent(note.id)
      notes.push(path)
      await request(path + "/share", "PUT", { visibility: "public" })
    }
    const url = base + "/@" + encodeURIComponent(handle)
    // Only the profile and public graph endpoints belong on the Share origin.
    await share.route(base + "/api/**", (route) => {
      const path = new URL(route.request().url()).pathname
      return [
        "/api/profile",
        "/api/profile/chat",
        "/api/public/graph",
      ].includes(path)
        ? route.continue()
        : route.fallback()
    })
    await share.goto(url)
    const box = share.getByLabel("Message Ditto")
    await box.waitFor()
    await share.getByLabel("Search notes").fill("Novelty Search episode")
    await share.locator("#space-notes li").first().waitFor()
    if (
      (await share.locator("#space-notes").innerText()).includes(
        "agent_artifact"
      ) ||
      (await share.locator("#shared-files").isVisible())
    )
      throw new LabelledFailure(
        "Internal file type or duplicate file list visible"
      )
    if (
      await share.evaluate(() =>
        performance
          .getEntriesByType("resource")
          .some((r) => r.name.includes("/assets/space-graph.js"))
      )
    )
      throw new LabelledFailure("Map code downloaded before opening Map")
    for (const [i, question] of [
      "What subnet does Const talk about the most in episodes 100 through 103?",
      "Which episode was the exception?",
    ].entries()) {
      await share.setViewportSize({ width: i ? 390 : 1280, height: 844 })
      await box.fill(question)
      if (i) {
        await share.getByRole("button", { name: /^Notes/ }).click()
        await share.getByLabel("Search notes").waitFor()
        await share
          .getByRole("button", { name: "Ask Ditto", exact: true })
          .click()
        if ((await box.inputValue()) !== question)
          throw new LabelledFailure("Lost mobile draft")
      }
      const post = share.waitForResponse(
        (r) =>
          r.url().startsWith(base + "/api/profile/chat?") &&
          r.request().method() === "POST",
        { timeout: 100000 }
      )
      await box.press("Enter")
      const response = await post
      if (response.status() !== 200)
        throw new LabelledFailure("Share chat HTTP " + response.status())
      const answer = share.locator(".trial-answer").nth(i)
      await answer.waitFor({ timeout: 100000 })
      await share.screenshot({ path: output + "/inline-share-" + i + ".png" })
      if (
        share.url() !== url ||
        !(i ? /101|12/ : /42/).test(await answer.innerText())
      )
        throw new LabelledFailure(
          "Unexpected inline Share answer or navigation"
        )
      if (
        await share.evaluate(
          () => document.documentElement.scrollWidth > innerWidth + 1
        )
      )
        throw new LabelledFailure("Share overflows viewport")
    }
    if (!(await share.locator(".trial-answer a").count()))
      throw new LabelledFailure("Inline chat missing citations")
    await share.getByRole("button", { name: "Clear chat" }).click()
    await share.locator(".trial-answer").first().waitFor({ state: "detached" })
    checks.push({
      service: "inline share chat",
      status: "pass",
      detail:
        "Desktop question and mobile follow-up answered with cited fixture notes, cleared in place",
    })
  } finally {
    const cleanup = await Promise.allSettled(
      notes.map(async (path) => {
        try {
          await request(path, "DELETE")
        } catch {
          await request(path, "DELETE")
        }
      })
    )
    const remaining = notes.filter(
      (_, index) => cleanup[index]?.status === "rejected"
    )
    if (remaining.length) {
      checks.push({
        service: "inline share cleanup",
        status: "fail",
        detail: "Check synthetic preview artifacts " + remaining.join(", "),
      })
      process.exitCode = 1
    }
  }
}
