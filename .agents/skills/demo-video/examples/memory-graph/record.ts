/**
 * "See everything your AI remembers": Library → Memories as a topic graph,
 * a subject's memories, the original question and answer, and deleting an
 * outdated one. All Ditto: the real simulator build in `?demo` mode, whose
 * memory graph is one fictional person (src/simulator/demoMemoryPersona.ts).
 *
 * About you (memory_facts) is turned off, as it is for users today.
 *
 * usage: SIM_URL=http://127.0.0.1:3011 bun record.ts <work-dir>
 */
import { resolve } from "node:path"
import type { Page } from "playwright"
import { launch, newPage, openDittoChat, Scene, setCursor, SIM_URL, sleep } from "../../../../../packages/video-engine/src/record-lib"

const W = resolve(process.argv[2] ?? ".tmp/demo-video/memory-graph")
const SIM = `${SIM_URL}/?demo`

const { browser, ctx, errors } = await launch()
// Flags users have off stay off in the video (simulatorFlags.ts reads this).
await ctx.addInitScript(() => {
  try {
    sessionStorage.setItem("ditto-simulator-flags", JSON.stringify({ memory_facts: false }))
  } catch {}
})
const ditto = await newPage(ctx, errors, "ditto")
await openDittoChat(ditto, SIM)
await setCursor(ditto, 1180, 640)

// The map is a canvas: hover, drag and wheel need the real mouse as well as
// the drawn cursor.
async function glide(s: Scene, page: Page, x: number, y: number, ms = 650) {
  await s.moveTo({ x, y }, ms)
  await page.mouse.move(x, y)
}
async function drag(s: Scene, page: Page, from: [number, number], to: [number, number], ms = 900) {
  await glide(s, page, from[0], from[1])
  await sleep(150)
  await page.mouse.down()
  const steps = Math.round(ms / 16)
  for (let i = 1; i <= steps; i++) {
    const k = i / steps
    const e = k < 0.5 ? 2 * k * k : 1 - Math.pow(-2 * k + 2, 2) / 2
    const x = from[0] + (to[0] - from[0]) * e
    const y = from[1] + (to[1] - from[1]) * e
    await page.mouse.move(x, y)
    await setCursor(page, x, y)
    await sleep(16)
  }
  // Hold still before release so the map keeps no inertia.
  await sleep(300)
  await page.mouse.up()
}

