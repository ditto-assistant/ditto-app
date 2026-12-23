/**
 * "Your first session with Ditto": a brand-new account is set up in Ditto's
 * chat. The consent card, the inbox question, Gmail connected inline, the
 * optional memory encryption card, then Ditto's first pass over the inbox.
 *
 * All Ditto: the real simulator build on the completely empty account
 * (`?scenario=empty&terms=never`), with the onboarding flags that are on in
 * production forced on (the simulator seeds them off). Ditto's messages in
 * Main come from src/simulator/scenarios/firstSessionSetup.ts, which mirrors
 * the backend's scripted setup cards and its reply to a new Gmail connection.
 *
 * usage: SIM_URL=http://127.0.0.1:3011 bun record.ts <work-dir>
 */
import { readFileSync } from "node:fs"
import { resolve } from "node:path"
import { launch, newPage, Scene, setCursor, SIM_URL, sleep } from "../../../../../packages/video-engine/src/record-lib"

const W = resolve(process.argv[2] ?? ".tmp/demo-video/onboarding-first-session")
const SIM = `${SIM_URL}/?scenario=empty&terms=never`

const { browser, ctx, errors } = await launch()
// Production flag state for setup (Backroom list_feature_flags, 2026-12-09):
// conversational onboarding, inbox-first setup, the onboarding guide and
// memory encryption are on for everyone; memory_facts is off.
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
// The connect tiles load Composio's app icon from the API host, which the
// recorder never reaches; serve the app's own bundled Google marks instead.
// Repository-root paths, resolved from this script so any working directory works.
const REPO = resolve(import.meta.dir, "../../../../..")
const ICONS: Record<string, string> = {
  gmail: "src/components/apps/google-icons/gmail.svg",
  googlecalendar: "src/components/apps/google-icons/google-calendar.svg",
}
await ctx.route(/\/api\/v2\/composio\/apps\/([^/]+)\/icon/, (route) => {
  const slug = decodeURIComponent(route.request().url().match(/\/apps\/([^/]+)\/icon/)?.[1] ?? "")
  const file = ICONS[slug]
  if (!file) return route.abort()
  return route.fulfill({ contentType: "image/svg+xml", body: readFileSync(resolve(REPO, file)) })
})
const ditto = await newPage(ctx, errors, "ditto")
// The Gmail sign-in opens a pop-out, never on camera (only this page is
// recorded). The app treats a pop-out closed early as a cancelled sign-in, so
// it stays open until the connection lands.
const popouts: import("playwright").Page[] = []
ctx.on("page", (p) => {
  if (p !== ditto) popouts.push(p)
})
await ditto.goto(SIM)
await ditto.getByTestId("consent-card").waitFor({ timeout: 30_000 })
await ditto.evaluate(() => {
  const hide = () =>
    document.querySelectorAll("button").forEach((b) => {
      if (b.textContent?.trim() === "Jump to latest") (b as HTMLElement).style.visibility = "hidden"
    })
  new MutationObserver(hide).observe(document.body, { subtree: true, childList: true })
  hide()
})
await sleep(1200)
await setCursor(ditto, 1180, 640)

// S1 — a new account opens in Ditto's chat: hello, and one quick yes
{
  const s = new Scene(W, "s1_hello", ditto)
  await s.start("app.heyditto.ai")
  await s.hold(2200)
  await s.moveTo(ditto.getByTestId("consent-card"), 900)
  await s.hold(1600)
  await s.click(ditto.getByTestId("consent-agree"), 800)
  await ditto.getByTestId("setup-inbox").waitFor()
  s.ev("message")
  await s.hold(900)
  await s.stop()
}

// S2 — "Can I help with your email or calendar?" Connect Gmail inline
{
  const s = new Scene(W, "s2_inbox", ditto)
  await s.start("app.heyditto.ai")
  await s.hold(600)
  await s.moveTo(ditto.getByTestId("setup-inbox-what"), 900)
  await s.hold(2200)
  const gmailConnect = ditto
    .getByTestId("setup-inbox")
    .getByRole("button", { name: /Connect/ })
    .first()
  await s.click(gmailConnect, 800)
  // The setup chat moves into Main as it answers; the same line is drawn
  // there by the persisted setup transcript.
  await ditto.getByText(/Gmail is connected\. Scanning your recent inbox/).first().waitFor({ timeout: 20_000 })
  s.ev("success")
  for (const p of popouts.splice(0)) void p.close().catch(() => {})
  await s.hold(4400)
  await s.stop()
}

// S3 — the optional encryption card; skip it for now
{
  const s = new Scene(W, "s3_encrypt", ditto)
  await s.start("app.heyditto.ai")
  const skip = ditto.getByRole("button", { name: "Skip for now" }).first()
  await skip.waitFor({ timeout: 20_000 })
  s.ev("card")
  await s.hold(1800)
  await s.moveTo(ditto.getByRole("button", { name: "Set up encryption" }).first(), 900)
  await s.hold(1800)
  await s.click(skip, 700)
  await s.hold(2000)
  await s.stop()
}

// Off camera: the simulated first inbox pass finishes; the live socket of the
// real app is a conversation refetch here.
const inboxReply = ditto.getByText(/Three things in your inbox need you/)
for (let i = 0; i < 20 && !(await inboxReply.isVisible().catch(() => false)); i++) {
  await ditto.evaluate(() => (window as any).__dittoSimulator?.refetchConversations?.())
  await sleep(1000)
}
await inboxReply.waitFor({ timeout: 10_000 })
await sleep(600)

// S4 — Ditto's first pass over the inbox: what needs you this week
{
  const s = new Scene(W, "s4_findings", ditto)
  await s.start("app.heyditto.ai")
  s.ev("answer")
  await s.hold(900)
  await s.moveTo(ditto.getByText(/Harbor & Pine wants the revised proposal/).first(), 900)
  await s.hold(1600)
  await s.moveTo(ditto.getByText(/Sam asked to move/).first(), 800)
  await s.hold(1500)
  await s.moveTo(ditto.getByText(/studio insurance renews/).first(), 800)
  await s.hold(1500)
  await s.stop()
}

// S5 — and one next step that needs you
{
  const s = new Scene(W, "s5_next", ditto)
  await s.start("app.heyditto.ai")
  await s.hold(300)
  await s.moveTo(ditto.getByText(/Most useful next step/).first(), 900)
  await s.hold(2600)
  await s.moveTo(ditto.getByTestId("chat-composer-textarea"), 900)
  await s.hold(1800)
  await s.stop()
}

await browser.close()
if (errors.length) {
  console.error("page errors:\n" + errors.join("\n"))
  process.exit(1)
}
