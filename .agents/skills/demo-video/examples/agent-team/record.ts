/**
 * Lifts the real UI for "One team of agents": a law firm with a Space per
 * client and a software company, both messaged from Claude and ChatGPT. The
 * two assistant windows are local renders (assistants.html); everything else
 * is the simulator's `agent-team-*` scenarios. All of it is made up.
 *
 * usage: bun record.ts <work-dir> [only-these-lifts...]
 */
import { chromium, type Page } from "playwright"
import { mkdirSync } from "node:fs"
import { resolve } from "node:path"
import { lift, LIFT_SCALE } from "../../../../../packages/video-engine/src/lift"

const [workArg, ...only] = process.argv.slice(2)
if (!workArg) throw new Error("usage: record.ts <work-dir>")
const work = resolve(workArg)
mkdirSync(work, { recursive: true })
const SIM = process.env.SIM_URL ?? "http://127.0.0.1:3011"

// Switched off for customers in production when this was made, so never shown.
const OFF = [
  "space_shared_mcp",
  "agent_direct_messaging",
  "space_mentions",
  "agent_group_chats",
  "shared_agents",
  "mcp_chat_platforms",
  "mcp_watches",
  "todo_boards",
]

const browser = await chromium.launch()

async function open(scenario: "law" | "software", path: string, width: number, ready: string, height = 1000): Promise<Page> {
  const c = await browser.newContext({
    viewport: { width, height },
    deviceScaleFactor: LIFT_SCALE,
    reducedMotion: "reduce",
  })
  c.setDefaultTimeout(20_000)
  await c.addInitScript(
    (off) => sessionStorage.setItem("ditto-simulator-flags", JSON.stringify(Object.fromEntries(off.map((k) => [k, false])))),
    OFF
  )
  const page = await c.newPage()
  await page.goto(`${SIM}${path}${path.includes("?") ? "&" : "?"}demo&scenario=agent-team-${scenario}&snapshotTheme=light`)
  await page.getByText(ready, { exact: true }).first().waitFor()
  await page.addStyleTag({
    content: '[data-testid="pixel-companion"], .chat-jump-latest { display: none !important }',
  })
  await page.waitForTimeout(1500)
  return page
}

/** Opens the agent's thread at phone width and lifts the labelled turn. */
async function thread(page: Page, name: string, answer: string) {
  await page.setViewportSize({ width: 430, height: 1000 })
  const label = page.getByText(/^Message from (Claude|ChatGPT)/).last()
  await label.click()
  const dialog = page.getByRole("dialog").filter({ hasText: answer })
  await dialog.waitFor()
  await page.waitForTimeout(1200)
  await lift(work, name, dialog, { radius: 26 })
}

const lifts: Record<string, () => Promise<void>> = {
  // The setup page's Claude and ChatGPT tiles.
  async tiles() {
    const page = await open("software", "/settings/ditto-mcp", 700, "Setup Instructions")
    for (const name of ["Claude", "ChatGPT"])
      await lift(work, name.toLowerCase(), page.getByRole("tab", { name, exact: true }).or(page.getByRole("button", { name, exact: true })).first())
  },
  async connectors() {
    const page = await open("software", "/settings/apps", 900, "Connectors")
    for (const name of ["Jira", "Slack"]) {
      const row = page
        .getByText(name, { exact: true })
        .first()
        .locator("xpath=ancestor::*[contains(@class, 'connection-row')][1]")
      await lift(work, name.toLowerCase(), row, { cropWidth: 340, radius: 18 })
    }
  },
  async server() {
    const page = await open("software", "/settings/mcp", 560, "Fernhollow Admin")
    const row = page.getByText("Fernhollow Admin", { exact: true }).locator("xpath=ancestor::*[.//button][1]")
    await lift(work, "server", row, { cropWidth: 270, radius: 18 })
  },
  async template() {
    const page = await open("law", "/settings/groups", 420, "New client", 1200)
    const row = page.getByTestId("space-template-row")
    await lift(work, "template", row, { radius: 18 })
    await row.click()
    const dialog = page.getByTestId("space-template-dialog")
    const form = dialog.locator("form")
    const field = dialog.getByLabel("New Space name")
    await field.fill("Harbor Bakery")
    await dialog.locator("select").selectOption({ label: "Quillmarsh Law" })
    await dialog.locator("select").blur()
    await page.waitForTimeout(600)
    await lift(work, "create", form, {
      parts: { name: field, create: form.getByRole("button", { name: "Create Space" }) },
      radius: 18,
    })
  },
  async spaces() {
    const page = await open("law", "/?graph=team/harbor", 1280, "Matter lead", 1400)
    await page.getByText("Harbor Bakery", { exact: true }).first().click()
    await page.waitForTimeout(900)
    const menu = page.getByRole("menu").or(page.getByRole("listbox")).or(page.getByRole("dialog")).last()
    for (const name of ["Harbor Bakery", "Okafor Estate", "Brightline Dental"])
      await lift(
        work,
        name.toLowerCase().replaceAll(" ", "-"),
        menu.getByText(name, { exact: true }).locator("xpath=ancestor::*[self::button or @role='menuitem' or @role='option' or @role='menuitemradio'][1]"),
        { cropWidth: 270, radius: 18 }
      )
  },
  async answer() {
    const page = await open("law", "/?graph=team/harbor", 1280, "Matter lead")
    await page.getByText("Matter lead", { exact: true }).first().click()
    await thread(page, "answer", "supplier contract")
  },
  async team() {
    const page = await open("software", "/", 1280, "Launch lead")
    for (const name of ["Launch lead", "Bug triage", "Code review", "Release notes", "Sales ops", "Customer success"])
      await lift(
        work,
        name.toLowerCase().replaceAll(" ", "-"),
        page.getByText(name, { exact: true }).first().locator("xpath=ancestor::*[self::a or self::button or @role='button' or self::li][1]"),
        { radius: 18 }
      )
  },
  async handoff() {
    const page = await open("software", "/", 1280, "Launch lead")
    await page.getByText("Launch lead", { exact: true }).first().click()
    await thread(page, "handoff", "Sales deck")
  },
  async assistants() {
    const c = await browser.newContext({ viewport: { width: 648, height: 1100 }, deviceScaleFactor: LIFT_SCALE })
    const page = await c.newPage()
    await page.goto(`file://${resolve(import.meta.dirname, "assistants.html")}`)
    for (const [id, parts] of [["claude", ["space", "agent", "answer"]], ["chatgpt", ["jira", "slack", "memory", "answer"]]] as const) {
      const el = page.locator(`#${id}`)
      await lift(work, `ask-${id}`, el, {
        parts: Object.fromEntries(parts.map((p) => [p, el.locator(`[data-part=${p}]`)])),
      })
    }
  },
}

const names = only.length ? only : Object.keys(lifts)
const results = await Promise.allSettled(names.map((n) => lifts[n]!()))
await browser.close()
results.forEach((r, i) => console.log(names[i], r.status === "fulfilled" ? "ok" : String(r.reason).slice(0, 400)))
if (results.some((r) => r.status === "rejected")) process.exit(1)
