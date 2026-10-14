import {
  appendFileSync,
  existsSync,
  mkdirSync,
  readFileSync,
  writeFileSync,
} from "node:fs"
import { chromium, type Page } from "playwright"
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
import { passOnboardingIfShown } from "./onboardingFlow"
import {
  defaultOrgSlug,
  derivePassword,
  parseRoster,
  previewTestEmail,
  previewTestUID,
  prScope,
  resolveRoster,
} from "../preview-test-accounts"

const pr = Number(process.env.PR_NUMBER)
const scope = prScope(pr)
const secret = process.env.PREVIEW_TEST_ACCOUNT_SECRET
const manifestFile = process.env.PREVIEW_SERVICES_FILE
if (!secret || !manifestFile)
  throw new Error("Missing preview test secret or services manifest")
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
const accountSpec =
  roster.accounts.find((account) => account.handle === "hero") ??
  roster.accounts[0]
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
  const note =
    "Unified preview QA skipped: preview account roster explicitly disabled."
  console.log(note)
  if (process.env.GITHUB_STEP_SUMMARY)
    appendFileSync(process.env.GITHUB_STEP_SUMMARY, note + "\n")
  process.exit(0)
}
const email = previewTestEmail(scope, account)
const uid = previewTestUID(scope, account)
const api = `https://pr-${pr}-api.heyditto.ai`
const origin = (name: string) => `https://pr-${pr}-${name}.heyditto.ai`
const firebasePreviewURL = process.env.FIREBASE_PREVIEW_URL
// Passed only after verifyUnifiedLink validates exact companion metadata and
// all canonical primary services. Never accept an arbitrary share backlink.
const linkedAppURL = process.env.PREVIEW_LINKED_APP_URL ?? origin("app")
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
let wrongBackend = false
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
    wrongBackend = true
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
  const password = derivePassword(secret!, scope)
  const redact = (text: string) => text.split(password).join("[password]")
  const staffAdmin = roster.accounts.find(
    (spec) => spec.backroomRole === "admin"
  )
  const staffViewer = roster.accounts.find(
    (spec) => spec.backroomRole === "viewer"
  )
  // An account with no Backroom role: `member`, else the primary account,
  // else any other ordinary account. None → the refusal check is skipped.
  const refused = refusalAccount(roster.accounts, account)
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
  await page
    .locator('input[type="password"]')
    .fill(derivePassword(secret, scope))
  await page.getByRole("button", { name: /^sign in$/i }).click()
  // A fresh account accepts the terms on /onboarding and, because it arrived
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
  stage = "share"
  const sharePage = await context.newPage()
  const shareDocument = await sharePage.goto(
    origin("share") + "/auth/sign-in?redirect=%2F"
  )
  if (!shareDocument?.ok())
    throw new Error("Share sign-in document unavailable")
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
    throw new Error("Share server did not recognize the preview account roster")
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
      "Server-rendered signed-in account roster and controller-validated app backlink",
  })
  await sharePage.close()
  if (wrongBackend) throw new Error("Cross-environment API request blocked")
  if (services.backroom) await backroomOAuthChecks()
} catch {
  checks.push({
    service: stage,
    status: "fail",
    detail:
      "UI/session assertion failed; session HTTP " +
      sessionHTTP.join(", ") +
      "; raw error suppressed to protect credentials",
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
