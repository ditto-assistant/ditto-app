#!/usr/bin/env bun
/**
 * Hosted first-run onboarding smoke for a PR preview, with minted preview
 * test accounts (see AGENTS.md "Preview test accounts").
 *
 *   PREVIEW_URL=https://pr-N-app.heyditto.ai \
 *   PREVIEW_API=https://pr-N-api.heyditto.ai \
 *   QA_SCOPE=prN QA_PASSWORD=<per-PR password> \
 *   FIREBASE_WEB_API_KEY=<web key> \
 *   bun scripts/tests/preview-onboarding-smoke.ts
 *
 * Runs against the real preview backend, so it proves what the simulator
 * cannot: the gate's server inputs, `/api/v5/onboarding/profile` writes, the
 * credit offer the backend computes, and a real template journey.
 *
 * - `free`   brand-new account → full flow (terms, role, handle, apps, agent,
 *            finish), then asserts the server profile and that a reload does
 *            not re-enter setup.
 * - `friend` template visitor (`?template=google-docs-notion&utm_source=…`) →
 *            the template step creates a real journey; first-touch
 *            acquisition is recorded on the profile.
 * - `strong` established account (seeded history; `hero` is used by the
 *            unified preview smoke, which accepts its terms first) → only the Terms, then
 *            straight back to the app.
 *
 * App connections themselves need real provider sign-ins and are not driven
 * here; the simulator's empty-account harness covers that UI. Screenshots
 * land in artifacts/preview-onboarding/.
 */
import { strict as assert } from "node:assert"
import { mkdir } from "node:fs/promises"
import { chromium, type Page } from "playwright"

const env = (name: string) => {
  const value = process.env[name]?.trim()
  if (!value) throw new Error(`${name} is required`)
  return value
}
const APP = env("PREVIEW_URL").replace(/\/$/, "")
const API = env("PREVIEW_API").replace(/\/$/, "")
const SCOPE = env("QA_SCOPE")
const PASSWORD = env("QA_PASSWORD")
const WEB_KEY = env("FIREBASE_WEB_API_KEY")
const OUT = process.env.ONBOARDING_ARTIFACTS ?? "artifacts/preview-onboarding"
await mkdir(OUT, { recursive: true })

const email = (handle: string) => `${SCOPE}-${handle}@preview-test.heyditto.ai`
// Roster handles. Defaults match the default preview roster; override them to
// run again on fresh accounts (see the PR-body roster override in AGENTS.md).
const FRESH = process.env.QA_FRESH_HANDLE?.trim() || "free"
const TEMPLATE = process.env.QA_TEMPLATE_HANDLE?.trim() || "friend"
const ESTABLISHED = process.env.QA_ESTABLISHED_HANDLE?.trim() || "strong"

async function idToken(handle: string): Promise<string> {
  const response = await fetch(
    `https://identitytoolkit.googleapis.com/v1/accounts:signInWithPassword?key=${WEB_KEY}`,
    {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        email: email(handle),
        password: PASSWORD,
        returnSecureToken: true,
      }),
    }
  )
  const body = (await response.json()) as { idToken?: string }
  if (!body.idToken) throw new Error(`sign-in failed for ${handle}`)
  return body.idToken
}

async function api<T>(handle: string, path: string): Promise<T> {
  const response = await fetch(API + path, {
    headers: { Authorization: `Bearer ${await idToken(handle)}` },
  })
  assert(response.ok, `${path} answered ${response.status}`)
  return (await response.json()) as T
}

type Profile = {
  exists: boolean
  role: string
  steps: Record<string, string>
  acquisition: Record<string, string>
  completedAt: string | null
  dismissedAt: string | null
  credits: { signupGrant: number; cap: number; eligible: boolean }
}

const browser = await chromium.launch({ headless: true })
const issues: string[] = []

async function signIn(handle: string, path: string): Promise<Page> {
  const context = await browser.newContext({
    viewport: { width: 1280, height: 860 },
  })
  const page = await context.newPage()
  page.on("pageerror", (error) => issues.push(`${handle}: ${error.message}`))
  await page.goto(
    `${APP}/login?method=email&redirect=${encodeURIComponent(path)}`
  )
  await page.locator('input[type="email"]').fill(email(handle))
  await page.locator('input[type="password"]').fill(PASSWORD)
  await page
    .getByRole("button", { name: /^sign in$/i })
    .first()
    .click()
  await page.waitForURL((url) => !url.pathname.startsWith("/login"), {
    timeout: 45_000,
  })
  return page
}

async function waitForStep(page: Page, id: string) {
  await page.waitForFunction(
    (expected) =>
      document
        .querySelector("[data-onboarding-step]")
        ?.getAttribute("data-onboarding-step") === expected,
    id,
    { timeout: 30_000 }
  )
}

async function acceptTerms(page: Page) {
  await waitForStep(page, "terms")
  assert.equal(
    await page.locator('[role="dialog"]:visible').count(),
    0,
    "a modal is stacked over onboarding"
  )
  await page.locator("#onboarding-combined-acknowledgement").check()
  await page.getByTestId("onboarding-terms-accept").click()
}

async function claimHandle(page: Page) {
  await waitForStep(page, "handle")
  await page
    .locator("#onboarding-handle")
    .fill(`qa_${Date.now().toString(36).slice(-6)}`)
  await page.getByTestId("onboarding-handle-claim").click()
}

