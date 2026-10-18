/**
 * What the consent screen prefills as the Connection name for a client
 * registered by DCR (DITTO-1057). Registers a client named
 * "MCP Inspector (DITTO-1057 QA)" on API, follows /authorize to consent,
 * renders it on APP (pointed back at API with _api_base), signs in a preview
 * test account and reads the field. Never clicks Continue.
 *
 *   API=https://staging-api.heyditto.ai APP=https://pr-N-app.heyditto.ai \
 *   QA_EMAIL=... QA_PASSWORD=... bun preview-consent-connection-name.ts [--screenshot out.png]
 */
import { createHash, randomBytes } from "node:crypto"
import { chromium } from "playwright"
import { passOnboardingIfShown } from "./onboardingFlow"

const api = (process.env.API ?? "").replace(/\/$/, "")
const app = (process.env.APP ?? "").replace(/\/$/, "")
const email = process.env.QA_EMAIL ?? ""
const password = process.env.QA_PASSWORD ?? ""
const shotIndex = process.argv.indexOf("--screenshot")
const shot = shotIndex === -1 ? "" : (process.argv[shotIndex + 1] ?? "")
if (shotIndex !== -1 && (!shot || shot.startsWith("--")))
  throw new Error("--screenshot requires a path")
const clientName = "MCP Inspector (DITTO-1057 QA)"
const callback = "http://localhost:6274/oauth/callback"
if (
  !/^https:\/\/[a-z0-9-]+\.heyditto\.ai$/.test(api) ||
  !/^https:\/\/[a-z0-9.-]+$/.test(app)
)
  throw new Error("API and APP must be https origins")
if (!email.endsWith("@preview-test.heyditto.ai") || !password)
  throw new Error(
    "QA_EMAIL (a preview test account) and QA_PASSWORD are required"
  )

const registration = await fetch(api + "/register", {
  method: "POST",
  headers: { "Content-Type": "application/json" },
  body: JSON.stringify({
    client_name: clientName,
    redirect_uris: [callback],
    grant_types: ["authorization_code", "refresh_token"],
    response_types: ["code"],
    token_endpoint_auth_method: "none",
  }),
})
if (!registration.ok)
  throw new Error(`/register answered ${registration.status}`)
const registered = (await registration.json()) as { client_id?: string }
const clientId = registered.client_id
if (!clientId) throw new Error("/register answered without client_id")

const authorize = new URL(api + "/authorize")
for (const [key, value] of Object.entries({
  client_id: clientId,
  redirect_uri: callback,
  response_type: "code",
  scope: "mcp:read mcp:write memory:read memory:write offline_access",
  resource: api + "/mcp",
  state: randomBytes(12).toString("base64url"),
  code_challenge: createHash("sha256")
    .update(randomBytes(32))
    .digest("base64url"),
  code_challenge_method: "S256",
}))
  authorize.searchParams.set(key, value)
const redirect = await fetch(authorize.href, { redirect: "manual" })
const location = redirect.headers.get("location") ?? ""
if (!location) throw new Error(`/authorize answered ${redirect.status}`)
const consent = new URL(location, api)
const onApp = new URL(consent.pathname + consent.search, app)
onApp.searchParams.set("_api_base", api)

const browser = await chromium.launch()
const page = await browser.newPage({ viewport: { width: 1280, height: 1100 } })
const profileRequests: string[] = []
try {
  page.setDefaultTimeout(60_000)
  page.on("response", (response) => {
    if (response.url().includes("/consent-profile/"))
      profileRequests.push(`${response.status()} ${response.url()}`)
  })
  page.on("requestfailed", (request) => {
    if (request.url().includes("/consent-profile/"))
      profileRequests.push(
        `failed ${request.failure()?.errorText} ${request.url()}`
      )
  })
  page.on("console", (message) => {
    if (message.type() === "error")
      profileRequests.push("console: " + message.text().slice(0, 200))
  })
  // Sign in first. On the shared QA lane, a Firebase preview channel's
  // signed-out requests get no CORS headers, so a consent page opened signed
  // out cannot load the client's profile there (production and pr-N lanes do
  // allow it).
  await page.goto(app + "/login")
  const signInForm = page.locator('input[type="email"]')
  await signInForm.waitFor()
  await signInForm.fill(email)
  await page.locator('input[type="password"]').fill(password)
  await page.getByRole("button", { name: /^sign in$/i }).click()
  await passOnboardingIfShown(page, { graceMs: 5_000 })
  await page.goto(onApp.href)
  const nameField = page.getByLabel("Connection name")
  await nameField.waitFor()
  // The registered name has loaded once the heading names the client.
  await page.waitForFunction(
    (name) => document.body.innerText.includes(name),
    clientName
  )
  await page.waitForTimeout(500)
  const value = await nameField.inputValue()
  if (shot) await page.screenshot({ path: shot, fullPage: true })
  const result = {
    api,
    authorizeConsentOrigin: consent.origin,
    renderedOn: new URL(page.url()).origin,
    account: email,
    clientId,
    clientName,
    connectionName: value,
    profileRequests,
    pass: value === clientName,
  }
  console.log(JSON.stringify(result, null, 2))
  if (!result.pass) process.exitCode = 1
} catch (error) {
  if (shot)
    await page
      .screenshot({
        path: shot.replace(/\.png$/, "-failed.png"),
        fullPage: true,
      })
      .catch(() => {})
  console.error(JSON.stringify(profileRequests, null, 2))
  console.error(
    new URL(page.url()).pathname +
      "\n" +
      (
        await page
          .locator("body")
          .innerText()
          .catch(() => "")
      ).slice(0, 1200)
  )
  throw error
} finally {
  await browser.close()
}
