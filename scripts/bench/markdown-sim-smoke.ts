/**
 * DITTO-3034: stream scripted replies through the real chat feed of a
 * simulator build with each markdown engine, and record what landed.
 *
 *   bun run build:simulator
 *   SIMULATOR_READY_FILE=/tmp/sim.json SIMULATOR_PORT=4321 \
 *     bun scripts/tests/start-simulator-preview.ts &
 *   SIMULATOR_URL=http://127.0.0.1:4321/ bun scripts/bench/markdown-sim-smoke.ts [out]
 *
 * Per engine and script: a mid-stream and a final screenshot of the reply,
 * the renderer that drew it (Words roots vs marked containers), its code
 * blocks, tables and KaTeX formulas, page errors, and any #main-content
 * regression the dev guard logs.
 */
import { mkdirSync, writeFileSync } from "node:fs"
import { join, resolve } from "node:path"
import { chromium } from "playwright"

const simulatorURL = process.env.SIMULATOR_URL ?? "http://127.0.0.1:4321/"
const out = resolve(process.argv[2] ?? ".tmp/markdown-sim-smoke")
mkdirSync(out, { recursive: true })

const scripts = ["markdown", "code-heavy", "huge"]
const browser = await chromium.launch({ channel: "chromium" })
const report: Record<string, unknown> = {}

for (const engine of ["marked", "words"]) {
  const context = await browser.newContext({
    viewport: { width: 1100, height: 900 },
    colorScheme: "dark",
  })
  const page = await context.newPage()
  const problems: string[] = []
  page.on("pageerror", (error) => problems.push(`pageerror: ${error.message}`))
  page.on("console", (message) => {
    const text = message.text()
    if (text.includes("[REGRESSION]") || text.includes("[markdown]"))
      problems.push(`console: ${text.slice(0, 300)}`)
  })
  await page.addInitScript((value) => {
    localStorage.setItem("ditto-simulator-email", `md-${value}@heyditto.ai`)
    localStorage.setItem("ditto.markdownEngine", value)
  }, engine)
  await page.goto(`${simulatorURL}?markdownEngine=${engine}`, {
    waitUntil: "commit",
    timeout: 30_000,
  })
  await page.waitForFunction(
    () =>
      !!(window as { __dittoSimulator?: unknown }).__dittoSimulator &&
      !!document.querySelector("#main-content"),
    undefined,
    { timeout: 60_000 }
  )
  for (let attempt = 0; attempt < 4; attempt += 1) {
    if ((await page.locator('[data-slot="dialog-overlay"]').count()) === 0)
      break
    const close = page.getByRole("button", { name: "Close" })
    if (await close.count()) await close.first().click({ force: true })
    else await page.keyboard.press("Escape")
    await page.waitForTimeout(200)
  }

  // Home has its own ask box (it arranges panels); the chat composer is
  // behind "Open a full chat".
  const open = page.getByRole("button", { name: "Open a full chat" }).first()
  await open.waitFor({ state: "visible", timeout: 30_000 })
  await open.click()

  const results: Record<string, unknown> = {}
  for (const script of scripts) {
    const composer = page.getByPlaceholder("Message Ditto")
    await composer.waitFor({ state: "visible", timeout: 30_000 })
    await composer.fill(`sim:${script} show me`)
    const started = Date.now()
    await page
      .locator('button[aria-label="Send message"]')
      .click({ force: true })
    // The feed is column-reverse, so find the reply by its turn key (stable
    // from the first draw through "final") rather than by DOM position.
    const key = await page.waitForFunction(
      () =>
        document
          .querySelector(
            '[data-turn-phase="pending"],[data-turn-phase="streaming"]'
          )
          ?.getAttribute("data-turn-key") ?? false,
      undefined,
      { timeout: 30_000 }
    )
    const turnKey = (await key.jsonValue()) as string
    const reply = page.locator(`[data-turn-key="${turnKey}"]`)
    // Mid-stream: the reply's markdown exists and is still growing.
    await page.waitForTimeout(1500)
    await reply
      .screenshot({ path: join(out, `${engine}-${script}-mid.png`) })
      .catch(() => undefined)
    await page.waitForFunction(
      (turn) =>
        document
          .querySelector(`[data-turn-key="${turn}"]`)
          ?.getAttribute("data-turn-phase") === "final",
      turnKey,
      { timeout: 180_000 }
    )
    await page.waitForTimeout(800)
    await reply.screenshot({ path: join(out, `${engine}-${script}-final.png`) })
    results[script] = {
      streamedMs: Date.now() - started,
      ...(await reply.evaluate((row) => {
        // The last markdown container in the turn is the assistant's reply;
        // the first is the prompt.
        const containers = row.querySelectorAll(".markdown-content")
        const answer = containers[containers.length - 1]
        return {
          wordsRoots: row.querySelectorAll('[data-markdown="root"]').length,
          markdownContainers: containers.length,
          answerIsWords: answer?.getAttribute("data-markdown") === "root",
          codeBlocks: row.querySelectorAll(".code-block-wrapper").length,
          copyButtons: row.querySelectorAll(".copy-button").length,
          tables: row.querySelectorAll(".markdown-content table").length,
          listItems: answer?.querySelectorAll("li").length ?? 0,
          headings: answer?.querySelectorAll("h1,h2,h3,h4").length ?? 0,
          katex: row.querySelectorAll(".katex").length,
          answerChars: (answer?.textContent ?? "").length,
        }
      })),
    }
  }
  report[engine] = { results, problems }
  await context.close()
}

await browser.close()
writeFileSync(join(out, "sim-smoke.json"), JSON.stringify(report, null, 2))
console.log(JSON.stringify(report, null, 2))
