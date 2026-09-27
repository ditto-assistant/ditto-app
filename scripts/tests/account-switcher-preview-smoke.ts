/**
 * Account switcher on the OAuth consent screen, end to end on a PR preview.
 *
 * Drives the real flow a person with two Ditto accounts takes when an MCP
 * client (Claude, Cursor, …) asks to connect:
 *
 *   1. Open a consent request signed out → /login keeps the request.
 *   2. Sign in as `hero` → back on consent, "Connecting as" hero.
 *   3. Switch account → Add account → /login lists hero as signed in;
 *      sign in as `friend` → back on the SAME consent request as friend.
 *   4. Switch to hero and back to friend from the saved-accounts list.
 *   5. Continue → the authorize call carries friend's ID token, the backend
 *      accepts it, and the success screen renders.
 *
 * The consent request belongs to a client this run registers through the
 * backend's dynamic client registration, with a `cursor://` redirect: the
 * consent page treats that as an app hand-off and stays put, so no code is
 * sent to a real third party.
 *
 * Runs in the preview workflow after the test accounts are minted; the
 * password is derived from the workflow secret and never printed. Errors are
 * reported by stage only, and screenshots mask the password field.
 */
import {
  appendFileSync,
  existsSync,
  mkdirSync,
  readFileSync,
  writeFileSync,
} from "node:fs"
import { chromium, type Page } from "playwright"
import {
  derivePassword,
  parseRoster,
  previewTestEmail,
  previewTestUID,
  prScope,
  resolveRoster,
} from "../preview-test-accounts"
import { passOnboardingIfShown } from "./onboardingFlow"

const pr = Number(process.env.PR_NUMBER)
const scope = prScope(pr)
const secret = process.env.PREVIEW_TEST_ACCOUNT_SECRET
const previewURL = process.env.PREVIEW_URL
const api = process.env.API_URL?.replace(/\/+$/, "")
if (!secret || !previewURL || !api)
  throw new Error("Missing preview secret, preview URL or API URL")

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
const output = "test-results/account-switcher-preview"
mkdirSync(output, { recursive: true })
const checks: Array<{ check: string; status: string; detail?: string }> = []
const report = () => {
  writeFileSync(
    `${output}/report.json`,
    JSON.stringify({ pr, checks }, null, 2) + "\n"
  )
  const summary =
    "### Account switcher preview QA\n" +
    checks
      .map((row) => `- ${row.check}: ${row.status} — ${row.detail ?? ""}`)
      .join("\n")
  console.log(summary)
  if (process.env.GITHUB_STEP_SUMMARY)
    appendFileSync(process.env.GITHUB_STEP_SUMMARY, summary + "\n")
}

const handles = new Set(roster.accounts.map((account) => account.handle))
if (!handles.has("hero") || !handles.has("friend")) {
  checks.push({
    check: "roster",
    status: "skipped",
    detail: "needs both `hero` and `friend` preview accounts",
  })
  report()
  process.exit(0)
}
const password = derivePassword(secret, scope)
const hero = {
  email: previewTestEmail(scope, "hero"),
  uid: previewTestUID(scope, "hero"),
}
const friend = {
  email: previewTestEmail(scope, "friend"),
  uid: previewTestUID(scope, "friend"),
}

/** Firebase ID token claims, read without verification (the backend verifies). */
function tokenUID(authorization: string | null | undefined): string {
  const token = authorization?.replace(/^Bearer\s+/i, "") ?? ""
  const payload = token.split(".")[1]
  if (!payload) return ""
  const claims = JSON.parse(Buffer.from(payload, "base64url").toString()) as {
    user_id?: string
    sub?: string
  }
  return claims.user_id ?? claims.sub ?? ""
}

async function signIn(page: Page, email: string): Promise<void> {
  await page.locator('input[type="email"]').fill(email)
  await page.locator('input[type="password"]').fill(password)
  await page.getByRole("button", { name: /^sign in$/i }).click()
  await passOnboardingIfShown(page, { graceMs: 5_000 })
}

const chooser = (page: Page) => page.getByTestId("acting-account-chooser")

async function expectActing(page: Page, email: string): Promise<void> {
  await page.waitForURL((url) => url.pathname === "/oauth/consent")
  await chooser(page).filter({ hasText: email }).waitFor()
}

async function switchTo(page: Page, email: string): Promise<void> {
  await chooser(page)
    .getByRole("button", { name: /Switch account/ })
    .click()
  await page
    .locator("#oauth-consent-account-chooser button")
    .filter({ hasText: email })
    .click()
  await expectActing(page, email)
}

