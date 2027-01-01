/**
 * "Connect Google Workspace": Settings → Connectors → Google Workspace, the
 * bundle dialog with every service ticked, Google's per-service consent, and
 * Ditto answering from the calendar and inbox it was just given.
 *
 * Ditto scenes: the real simulator build on SIM_URL, as a brand-new account
 * (`?scenario=empty`) that skipped setup, with production's onboarding flags.
 * Setup (consent, Skip setup) happens before the first scene, off camera.
 * Google scene: a local render in ./site (file://), fictional account.
 *
 * The hosted sign-in cannot run in the simulator, so after the Google scene
 * the recorder completes the run the way the callback pages would: it records
 * the services connected (`__dittoSimulator.connectComposioApps`) and advances
 * the shared bundle run one service at a time.
 *
 * usage: SIM_URL=http://127.0.0.1:3011 bun record.ts <work-dir>
 */
import { dirname, resolve } from "node:path"
import { fileURLToPath, pathToFileURL } from "node:url"
import type { Page } from "playwright"
import { launch, newPage, Scene, setCursor, SIM_URL, sleep } from "../../../../../packages/video-engine/src/record-lib"

const W = resolve(process.argv[2] ?? ".tmp/demo-video/connect-google-workspace")
const SITE = pathToFileURL(resolve(dirname(fileURLToPath(import.meta.url)), "site")).href + "/"
const QUESTION = "What's on my calendar this week, and is there anything in my inbox I should prepare for it?"
const RUN_KEY = "apps:composio-bundle-run"

const { browser, ctx, errors } = await launch()
// Production's onboarding flags (all at 100%); memory facts is off for users.
await ctx.addInitScript(() => {
  try {
    sessionStorage.setItem(
      "ditto-simulator-flags",
      JSON.stringify({
        conversational_onboarding: true,
        inbox_first_setup: true,
        chat_onboarding: true,
        onboarding_guide: true,
        memory_encryption: true,
        memory_facts: false,
      })
    )
  } catch {}
})
const ditto = await newPage(ctx, errors, "ditto")
// The bundle opens Google's sign-in in a pop-up; the Google scene is filmed
// on its own page instead, so close the pop-up the app opens.
ctx.on("page", (p) => {
  void p.opener().then((opener) => {
    if (opener) void p.close().catch(() => {})
  })
})

// Off camera: agree, then skip setup, like someone who said no to Gmail.
await ditto.goto(`${SIM_URL}/?scenario=empty&terms=never`)
// This story asks its own question after connecting; keep the first-session
// Gmail reply (scenarios/firstSessionSetup.ts) out of Main.
await ditto.waitForFunction(() => !!(window as any).__dittoSimulator)
await ditto.evaluate(() => (window as any).__dittoSimulator.setAppConnectedReplies(false))
await ditto.getByTestId("consent-agree").click()
await ditto.getByTestId("setup-inbox").waitFor()
await sleep(600)
await ditto.getByTestId("header-skip-setup").click()
await ditto.getByTestId("chat-composer-textarea").waitFor()
await sleep(1500)
await setCursor(ditto, 1100, 600)

/** Advance the shared bundle run, as each Google callback page would. */
async function advanceRun(page: Page) {
  await page.evaluate((key) => {
    const raw = localStorage.getItem(key)
    if (!raw) return
    const run = JSON.parse(raw)
    if (run.status !== "running") return
    const slug = run.slugs[run.index]
    const index = run.index + 1
    const next = {
      ...run,
      connected: slug ? [...run.connected, slug] : run.connected,
      index,
      status: index >= run.slugs.length ? "done" : "running",
      updatedAt: Date.now(),
    }
    const value = JSON.stringify(next)
    localStorage.setItem(key, value)
    // Another window's write fires `storage` here; this one is the same page.
    window.dispatchEvent(new StorageEvent("storage", { key, newValue: value }))
  }, RUN_KEY)
}

// S1 — skipped Gmail during setup; open Settings
{
  const s = new Scene(W, "s1_open", ditto)
  await s.start("app.heyditto.ai")
  await s.hold(1600)
  await s.moveTo({ x: 900, y: 470 }, 800)
  await s.hold(900)
  await s.click(ditto.getByRole("button", { name: /settings/i }).last(), 900)
  await ditto.getByText("Connectors", { exact: true }).first().waitFor()
  s.ev("url", "app.heyditto.ai/settings/account")
  await s.hold(1200)
  await s.stop()
}