const composer = () => ditto.getByTestId("chat-composer-textarea")
const replies = () => ditto.getByText(/^(Quite a bit!|Got it, I'll remember)/)

// S1 — ask Ditto
{
  const s = new Scene(W, "s1_ask", ditto)
  await s.start("app.heyditto.ai")
  await s.hold(900)
  await s.click(composer(), 800)
  await s.hold(250)
  await s.type("Hey, what do you actually know about me?")
  await s.hold(400)
  s.ev("send")
  await ditto.keyboard.press("Enter")
  await s.hold(700)
  await s.stop()
}

// S2 — the answer, with the memories it recalled
{
  const s = new Scene(W, "s2_answer", ditto)
  await s.start("app.heyditto.ai")
  await ditto.getByText("Remembered").first().waitFor()
  s.ev("card")
  await replies().first().waitFor()
  s.ev("answer")
  await s.hold(1800)
  await s.moveTo(ditto.getByText(/We just moved to Austin/).first(), 900)
  await s.hold(1400)
  await s.moveTo(ditto.getByText(/living in Austin/).first(), 700)
  await s.hold(2600)
  await s.stop()
}

// S3 — Library → Memories: topics, then search one
{
  const s = new Scene(W, "s3_topics", ditto)
  await s.start("app.heyditto.ai")
  await s.hold(400)
  await s.click(ditto.getByRole("button", { name: /Apps, code and tools/ }), 800)
  await s.hold(700)
  await s.click(ditto.getByText("Memory", { exact: true }).last(), 650)
  s.ev("url", "app.heyditto.ai/files/memories")
  await ditto.getByRole("button", { name: /Explore Marathon Training/ }).waitFor()
  await s.hold(1600)
  await s.moveTo({ x: 1040, y: 360 }, 900)
  await s.hold(700)
  const search = ditto.getByLabel("Find a memory topic")
  await s.click(search, 700)
  await s.hold(250)
  await s.type("marathon", 70, 120)
  await s.hold(900)
  await s.click(ditto.getByRole("button", { name: /Explore Marathon Training/ }), 750)
  await s.hold(1500)
  await s.stop()
}

// S4 — the subject graph: hover, pan, zoom, find Austin
{
  const s = new Scene(W, "s4_graph", ditto)
  await s.start("app.heyditto.ai/files/memories")
  await sleep(2200)
  await glide(s, ditto, 1000, 620, 900)
  await s.hold(1300)
  await glide(s, ditto, 900, 470, 700)
  await s.hold(500)
  // Pan: the drag moves every node by the same (-120, -60).
  await drag(s, ditto, [800, 600], [680, 540])
  await s.hold(500)
  // Zoom on Austin; the wheel zooms around the pointer, so it stays put.
  await glide(s, ditto, 1058, 668, 900)
  await s.hold(300)
  await ditto.mouse.wheel(0, -80)
  await s.hold(1600)
  await s.stop()
}

// S5 — Austin: its memories, then the original question and answer
{
  const s = new Scene(W, "s5_source", ditto)
  await s.start("app.heyditto.ai/files/memories")
  await s.hold(200)
  await ditto.evaluate(() => (window as any).__cur.press())
  s.ev("click")
  await ditto.mouse.click(1058, 668)
  const panel = ditto.getByRole("complementary", { name: "Subject details" })
  await panel.getByRole("heading", { name: "Austin" }).waitFor({ timeout: 5000 })
  await s.hold(1500)
  await s.click(ditto.getByRole("button", { name: /View full subject/ }), 800)
  const memoryCard = ditto.getByRole("button", { name: /View memory: Long-run route near home/ })
  await memoryCard.waitFor()
  await s.hold(1400)
  await s.click(memoryCard, 800)
  await ditto.locator("#modal-root").getByText(/Welcome to Austin!/).waitFor()
  s.ev("card")
  await s.hold(2600)
  await s.stop()
}

// S6 — delete it
{
  const s = new Scene(W, "s6_delete", ditto)
  await s.start("app.heyditto.ai/files/memories")
  await s.hold(300)
  await s.click(ditto.getByRole("button", { name: "More actions" }).last(), 750)
  await s.hold(500)
  await s.click(ditto.getByRole("menuitem", { name: /Delete/ }), 650)
  await s.hold(900)
  await s.click(ditto.getByRole("button", { name: /^Delete/ }).last(), 700)
  await ditto.getByText(/Memory deleted/).waitFor()
  s.ev("success")
  await s.hold(2400)
  await s.stop()
}

// Off camera: close the memory and go back to the chat.
await ditto.getByRole("button", { name: "Close", exact: true }).first().click()
await sleep(500)
await ditto.getByText("Back to agents").click()
await composer().waitFor()
await sleep(1200)
await setCursor(ditto, 1180, 640)

// S7 — tell Ditto, ask again
{
  const s = new Scene(W, "s7_payoff", ditto)
  await s.start("app.heyditto.ai")
  await s.hold(500)
  await s.click(composer(), 700)
  await s.hold(200)
  await s.type("I moved to Denver in September. So what do you know about me now?", 30, 70)
  await s.hold(350)
  s.ev("send")
  await ditto.keyboard.press("Enter")
  await replies().nth(1).waitFor()
  s.ev("answer")
  await s.hold(1500)
  await s.moveTo(ditto.getByText(/living in Denver/).first(), 900)
  await s.hold(2600)
  await s.stop()
}

await browser.close()
if (errors.length) {
  console.error("page errors:\n" + errors.join("\n"))
  process.exit(1)
}