const browser = await chromium.launch({ headless: true })
const context = await browser.newContext({
  viewport: { width: 1280, height: 900 },
  locale: "en-US",
  serviceWorkers: "block",
})
const page = await context.newPage()
page.setDefaultTimeout(45_000)
let stage = "register client"
try {
  const registration = await fetch(api + "/register", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      client_name: `PR ${pr} account switcher QA`,
      redirect_uris: ["cursor://anysphere.cursor-mcp/oauth/callback"],
      grant_types: ["authorization_code", "refresh_token"],
      response_types: ["code"],
      token_endpoint_auth_method: "none",
    }),
  })
  const { client_id: clientID } = (await registration.json()) as {
    client_id?: string
  }
  if (!registration.ok || !clientID)
    throw new Error(`client registration HTTP ${registration.status}`)
  const state = `pr${pr}-${Date.now().toString(36)}`
  const consentPath =
    "/oauth/consent?" +
    new URLSearchParams({
      client_id: clientID,
      redirect_uri: "cursor://anysphere.cursor-mcp/oauth/callback",
      response_type: "code",
      state,
      // Any S256-shaped challenge: this run never redeems the code.
      code_challenge: "E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM",
      code_challenge_method: "S256",
      scope: "mcp:read mcp:write",
    }).toString()

  stage = "signed-out consent keeps the request"
  await page.goto(new URL(consentPath, previewURL).href)
  await page.waitForURL((url) => url.pathname === "/login")
  const redirect = new URL(page.url()).searchParams.get("redirect") ?? ""
  if (!redirect.includes(`state=${state}`))
    throw new Error("login lost the consent request")
  if (await page.getByTestId("login-signed-in-accounts").isVisible())
    throw new Error("saved-accounts list shown with no saved accounts")
  checks.push({
    check: stage,
    status: "pass",
    detail: "/login?redirect= carries the consent request; no saved accounts",
  })

  stage = "sign in as hero"
  await signIn(page, hero.email)
  await expectActing(page, hero.email)
  await page.screenshot({ path: `${output}/consent-hero.png` })
  checks.push({
    check: stage,
    status: "pass",
    detail: "returns to consent showing Connecting as hero",
  })

  stage = "add account"
  await chooser(page)
    .getByRole("button", { name: /Switch account/ })
    .click()
  await page.getByRole("button", { name: "Add account" }).click()
  await page.waitForURL((url) => url.pathname === "/login")
  await page
    .getByTestId("login-signed-in-accounts")
    .filter({ hasText: hero.email })
    .waitFor()
  await page.screenshot({
    path: `${output}/login-add-account.png`,
    mask: [page.locator('input[type="password"]')],
  })
  checks.push({
    check: stage,
    status: "pass",
    detail: "Add account opens /login, which lists hero as signed in",
  })

  stage = "sign in as friend"
  await signIn(page, friend.email)
  await expectActing(page, friend.email)
  if (new URL(page.url()).searchParams.get("state") !== state)
    throw new Error("returned to a different consent request")
  checks.push({
    check: stage,
    status: "pass",
    detail: "returns to the same consent request as friend",
  })

  stage = "switch between saved accounts"
  await switchTo(page, hero.email)
  await switchTo(page, friend.email)
  await page.screenshot({ path: `${output}/consent-friend.png` })
  checks.push({
    check: stage,
    status: "pass",
    detail: "friend → hero → friend without signing in again",
  })

  stage = "authorize as the shown account"
  const continueButton = page.getByRole("button", {
    name: "Continue",
    exact: true,
  })
  await page.waitForFunction(
    () =>
      [...document.querySelectorAll("button")].some(
        (button) =>
          button.textContent?.trim() === "Continue" && !button.disabled
      ),
    undefined,
    { timeout: 45_000 }
  )
  const authorize = page.waitForResponse(
    (response) =>
      response.url().startsWith(api + "/api/v2/oauth/authorize") &&
      response.request().method() === "POST"
  )
  await continueButton.click()
  const response = await authorize
  const actingUID = tokenUID(
    await response.request().headerValue("authorization")
  )
  if (actingUID !== friend.uid)
    throw new Error(
      actingUID === hero.uid
        ? "authorize ran as hero while friend was shown"
        : "authorize carried no recognisable account"
    )
  if (!response.ok()) throw new Error(`authorize HTTP ${response.status()}`)
  await page.getByText("Authorization complete").waitFor()
  await page.screenshot({ path: `${output}/authorized.png` })
  checks.push({
    check: stage,
    status: "pass",
    detail: `authorize ${response.status()} with friend's ID token; success screen shown`,
  })
} catch (error) {
  checks.push({
    check: stage,
    status: "fail",
    detail:
      (error instanceof Error && !error.message.includes(password)
        ? error.message.split("\n")[0]
        : "assertion failed") + " (details suppressed to protect credentials)",
  })
  await page
    .screenshot({
      path: `${output}/failure.png`,
      mask: [page.locator('input[type="password"]')],
    })
    .catch(() => {})
  process.exitCode = 1
} finally {
  await browser.close()
  report()
}
