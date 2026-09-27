import {
  appendFileSync,
  existsSync,
  mkdirSync,
  readFileSync,
  writeFileSync,
} from "node:fs"
import { chromium } from "playwright"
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
  const heading = page.getByRole("heading", {
    name: "Review before continuing",
    exact: true,
  })
  if (
    await heading
      .waitFor({ state: "visible", timeout: 10_000 })
      .then(() => true)
      .catch(() => false)
  ) {
    // Normal visible onboarding only for the deterministic synthetic QA account.
    const dialog = page.getByRole("dialog").filter({ has: heading })
    await dialog.locator("#onboarding-combined-acknowledgement").check()
    await dialog
      .getByRole("button", { name: "Agree and Continue", exact: true })
      .click()
    await heading.waitFor({ state: "hidden" })
  }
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
      stage = "backroom membership page"
      await servicePage
        .getByRole("heading", { name: "Sign in to Backroom", exact: true })
        .waitFor()
      stage = "backroom membership copy"
      await servicePage
        .getByText("Team membership is required.", { exact: false })
        .waitFor()
      stage = "backroom session label"
      await servicePage
        .getByText("Shared Ditto session", { exact: true })
        .waitFor()
      stage = "backroom continue button"
      await servicePage
        .getByRole("button", { name: /Continue with Ditto$/ })
        .waitFor()
      if (
        (await servicePage
          .getByRole("link", { name: "Switch accounts in Ditto", exact: true })
          .getAttribute("href")) !==
        origin("app") + "/login"
      )
        throw new Error("Backroom account-switch link escaped preview")
    }
    await servicePage.screenshot({ path: `${output}/${service}.png` })
    checks.push({
      service,
      status: "pass",
      detail:
        service === "landing"
          ? "Shared cookie identity and signed-in canonical app link"
          : "Signed-in synthetic account denied staff access; visible membership requirement and canonical account switch",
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
