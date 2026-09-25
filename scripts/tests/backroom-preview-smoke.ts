/**
 * Prove a Backroom-only preview (`br-N`) is sign-in-able: the staff-admin test
 * account gets through the Backroom email/password form to the Feature access
 * page, and the plain member account is told it has no team membership.
 *
 * Environment: PR_NUMBER (the Backroom PR), PREVIEW_TEST_ACCOUNT_SECRET,
 * optional PR_BODY (roster override). Never prints credentials.
 */
import { appendFileSync, mkdirSync, readFileSync, writeFileSync } from "node:fs"
import { type BrowserContext, chromium, type Page } from "playwright"
import {
  backroomPreviewAPIURL,
  backroomPreviewLoginURL,
  backroomPreviewOrigin,
} from "../preview-backend"
import {
  backroomPreviewScope,
  deriveAccounts,
  resolveRoster,
} from "../preview-test-accounts"

const pr = Number(process.env.PR_NUMBER)
const scope = backroomPreviewScope(pr)
const secret = process.env.PREVIEW_TEST_ACCOUNT_SECRET
if (!secret) throw new Error("Missing preview test secret")
const roster = resolveRoster(
  JSON.parse(
    readFileSync(
      new URL("../preview-test-accounts.backroom.json", import.meta.url),
      "utf8"
    )
  ),
  process.env.PR_BODY
)
const accounts = deriveAccounts(roster, scope, secret)
const staff =
  accounts.find((account) => account.backroomRole === "admin") ??
  accounts.find((account) => account.backroomRole === "viewer")
const member = accounts.find((account) => !account.backroomRole)
const api = backroomPreviewAPIURL(pr)
const origin = backroomPreviewOrigin(pr)
const loginURL = backroomPreviewLoginURL(pr)
const output = "test-results/backroom-preview"
mkdirSync(output, { recursive: true })
const checks: Array<{ check: string; status: string; detail?: string }> = []

if (!staff) {
  const note =
    "Backroom preview QA skipped: roster defines no account with a backroomRole."
  console.log(note)
  if (process.env.GITHUB_STEP_SUMMARY)
    appendFileSync(process.env.GITHUB_STEP_SUMMARY, note + "\n")
  process.exit(0)
}

const browser = await chromium.launch({ headless: true })
// API requests that left this preview's environment. Observed passively: a
// `context.route` interceptor here made the credentialed cross-origin session
// POST vanish (no response ever reached the page), so the sign-in failed in
// CI while succeeding in a plain browser. The assertion moved to the end.
const wrongBackend = new Set<string>()
const sessionHTTP: string[] = []
const passwords = accounts.map((account) => account.password)

function redact(text: string): string {
  return passwords.reduce(
    (out, password) =>
      password ? out.split(password).join("[password]") : out,
    text
  )
}

async function newContext(): Promise<BrowserContext> {
  const context = await browser.newContext({
    viewport: { width: 1280, height: 900 },
    locale: "en-US",
    serviceWorkers: "block",
  })
  context.on("request", (request) => {
    const url = new URL(request.url())
    if (
      url.hostname.endsWith("heyditto.ai") &&
      url.pathname.startsWith("/api/") &&
      url.origin !== api
    )
      wrongBackend.add(url.origin)
  })
  context.on("response", (response) => {
    if (response.url() === api + "/api/v5/auth/session") {
      sessionHTTP.push(`${response.request().method()}:${response.status()}`)
      if (sessionHTTP.length > 100) sessionHTTP.shift()
    }
  })
  return context
}

async function signIn(
  context: BrowserContext,
  email: string,
  password: string
) {
  const page = await context.newPage()
  page.setDefaultTimeout(45_000)
  const response = await page.goto(loginURL)
  if (!response?.ok()) throw new Error("Backroom login document unavailable")
  await page
    .getByRole("heading", { name: "Sign in to Backroom", exact: true })
    .waitFor()
  // The server-rendered form arrives before React hydrates. A fill that lands
  // earlier is poison, not just wasted: React's value tracker adopts the
  // pre-filled DOM value at hydration while its state stays empty, so
  // re-typing the same text never fires onChange and the submit button stays
  // disabled for good. Wait for React to own the input before touching it.
  await page.waitForFunction(
    () => {
      const input = document.querySelector('input[type="email"]')
      return (
        !!input &&
        Object.keys(input).some((key) => key.startsWith("__reactProps"))
      )
    },
    undefined,
    { timeout: 30_000 }
  )
  const submit = page.getByRole("button", { name: /sign in/i })
  await page.locator('input[type="email"]').fill(email)
  await page.locator('input[type="password"]').fill(password)
  if (!(await submit.isEnabled()))
    throw new Error("Sign-in form did not accept input after hydration")
  await submit.click()
  return page
}

