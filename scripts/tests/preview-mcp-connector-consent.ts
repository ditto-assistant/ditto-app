/**
 * What an MCP connector (MCP Inspector, Claude) is shown when it connects to a
 * preview lane, end to end (DITTO-1009):
 *
 * 1. The lane's three discovery documents publish the same scopes_supported.
 * 2. A client registered by DCR requests everything the protected-resource
 *    metadata advertises, the way connectors do.
 * 3. Signed in as a preview test account, the consent screen names every
 *    listed scope in words (no bare scope id), once, and lists only what
 *    authorize grants a bare client: no identity, organization or spending
 *    lines, and no spending opt-in.
 *
 * It stops at the consent screen and never clicks Continue, so no grant is
 * created. The registered client stays on the lane's disposable database.
 *
 *   PREVIEW_API=https://pr-N-api.heyditto.ai \
 *   QA_EMAIL=prN-hero@preview-test.heyditto.ai QA_PASSWORD=<per-PR password> \
 *   bun scripts/tests/preview-mcp-connector-consent.ts [--screenshot out.png]
 *     [--consent-origin https://staging-app.heyditto.ai]
 *
 * `--consent-origin` renders the same consent request on another Ditto app
 * build (pointed back at this lane with `_api_base`), e.g. an unfixed build as
 * a negative control.
 */
import { createHash, randomBytes } from "node:crypto"
import { chromium } from "playwright"
import { passOnboardingIfShown } from "./onboardingFlow"

const api = (process.env.PREVIEW_API ?? "").replace(/\/$/, "")
const email = process.env.QA_EMAIL ?? ""
const password = process.env.QA_PASSWORD ?? ""
const shotIndex = process.argv.indexOf("--screenshot")
const screenshot = shotIndex > 0 ? process.argv[shotIndex + 1] : ""
const originIndex = process.argv.indexOf("--consent-origin")
const consentOriginOverride =
  originIndex > 0 ? (process.argv[originIndex + 1] ?? "") : ""
if (
  consentOriginOverride &&
  !/^https:\/\/([a-z0-9-]+\.)?heyditto\.ai$/.test(consentOriginOverride)
)
  throw new Error("--consent-origin must be a heyditto.ai app origin")
if (!/^https:\/\/(pr|be|br)-\d+-api\.heyditto\.ai$/.test(api))
  throw new Error("PREVIEW_API must be a pr-N, be-N or br-N preview API")
if (!email.endsWith("@preview-test.heyditto.ai") || !password)
  throw new Error(
    "QA_EMAIL (a preview test account) and QA_PASSWORD are required"
  )

const callback = "http://localhost:6274/oauth/callback"

async function scopesOf(path: string): Promise<string[]> {
  const response = await fetch(api + path, {
    signal: AbortSignal.timeout(20_000),
  })
  if (!response.ok) throw new Error(`${path} answered ${response.status}`)
  const body = (await response.json()) as { scopes_supported?: string[] }
  return body.scopes_supported ?? []
}

const discovery = {
  protectedResource: await scopesOf(
    "/.well-known/oauth-protected-resource/mcp"
  ),
  authorizationServer: await scopesOf(
    "/.well-known/oauth-authorization-server"
  ),
  openidConfiguration: await scopesOf("/.well-known/openid-configuration"),
}
const advertised = discovery.protectedResource
const documentsAgree = Object.values(discovery).every(
  (scopes) => scopes.join(" ") === advertised.join(" ")
)

const registration = await fetch(api + "/register", {
  method: "POST",
  headers: { "Content-Type": "application/json" },
  body: JSON.stringify({
    client_name: "MCP Inspector (DITTO-1009 QA)",
    redirect_uris: [callback],
    grant_types: ["authorization_code", "refresh_token"],
    response_types: ["code"],
    token_endpoint_auth_method: "none",
  }),
  signal: AbortSignal.timeout(20_000),
})
if (!registration.ok)
  throw new Error(`/register answered ${registration.status}`)
const { client_id: clientId } = (await registration.json()) as {
  client_id: string
}

const verifier = randomBytes(32).toString("base64url")
const authorize = new URL(api + "/authorize")
authorize.searchParams.set("client_id", clientId)
authorize.searchParams.set("redirect_uri", callback)
authorize.searchParams.set("response_type", "code")
authorize.searchParams.set("scope", advertised.join(" "))
authorize.searchParams.set("resource", api + "/mcp")
authorize.searchParams.set("state", randomBytes(12).toString("base64url"))
authorize.searchParams.set(
  "code_challenge",
  createHash("sha256").update(verifier).digest("base64url")
)
authorize.searchParams.set("code_challenge_method", "S256")