async function freshAccount() {
  const page = await signIn(FRESH, "/")
  await page.waitForURL(/\/onboarding/, { timeout: 30_000 })
  await page.screenshot({ path: `${OUT}/free-01-terms.png` })
  await acceptTerms(page)

  await waitForStep(page, "role")
  await page.locator('[data-role="developer"]').click()
  await page.getByTestId("onboarding-role-continue").click()
  await claimHandle(page)

  await waitForStep(page, "guide")
  await page.locator('[data-goal="separate"]').click()
  await page
    .getByTestId("onboarding-guide-recommendation")
    .getByText("Make one Space per project")
    .waitFor()
  await page.screenshot({ path: `${OUT}/free-01b-guide.png` })
  await page.getByTestId("onboarding-guide-continue").click()

  await waitForStep(page, "apps")
  await page.locator('[data-onboarding-app="github"]').waitFor()
  const profileAtApps = await api<Profile>(FRESH, "/api/v5/onboarding/profile")
  // Accounts created today are inside the rewards window.
  assert(profileAtApps.credits?.eligible, "new account is not credit-eligible")
  await page.getByText(/more free credits/).waitFor()
  // App icons load lazily; let them settle before the evidence screenshot.
  await page.waitForTimeout(2_000)
  await page.screenshot({ path: `${OUT}/free-02-apps.png` })
  await page.getByRole("button", { name: "I'll connect apps later" }).click()

  await waitForStep(page, "agent")
  await page.getByRole("button", { name: "Skip for now" }).click()
  await waitForStep(page, "done")
  await page.screenshot({ path: `${OUT}/free-03-done.png` })
  await page.getByTestId("onboarding-finish").click()
  await page.waitForURL((url) => !url.pathname.startsWith("/onboarding"))
  await page.waitForSelector("#main-content", { timeout: 30_000 })

  // The app awaits the final write before leaving; allow for replication.
  let profile = await api<Profile>(FRESH, "/api/v5/onboarding/profile")
  for (let attempt = 0; attempt < 10 && !profile.completedAt; attempt++) {
    await new Promise((resolve) => setTimeout(resolve, 1_000))
    profile = await api<Profile>(FRESH, "/api/v5/onboarding/profile")
  }
  assert(profile.exists, "no onboarding record was written")
  assert.equal(profile.role, "developer")
  for (const step of ["terms", "role", "handle", "guide"])
    assert.equal(profile.steps[step], "completed", `step ${step}`)
  assert.equal(profile.steps.apps, "skipped")
  assert.equal(profile.steps.agent, "skipped")
  assert(profile.completedAt, "setup was not marked complete")
  assert.equal(profile.credits.signupGrant, 1_000_000_000)
  assert.equal(profile.credits.cap, 5_000_000_000)

  await page.reload({ waitUntil: "domcontentloaded" })
  await page.waitForSelector("#main-content", { timeout: 30_000 })
  await page.waitForTimeout(4_000)
  assert(
    !new URL(page.url()).pathname.startsWith("/onboarding"),
    "a finished account was sent back into onboarding"
  )
  assert.equal(
    await page.getByRole("button", { name: "Finish setting up Ditto" }).count(),
    0,
    "a completed setup still offers 'Finish setting up Ditto'"
  )
  await page.screenshot({ path: `${OUT}/free-04-app.png` })
  await page.context().close()
  return profile
}

async function templateVisitor() {
  const page = await signIn(
    TEMPLATE,
    "/onboarding?template=google-docs-notion&intent=docs-to-notion&utm_source=qa-smoke"
  )
  await acceptTerms(page)
  await waitForStep(page, "role")
  await page.getByRole("button", { name: "Skip for now" }).click()
  await claimHandle(page)
  await waitForStep(page, "template")
  await page.getByText("You're setting up").waitFor()
  await page.getByRole("button", { name: /Create agent/ }).click()
  await page.waitForURL(/journey=/, { timeout: 30_000 })
  await page.getByRole("heading", { name: /Connect the accounts/ }).waitFor()
  await page.screenshot({ path: `${OUT}/friend-01-template.png` })
  const journeys = await api<{ journeys: { templateId: string }[] }>(
    TEMPLATE,
    "/api/v5/onboarding/journeys"
  )
  assert(
    journeys.journeys.some((j) => j.templateId === "google-docs-notion"),
    "no template journey was created"
  )
  const profile = await api<Profile>(TEMPLATE, "/api/v5/onboarding/profile")
  assert.equal(profile.acquisition.template, "google-docs-notion")
  assert.equal(profile.acquisition.utm_source, "qa-smoke")
  await page.getByRole("button", { name: "I'll finish later" }).click()
  await waitForStep(page, "done")
  await page.screenshot({ path: `${OUT}/friend-02-done.png` })
  await page.context().close()
}

async function establishedAccount() {
  const page = await signIn(ESTABLISHED, "/")
  await page.waitForURL(/\/onboarding\?return=/, { timeout: 30_000 })
  assert.equal(
    await page.getByTestId("onboarding-skip-setup").count(),
    0,
    "an established account was offered the full setup"
  )
  await page.screenshot({ path: `${OUT}/strong-01-terms-only.png` })
  await acceptTerms(page)
  await page.waitForURL((url) => !url.pathname.startsWith("/onboarding"), {
    timeout: 30_000,
  })
  await page.waitForSelector("#main-content", { timeout: 30_000 })
  await page.context().close()
}

let failed = false
for (const [name, run] of [
  ["fresh account", freshAccount],
  ["template visitor", templateVisitor],
  ["established account", establishedAccount],
] as const) {
  try {
    const result = await run()
    console.log(`PASS ${name}${result ? ` ${JSON.stringify(result)}` : ""}`)
  } catch (error) {
    failed = true
    console.error(`FAIL ${name}`, error)
  }
}
await browser.close()
if (issues.length) console.error(`Page errors:\n${issues.join("\n")}`)
if (failed) process.exit(1)
