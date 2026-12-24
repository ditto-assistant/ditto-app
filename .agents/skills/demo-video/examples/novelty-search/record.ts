/**
 * "Novelty Search in one Space": subscribe to the public
 * @heydittoai/novelty-search Space, then ask Ditto about episode 100.
 * Real simulator build on SIM_URL, ?demo&scenario=novelty-search
 * (src/simulator/scenarios/noveltySearch.ts).
 *
 * usage: bun record.ts <work-dir>
 */
import { resolve } from "node:path"
import { launch, newPage, Scene, scrollTo, setCursor, SIM_URL, sleep } from "../../../../../packages/video-engine/src/record-lib"

const W = resolve(process.argv[2] ?? ".tmp/demo-video/novelty-search")
const HANDLE = "@heydittoai/novelty-search"
const QUESTION = "What did Const say about the liquidity burn on episode 100?"

const { browser, ctx, errors } = await launch()
const page = await newPage(ctx, errors, "maya")
await page.goto(`${SIM_URL}/?demo&scenario=novelty-search`)
await page.getByText("What's on your mind?").waitFor({ timeout: 30_000 })
await sleep(1200)
// The floating Pixel companion would sit over the composer.
await page.getByRole("button", { name: "Hide Pixel" }).click().catch(() => {})
await sleep(600)
await page.getByRole("button", { name: "Dismiss" }).first().click().catch(() => {})
await sleep(6000)
await setCursor(page, 1180, 640)

// S1: Settings -> Spaces & sharing -> subscribe
{
  const s = new Scene(W, "s1_subscribe", page)
  await s.start("app.heyditto.ai")
  await s.hold(400)
  await s.click(page.getByRole("button", { name: "Account menu for Maya Rivera" }), 650)
  await s.hold(300)
  await s.click(page.getByRole("menuitem", { name: /Settings/ }).first(), 550)
  s.ev("url", "app.heyditto.ai/settings/account")
  await s.hold(500)
  await s.click(page.getByText("Spaces & sharing", { exact: true }).first(), 600)
  s.ev("url", "app.heyditto.ai/settings/groups")
  const panel = page.locator('section[aria-labelledby="kg-subscribe-heading"]')
  const field = panel.getByLabel("Space handle to subscribe to").first()
  await field.waitFor()
  await sleep(300)
  await scrollTo(page.getByRole("heading", { name: "Subscribe to a Space" }), "center")
  await s.hold(300)
  await s.click(field, 600)
  await s.type(HANDLE, 45, 80)
  await s.hold(250)
  await s.click(panel.getByRole("button", { name: "Subscribe" }), 550)
  await page.getByRole("list", { name: "Subscribed Spaces" }).getByText("Novelty Search").first().waitFor({ timeout: 15_000 })
  s.ev("success")
  await s.hold(1800)
  await s.stop()
}

// Back to a fresh Main Ditto chat.
await page.getByRole("button", { name: /^Back to/ }).first().click()
await sleep(1000)
await page.getByText("Research agent", { exact: true }).click()
const composer = page.getByTestId("chat-composer-textarea")
await composer.waitFor()
await sleep(1500)
await setCursor(page, 1180, 640)

// S2: ask about episode 100
{
  const s = new Scene(W, "s2_ask", page)
  await s.start("app.heyditto.ai")
  await s.hold(500)
  await s.click(composer, 600)
  await s.hold(150)
  await s.type(QUESTION, 30, 60)
  await s.hold(300)
  s.ev("send")
  await page.keyboard.press("Enter")
  const done = page.locator("main").getByText("@heydittoai/novelty-search", { exact: false }).last()
  await done.waitFor({ timeout: 30_000 })
  s.ev("answer")
  const box = await done.boundingBox()
  await s.moveTo({ x: 1420, y: (box?.y ?? 300) - 40 }, 900)
  await s.hold(3500)
  await s.stop()
}

await browser.close()
if (errors.length) {
  console.error("page errors:\n" + errors.join("\n"))
  process.exit(1)
}
