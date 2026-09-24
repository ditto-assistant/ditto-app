#!/usr/bin/env bun
/**
 * Realtime smoke test against a deployed preview: sign in with a preview test
 * account, send one chat message, and confirm the reply streams back over the
 * agent-chat WebSocket. Exercises the socket delivery path end to end (ticket
 * mint, subscribe, per-frame authorization, stream.start … stream.done).
 *
 * Usage:
 *   PLAYWRIGHT_BASE_URL=https://<preview>.web.app \
 *   VITE_TEST_EMAIL=pr<N>-spark@preview-test.heyditto.ai \
 *   VITE_TEST_PASSWORD=<from the preview-test-accounts PR comment> \
 *   bun run test:preview-ws-smoke
 *
 * Optional: SMOKE_PROMPT (default below), SMOKE_TIMEOUT_MS (default 120000),
 * SMOKE_SCREENSHOT (path for a final screenshot), SMOKE_HOST_RESOLVER_RULES
 * (Chromium --host-resolver-rules, e.g. "MAP pr-N-api.heyditto.ai 104.21.71.156"
 * when a freshly created preview host has not reached the local resolver yet).
 * Prints one JSON line and exits non-zero when no streamed reply arrived.
 */
import { chromium, type Page } from "playwright"

const baseURL = process.env.PLAYWRIGHT_BASE_URL
const email = process.env.VITE_TEST_EMAIL
const password = process.env.VITE_TEST_PASSWORD
const prompt =
  process.env.SMOKE_PROMPT ??
  "Reply with exactly one short sentence confirming you can hear me."
const timeoutMs = Number(process.env.SMOKE_TIMEOUT_MS ?? "120000")

if (!baseURL || !email || !password) {
  console.error(
    "PLAYWRIGHT_BASE_URL, VITE_TEST_EMAIL and VITE_TEST_PASSWORD are required"
  )
  process.exit(2)
}

type WSStats = {
  sockets: number
  framesReceived: number
  frameTypes: Record<string, number>
  streamDone: boolean
}

const stats: WSStats = {
  sockets: 0,
  framesReceived: 0,
  frameTypes: {},
  streamDone: false,
}

/**
 * Close whatever modal greets the account after sign-in (Terms of Service,
 * What's New, onboarding): accept the ToS when it is the ToS, otherwise use the
 * dialog's Close button or Escape. Gives up after a few rounds so a stuck
 * overlay surfaces as the send failure it causes.
 */
async function dismissBlockingOverlays(page: Page): Promise<void> {
  // The greeting dialogs mount a beat after the composer; give them a moment
  // to appear so an early "no overlay" is not mistaken for a clear screen.
  await page
    .locator(
      '[data-slot="dialog-overlay"], #onboarding-combined-acknowledgement'
    )
    .first()
    .waitFor({ timeout: 4_000 })
    .catch(() => {})
  let clearChecks = 0
  for (let attempt = 0; attempt < 12; attempt += 1) {
    await acceptTermsIfShown(page)
    await completeOnboardingIfShown(page)
    const overlays = await page.locator('[data-slot="dialog-overlay"]').count()
    if (overlays === 0) {
      // Confirm twice: a dialog may be replacing another (consent → handle).
      if (++clearChecks >= 2) return
      await page.waitForTimeout(700)
      continue
    }
    clearChecks = 0
    const close = page.getByRole("button", {
      name: /^(Close|Dismiss|Got it|Continue|Skip|Not now|Maybe later)$/,
    })
    if (await close.count()) {
      await close
        .first()
        .click({ force: true, timeout: 2_000 })
        .catch(() => {})
    } else {
      await page.keyboard.press("Escape")
    }
    await page.waitForTimeout(500)
  }
}

/**
 * A brand-new account (every preview test account is one) is greeted by the
 * combined Terms + AI-processing acknowledgement; agree so the composer is
 * reachable. The optional "claim your handle" dialog that follows is closed by
 * dismissBlockingOverlays like any other modal.
 */
async function completeOnboardingIfShown(page: Page): Promise<void> {
  const consent = page.locator("#onboarding-combined-acknowledgement")
  if (!(await consent.count())) return
  if (!(await consent.isChecked())) await consent.check({ force: true })
  const agree = page.getByRole("button", { name: "Agree and Continue" })
  await agree.waitFor({ state: "visible", timeout: 5_000 })
  await page.waitForFunction(
    () =>
      !Array.from(document.querySelectorAll("button")).find(
        (b) => b.textContent?.trim() === "Agree and Continue" && b.disabled
      ),
    undefined,
    { timeout: 5_000 }
  )
  await agree.click()
  await page.waitForTimeout(1_000)
}

