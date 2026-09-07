import { appendFileSync, mkdirSync, readFileSync, writeFileSync } from "node:fs"
import { chromium } from "playwright"
import {
  derivePassword,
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
const roster = resolveRoster(
  JSON.parse(
    readFileSync(
      new URL("../preview-test-accounts.json", import.meta.url),
      "utf8"
    )
  ),
  process.env.PR_BODY
)
const account =
  roster.accounts.find((account) => account.handle === "hero")?.handle ??
  roster.accounts[0]?.handle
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
  await page.goto(origin("app") + "/login?redirect=%2Fsettings%2Fapps")
  await page.locator('input[type="email"]').fill(email)
  await page
    .locator('input[type="password"]')
    .fill(derivePassword(secret, scope))
  await page.getByRole("button", { name: "Sign In", exact: true }).click()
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
  if (!mirrored) throw new Error("App session mirror failed")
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
    checks.push({
      service,
      status: "pass",
      detail:
        "Shared identity on navigation and reload, no Firebase bearer injection",
    })
    await consolePage.close()
  }
  for (const service of ["landing", "backroom"]) {
    if (!services[service]) {
      checks.push({
        service,
        status: "unlinked",
        detail: "No explicit source marker",
      })
      continue
    }
    const response = await context.request.get(origin(service), {
      maxRedirects: 0,
    })
    checks.push({
      service,
      status: response.status() < 500 ? "reachable" : "fail",
      detail: `HTTP ${response.status()}; product/RBAC QA remains separate`,
    })
    if (response.status() >= 500) throw new Error(`${service} unreachable`)
  }
  if (wrongBackend) throw new Error("Cross-environment API request blocked")
} catch {
  checks.push({
    service: stage,
    status: "fail",
    detail:
      "UI/session assertion failed; raw error suppressed to protect credentials",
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