// S2 — Connectors → Google Workspace
{
  const s = new Scene(W, "s2_connectors", ditto)
  await s.start("app.heyditto.ai/settings/account")
  await s.hold(300)
  await s.click(ditto.getByText("Connectors", { exact: true }).first(), 750)
  s.ev("url", "app.heyditto.ai/settings/apps")
  await ditto.getByRole("button", { name: "Open Google", exact: true }).waitFor()
  await s.hold(900)
  const row = ditto.getByRole("button", { name: "Open Google", exact: true })
  await row.evaluate((el) => el.scrollIntoView({ block: "center", behavior: "smooth" }))
  await s.hold(1300)
  await s.moveTo(ditto.getByText("Gmail, Calendar, Drive, Docs, Sheets and more.").first(), 800)
  await s.hold(900)
  await s.click(row, 600)
  await ditto.getByRole("button", { name: /^Connect \d services?$/ }).waitFor()
  s.ev("card")
  await s.hold(900)
  await s.stop()
}

// S3 — every service starts ticked; untick one, connect the rest
{
  const s = new Scene(W, "s3_pick", ditto)
  await s.start("app.heyditto.ai/settings/apps")
  await s.hold(500)
  for (const name of ["Gmail", "Google Calendar", "Google Drive", "Google Docs"]) {
    await s.moveTo(ditto.getByRole("checkbox", { name: new RegExp(`^${name}`) }), 420)
    await s.hold(250)
  }
  await s.click(ditto.getByRole("checkbox", { name: /^Google Sheets/ }), 500)
  await s.hold(1400)
  await s.click(ditto.getByRole("button", { name: /^Connect 4 services$/ }), 800)
  s.ev("send")
  await ditto.getByText("Signing in…").first().waitFor()
  await s.hold(1500)
  await s.stop()
}

// S4 — Google: choose the account, then consent once per service
const google = await newPage(ctx, errors, "google")
{
  await google.goto(SITE + "google-signin.html")
  await sleep(900)
  await setCursor(google, 1100, 560)
  const s = new Scene(W, "s4_google", google)
  await s.start("accounts.google.com/v3/signin/accountchooser")
  await s.hold(900)
  await s.click(google.locator("#acct"), 800)
  s.ev("url", "accounts.google.com/signin/oauth/consent")
  await s.hold(1500)
  for (let i = 0; i < 4; i++) {
    await s.click(google.locator("#allow"), i === 0 ? 900 : 450)
    s.ev(i === 3 ? "success" : "click")
    await s.hold(i === 3 ? 1300 : 650)
  }
  await s.stop()
}

// S5 — back in Ditto: each service connects, the dialog closes
{
  await ditto.bringToFront()
  // Gmail's sign-in was minted by this page; the other three by the callbacks.
  await ditto.evaluate(() =>
    (window as any).__dittoSimulator.connectComposioApps(["gmail", "googlecalendar", "googledrive", "googledocs"])
  )
  const s = new Scene(W, "s5_connected", ditto)
  await s.start("app.heyditto.ai/settings/apps")
  await s.hold(700)
  for (let i = 0; i < 3; i++) {
    await advanceRun(ditto)
    s.ev("click")
    await s.hold(650)
  }
  await advanceRun(ditto)
  await ditto.getByText(/Connected 4 Google apps/).first().waitFor()
  s.ev("success")
  await s.hold(900)
  const row = ditto.getByRole("button", { name: "Open Google", exact: true })
  await row.evaluate((el) => el.scrollIntoView({ block: "center" }))
  await s.moveTo(row, 800)
  await s.hold(1800)
  await s.stop()
}

// S6 — ask about the week
{
  const s = new Scene(W, "s6_ask", ditto)
  await s.start("app.heyditto.ai/settings/apps")
  await s.hold(300)
  await s.click(ditto.getByText("Back to Chats").first(), 800)
  s.ev("url", "app.heyditto.ai")
  await ditto.getByTestId("chat-composer-textarea").waitFor()
  await s.hold(600)
  await s.click(ditto.getByTestId("chat-composer-textarea"), 700)
  await s.hold(200)
  await s.type(QUESTION, 22, 48)
  await s.hold(400)
  s.ev("send")
  await ditto.keyboard.press("Enter")
  await s.hold(600)
  await s.stop()
}

// S7 — Ditto reads the calendar and the inbox, and answers from both
{
  const s = new Scene(W, "s7_answer", ditto)
  await s.start("app.heyditto.ai")
  await ditto.getByText(/Q1 planning with Priya/).first().waitFor({ timeout: 20_000 })
  s.ev("answer")
  await ditto.getByText(/draft your comments for Priya/).first().waitFor({ timeout: 20_000 })
  await s.hold(900)
  await s.moveTo(ditto.getByText(/Q1 planning with Priya/).first(), 900)
  await s.hold(1500)
  await s.moveTo(ditto.getByText(/Kestrel Studio kickoff/).first(), 700)
  await s.hold(1500)
  await s.moveTo(ditto.getByText(/draft your comments for Priya/).first(), 700)
  await s.hold(2600)
  await s.stop()
}

if (errors.length) console.error("page errors:\n" + errors.join("\n"))
await browser.close()