// The lane answers authorize with a redirect to its consent screen.
const redirect = await fetch(authorize.href, {
  redirect: "manual",
  signal: AbortSignal.timeout(20_000),
})
const location = redirect.headers.get("location") ?? ""
if (redirect.status < 300 || redirect.status >= 400 || !location)
  throw new Error(`/authorize answered ${redirect.status}, expected a redirect`)
const consentURL = new URL(location)
if (consentOriginOverride) {
  const moved = new URL(
    consentURL.pathname + consentURL.search,
    consentOriginOverride
  )
  moved.searchParams.set("_api_base", api)
  consentURL.href = moved.href
}

const browser = await chromium.launch()
const page = await browser.newPage({
  viewport: { width: 1280, height: 1100 },
})
try {
  page.setDefaultTimeout(45_000)
  await page.goto(consentURL.href)
  // Signed out, the consent route first renders and then redirects to the
  // sign-in page, so wait for one of the two to settle before acting.
  const signInForm = page.locator('input[type="email"]')
  const permissions = page.getByRole("list", { name: "Requested permissions" })
  await signInForm.or(permissions).first().waitFor({ timeout: 60_000 })
  if (await signInForm.isVisible()) {
    await signInForm.fill(email)
    await page.locator('input[type="password"]').fill(password)
    await page.getByRole("button", { name: /^sign in$/i }).click()
    await passOnboardingIfShown(page, { graceMs: 5_000 })
    await page.waitForURL((url) => url.pathname === "/oauth/consent", {
      timeout: 60_000,
    })
  }
  if (new URL(page.url()).pathname !== "/oauth/consent")
    throw new Error("Never reached the consent screen; last page " + page.url())
  // The listed scopes settle once the audience is known, which is also when
  // Continue is enabled.
  const allow = page.getByRole("button", { name: "Continue", exact: true })
  await allow.waitFor()
  await page.waitForFunction(
    () =>
      [...document.querySelectorAll("button")].some(
        (button) =>
          button.textContent?.trim() === "Continue" && !button.disabled
      ),
    undefined,
    { timeout: 30_000 }
  )
  const list = page.getByRole("list", { name: "Requested permissions" })
  await list.waitFor()
  const lines = (
    await list.locator("li > p:first-child").allTextContents()
  ).map((line) => line.trim())
  if (screenshot) await page.screenshot({ path: screenshot, fullPage: true })

  const grantable = new Set([...advertised, "operator", "partner:guide"])
  const bareIds = lines.filter((line) => grantable.has(line))
  const identityLines = lines.filter((line) =>
    /organizations|Confirm who you are|email address|name and profile|Ditto credits/.test(
      line
    )
  )
  const duplicateLines = lines.filter(
    (line, index) => lines.indexOf(line) !== index
  )
  const spendingOffered =
    (await page.getByLabel("Spend your Ditto credits").count()) > 0
  const result = {
    api,
    consentOrigin: new URL(page.url()).origin,
    laneConsentOrigin: new URL(location).origin,
    account: email,
    clientId,
    discovery,
    documentsAgree,
    requestedScopes: advertised,
    consentLines: lines,
    bareIds,
    identityLines,
    duplicateLines,
    spendingOffered,
    pass:
      documentsAgree &&
      lines.length > 0 &&
      bareIds.length === 0 &&
      identityLines.length === 0 &&
      duplicateLines.length === 0 &&
      !spendingOffered &&
      lines.includes("Read your memories"),
  }
  console.log(JSON.stringify(result, null, 2))
  if (!result.pass) process.exitCode = 1
} catch (error) {
  // Keep the evidence: "never rendered" and "rendered something else" are
  // different findings.
  if (screenshot)
    await page
      .screenshot({
        path: screenshot.replace(/\.png$/, "-failed.png"),
        fullPage: true,
      })
      .catch(() => {})
  const text = await page
    .locator("body")
    .innerText()
    .catch(() => "")
  console.error(new URL(page.url()).pathname + "\n" + text.slice(0, 1500))
  throw error
} finally {
  await browser.close()
}
