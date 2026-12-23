/**
 * "Import a Claude skill as a Ditto workflow".
 * Ditto scenes: the real simulator build (?demo, the workflows-docs account),
 * served on SIM_URL (default 127.0.0.1:3011). The import answers after a
 * short simSlow delay, so its "Importing…" state reads on screen.
 * GitHub scene: a local render in ./site (file://), all data fictional.
 *
 * usage: bun record.ts <work-dir>
 */
import { readFileSync } from "node:fs"
import { fileURLToPath, pathToFileURL } from "node:url"
import { dirname, resolve } from "node:path"
import { launch, newPage, openDittoChat, Scene, scrollTo, setCursor, SIM_URL, sleep } from "../../../../../packages/video-engine/src/record-lib"

const W = resolve(process.argv[2] ?? ".tmp/demo-video/import-skill")
const HERE = dirname(fileURLToPath(import.meta.url))
const SITE = pathToFileURL(resolve(HERE, "site")).href + "/"
const SKILL = readFileSync(resolve(HERE, "site/SKILL.md"), "utf8")
const GH_URL = "github.com/northwind-labs/agent-skills/blob/main/skills/weekly-report/SKILL.md"

const { browser, ctx, errors } = await launch()

// S1 — the skill on GitHub: copy the raw file
const gh = await newPage(ctx, errors, "github")
{
  await gh.goto(SITE + "github.html")
  await gh.evaluate((t) => (window as any).gh.load(t), SKILL)
  await sleep(1000)
  await setCursor(gh, 760, 560)
  const s = new Scene(W, "s1_github", gh)
  await s.start(GH_URL)
  await s.hold(1200)
  await s.moveTo({ x: 640, y: 380 }, 900)
  await s.hold(1600)
  await s.moveTo({ x: 700, y: 520 }, 800)
  await s.hold(1400)
  await s.click(gh.locator("#copy"), 900, 450)
  s.ev("success")
  await s.hold(1800)
  await s.stop()
}

// Ditto: open the account on a fresh chat; Settings is a click away.
const ditto = await newPage(ctx, errors, "ditto")
await openDittoChat(ditto, `${SIM_URL}/?demo&scenario=workflows-docs&simSlow=import-skill:2400`)
await setCursor(ditto, 1180, 640)
const panel = ditto.locator("[data-skill-import]")
const result = ditto.locator("[data-skill-import-result]")
// Just past the end of a line of text, so the cursor points at it without covering it.
const beside = async (loc: ReturnType<typeof ditto.locator>, dx = 36) => {
  await loc.first().scrollIntoViewIfNeeded()
  // The text's own box, not its block's full width.
  const b = await loc.first().evaluate((el) => {
    const r = document.createRange()
    r.selectNodeContents(el)
    const rect = r.getBoundingClientRect()
    return { x: rect.x, y: rect.y, width: rect.width, height: rect.height }
  })
  return { x: Math.min(b.x + b.width + dx, 1560), y: b.y + b.height / 2 + 6 }
}

// S2 — Workflows → New workflow → Import a skill
{
  const s = new Scene(W, "s2_new", ditto)
  await s.start("app.heyditto.ai")
  await s.hold(500)
  await s.click(ditto.getByRole("button", { name: "Settings", exact: true }), 750)
  await s.hold(700)
  await s.click(ditto.locator("#studio-settings-tab-workflows"), 650)
  await s.hold(900)
  await s.click(ditto.getByRole("button", { name: /New workflow/ }).first(), 700)
  await s.hold(600)
  await scrollTo(panel, "center")
  await s.hold(500)
  await s.click(ditto.getByRole("button", { name: "Import a skill" }), 700)
  await s.hold(300)
  await scrollTo(panel, "center")
  await s.hold(600)
  await s.stop()
}

// S3 — paste the skill, Import
{
  const s = new Scene(W, "s3_paste", ditto)
  await s.start("app.heyditto.ai")
  const box = ditto.getByPlaceholder("Paste the contents of the skill's SKILL.md here")
  await s.hold(300)
  await s.click(box, 650)
  await s.hold(350)
  s.ev("paste")
  await box.fill(SKILL)
  await s.hold(900)
  await s.click(ditto.getByRole("button", { name: "Import", exact: true }), 650)
  s.ev("send")
  await result.waitFor()
  s.ev("success")
  await s.hold(300)
  await s.stop()
}

// S4 — what Ditto made of it
{
  const s = new Scene(W, "s4_result", ditto)
  await s.start("app.heyditto.ai")
  await scrollTo(result, "center")
  await s.hold(900)
  await s.moveTo(await beside(result.locator("p").nth(1), 40), 900)
  await s.hold(5200)
  await s.moveTo(await beside(result.getByText(/were not imported/)), 900)
  await s.hold(4800)
  await s.moveTo(result.getByRole("button", { name: "Review it" }), 800)
  await s.hold(1200)
  await s.stop()
}

// S5 — review the draft, Create workflow
{
  const s = new Scene(W, "s5_review", ditto)
  await s.start("app.heyditto.ai")
  await s.click(result.getByRole("button", { name: "Review it" }), 400)
  await s.hold(1300)
  const create = ditto.getByRole("button", { name: "Create workflow" })
  await scrollTo(ditto.getByText("In a chat, as a conversation"), "center")
  await s.hold(900)
  await s.moveTo(await beside(ditto.getByText("In a chat, as a conversation"), 24), 800)
  await s.hold(1300)
  await s.click(create, 750)
  s.ev("success")
  await ditto.getByRole("button", { name: "Start in a chat" }).waitFor()
  await s.hold(200)
  await s.stop()
}

// S6 — the guide's page: the instructions as written
{
  const s = new Scene(W, "s6_page", ditto)
  await s.start("app.heyditto.ai")
  await s.hold(800)
  await s.moveTo(await beside(ditto.getByText("What Ditto follows")), 900)
  await s.hold(1600)
  await s.moveTo({ x: 760, y: 560 }, 900)
  await s.hold(1400)
  await s.stop()
}

// S7 — @ it in a chat; Ditto follows the guide
{
  await ditto.getByRole("button", { name: "Back to Chats" }).first().click()
  await sleep(800)
  await ditto.getByRole("button", { name: "Ditto actions for Ditto" }).click()
  await ditto.getByRole("menuitem", { name: "New chat" }).click()
  await sleep(1500)
  await setCursor(ditto, 1180, 640)
  const composer = ditto.getByTestId("chat-composer-textarea")
  const s = new Scene(W, "s7_chat", ditto)
  await s.start("app.heyditto.ai")
  await s.hold(600)
  await s.click(composer, 750)
  await s.hold(300)
  await s.type("@Week", 70, 130)
  await s.hold(1000)
  s.ev("click")
  await ditto.keyboard.press("Enter")
  await s.hold(700)
  s.ev("send")
  await ditto.keyboard.press("Enter")
  await ditto.locator("[data-workflow-guide]").waitFor()
  s.ev("card")
  await s.hold(2600)
  await s.click(composer, 600)
  await s.type("Moved billing to the new queue, and shipped SSO for Acme.", 25, 55)
  await s.hold(400)
  s.ev("send")
  await ditto.keyboard.press("Enter")
  await ditto.getByText("Is anything blocked or slipping?").waitFor()
  s.ev("answer")
  await s.hold(2600)
  await s.stop()
}

await browser.close()
if (errors.length) {
  console.error("page errors:\n" + errors.join("\n"))
  process.exit(1)
}