// Use the same credentialed browser transport as the signed-in Backroom page.
// Playwright's separate APIRequestContext can lose its socket on the self-hosted
// preview runner after the browser has completed sign-in.
async function previewGet(page: Page, url: string) {
  return page.evaluate(async (target) => {
    const response = await fetch(target, { credentials: "include" })
    return {
      ok: response.ok,
      status: response.status,
      body: (await response.json().catch(() => ({}))) as Record<
        string,
        unknown
      >,
    }
  }, url)
}

let stage = "staff sign-in"
let lastPage: Awaited<ReturnType<BrowserContext["newPage"]>> | undefined
try {
  const staffContext = await newContext()
  const staffPage = await signIn(staffContext, staff.email, staff.password)
  lastPage = staffPage
  await staffPage.waitForURL(
    (url) => url.origin === origin && url.pathname === "/feature-flags"
  )
  await staffPage
    .getByRole("heading", { name: "Feature access", exact: true })
    .waitFor()
  // The cookie session, not a bearer token, must be what authenticates.
  const session = await previewGet(staffPage, api + "/api/v5/auth/session")
  if (!session.ok || session.body.userID !== staff.uid)
    throw new Error("Shared preview session did not identify the staff account")
  const access = await previewGet(
    staffPage,
    api + "/api/v5/admin/backroom-access"
  )
  if (!access.ok)
    throw new Error(
      "Staff account was denied Backroom access by the preview API"
    )
  await staffPage.screenshot({ path: `${output}/staff.png` })
  checks.push({
    check: "staff sign-in",
    status: "pass",
    detail: `${staff.handle} reached Feature access through the email/password form on a shared cookie session`,
  })
  await staffContext.close()

  if (member) {
    stage = "member denial"
    const memberContext = await newContext()
    const memberPage = await signIn(
      memberContext,
      member.email,
      member.password
    )
    lastPage = memberPage
    await memberPage
      .getByText("no Backroom team membership", { exact: false })
      .waitFor()
    if (new URL(memberPage.url()).pathname !== "/login")
      throw new Error("Member account left the login page")
    const access = await previewGet(
      memberPage,
      api + "/api/v5/admin/backroom-access"
    )
    if (access.status !== 403)
      throw new Error("Member account staff access was not denied")
    await memberPage.screenshot({
      path: `${output}/member.png`,
      mask: [memberPage.locator('input[type="password"]')],
    })
    checks.push({
      check: "member denial",
      status: "pass",
      detail: `${member.handle} signed in to Ditto but was refused Backroom membership`,
    })
    await memberContext.close()
  } else {
    checks.push({
      check: "member denial",
      status: "skipped",
      detail: "roster has no account without a backroomRole",
    })
  }
  if (wrongBackend.size)
    throw new Error(
      "API requests left the preview: " + [...wrongBackend].sort().join(", ")
    )
} catch (error) {
  const alerts = await lastPage
    ?.locator('[role="alert"]')
    .allTextContents()
    .catch(() => [] as string[])
  checks.push({
    check: stage,
    status: "fail",
    detail: redact(
      (error instanceof Error ? error.message : String(error)).split("\n")[0] +
        "; page " +
        (lastPage?.url() ?? "n/a") +
        "; alerts " +
        JSON.stringify(alerts ?? []) +
        "; session HTTP " +
        (sessionHTTP.join(", ") || "none")
    ),
  })
  await lastPage
    ?.screenshot({
      path: `${output}/failure.png`,
      mask: [lastPage.locator('input[type="password"]')],
    })
    .catch(() => {})
  process.exitCode = 1
} finally {
  await browser.close()
  writeFileSync(
    `${output}/report.json`,
    JSON.stringify({ pr, preview: origin, checks }, null, 2) + "\n"
  )
  const summary =
    "### Backroom preview QA\n" +
    checks
      .map((row) => `- ${row.check}: ${row.status} — ${row.detail ?? ""}`)
      .join("\n")
  console.log(summary)
  if (process.env.GITHUB_STEP_SUMMARY)
    appendFileSync(process.env.GITHUB_STEP_SUMMARY, summary + "\n")
}