async function acceptTermsIfShown(page: Page): Promise<void> {
  const dialog = page
    .getByRole("alertdialog")
    .filter({ hasText: "Terms of Service" })
  if (!(await dialog.count())) return
  await page.evaluate(() => {
    const input = document.querySelector<HTMLInputElement>(
      "#tos-age-acknowledgement"
    )
    if (!input) return
    input.checked = true
    input.dispatchEvent(new Event("input", { bubbles: true }))
    input.dispatchEvent(new Event("change", { bubbles: true }))
  })
  const accept = page.getByRole("button", { name: "Accept" })
  await accept.waitFor({ state: "visible", timeout: 5_000 })
  await page.waitForFunction(
    () =>
      !Array.from(document.querySelectorAll("button")).find(
        (b) => b.textContent?.trim() === "Accept" && b.disabled
      ),
    undefined,
    { timeout: 5_000 }
  )
  await accept.evaluate((b) => (b as HTMLButtonElement).click())
  await page.waitForTimeout(500)
}

const resolverRules = process.env.SMOKE_HOST_RESOLVER_RULES
const browser = await chromium.launch({
  headless: true,
  args: resolverRules ? [`--host-resolver-rules=${resolverRules}`] : [],
})
const page = await browser.newPage({ viewport: { width: 1280, height: 900 } })
const started = Date.now()
let failure = ""

page.on("websocket", (ws) => {
  if (!ws.url().includes("/api/v5/agents/chat/ws")) return
  stats.sockets += 1
  ws.on("framereceived", (frame) => {
    stats.framesReceived += 1
    try {
      const parsed = JSON.parse(String(frame.payload)) as { type?: string }
      const type = parsed.type ?? "unknown"
      stats.frameTypes[type] = (stats.frameTypes[type] ?? 0) + 1
      if (type === "stream.done") stats.streamDone = true
    } catch {
      stats.frameTypes.unparsed = (stats.frameTypes.unparsed ?? 0) + 1
    }
  })
})

try {
  await page.goto(baseURL, { waitUntil: "networkidle" })
  await page.locator("#login-email").waitFor({ timeout: 30_000 })
  await page.fill("#login-email", email)
  await page.fill("#login-password", password)
  await page.locator('form button[type="submit"]').first().click()
  await page.locator("textarea").first().waitFor({ timeout: 60_000 })
  await dismissBlockingOverlays(page)

  const pairsBefore = await page.locator(".message-pair").count()
  // The composer is the textarea whose placeholder invites a message; other
  // textareas (settings, modals) may exist in the DOM.
  const composer = page
    .locator(
      'textarea[placeholder*="Message"], textarea[placeholder*="typing"]'
    )
    .first()
  await composer.waitFor({ timeout: 30_000 })
  await composer.click()
  await composer.pressSequentially(prompt, { delay: 5 })
  const send = page.locator('button[aria-label="Send message"]')
  if ((await send.count()) && (await send.first().isEnabled())) {
    await send.first().click()
  } else {
    await composer.press("Enter")
  }

  // A reply has streamed when a new message pair exists, the composer no
  // longer says Ditto is typing, and the socket carried a stream.done.
  await page.waitForFunction(
    (before) =>
      document.querySelectorAll(".message-pair").length > before &&
      !document.querySelector('textarea[placeholder*="typing"]'),
    pairsBefore,
    { timeout: timeoutMs }
  )
  const deadline = Date.now() + 10_000
  while (!stats.streamDone && Date.now() < deadline) {
    await page.waitForTimeout(250)
  }
  const lastPair = page.locator(".message-pair").last()
  const replyText = (await lastPair.innerText()).trim()
  if (!replyText) failure = "reply pair rendered without text"
  if (stats.framesReceived === 0)
    failure = "no frames received on the agent-chat websocket"
  if (process.env.SMOKE_SCREENSHOT) {
    await page.screenshot({
      path: process.env.SMOKE_SCREENSHOT,
      fullPage: false,
    })
  }
  console.log(
    JSON.stringify({
      ok: !failure,
      failure: failure || undefined,
      baseURL,
      elapsedMs: Date.now() - started,
      websocket: stats,
      replyPreview: replyText.slice(0, 160),
    })
  )
} catch (error) {
  // Diagnostics for the failure: what the composer looked like, and a
  // screenshot when one was requested.
  const diagnostics = await page
    .evaluate(() => ({
      textareas: Array.from(document.querySelectorAll("textarea")).map((t) => ({
        placeholder: t.placeholder,
        value: t.value.slice(0, 60),
      })),
      sendButtons: Array.from(document.querySelectorAll("button"))
        .filter((b) =>
          (b.getAttribute("aria-label") ?? "").toLowerCase().includes("send")
        )
        .map((b) => ({
          label: b.getAttribute("aria-label"),
          disabled: b.disabled,
        })),
      pairs: document.querySelectorAll(".message-pair").length,
    }))
    .catch(() => undefined)
  if (process.env.SMOKE_SCREENSHOT) {
    await page
      .screenshot({ path: process.env.SMOKE_SCREENSHOT })
      .catch(() => {})
  }
  console.log(
    JSON.stringify({
      ok: false,
      failure: error instanceof Error ? error.message : String(error),
      baseURL,
      elapsedMs: Date.now() - started,
      websocket: stats,
      diagnostics,
    })
  )
  failure = "error"
} finally {
  await browser.close()
}
process.exit(failure ? 1 : 0)
