/**
 * "Workflows as code": a workflow kept in a repo as TOML and TypeScript,
 * typechecked with tsc, applied with `heyditto workflows apply`, then run in
 * the Ditto app and updated in place.
 *
 * Editor and terminal: a local render (./site/editor.html) of the fictional
 * repo in ./repo, which is the docs quickstart (landing-astro
 * src/content/docs/workflows-as-code.md) as written. Terminal output is what
 * the real tools print: tsc's error for the typo, and the CLI's apply lines
 * (formatWorkflowPlan in @heyditto/cli) around the backend's apply_workflow
 * result. apply-v1.json / apply-v2.json are the arguments @heyditto/cli
 * builds from ./repo before and after the one-line edit.
 *
 * Ditto: the real simulator build on SIM_URL (default 127.0.0.1:3011), on the workflows-docs
 * account. The CLI writes to the backend, not the app, so the recorder makes
 * that write with `__dittoSimulator.applyWorkflow` (src/simulator/
 * workflowApply.ts) at the moment the terminal prints it, and the app shows
 * whatever that returns.
 *
 * usage: bun record.ts <work-dir>
 */
import { readFileSync } from "node:fs"
import { dirname, resolve } from "node:path"
import { fileURLToPath, pathToFileURL } from "node:url"
import type { Page } from "playwright"
import { launch, newPage, openDittoChat, Scene, setCursor, SIM_URL, sleep } from "../../../../../packages/video-engine/src/record-lib"

const W = resolve(process.argv[2] ?? ".tmp/demo-video/workflows-as-code")
const HERE = dirname(fileURLToPath(import.meta.url))
const SITE = pathToFileURL(resolve(HERE, "site")).href + "/"
const SIM = `${SIM_URL}/?demo&scenario=workflows-docs`

const TOML = ".ditto/workflows/weekly-topic-watch.toml"
const GATHER = ".ditto/workflows/weekly-topic-watch/gather.ts"
const FILES = [TOML, GATHER, ".ditto/workflows/weekly-topic-watch/deliver.ts", ".ditto/workflows/tsconfig.json", ".ditto/workflows/ditto-tools.d.ts", ".ditto/prompts/weekly-topic-watch.md"]
const files: Record<string, string> = Object.fromEntries(FILES.map((p) => [p, readFileSync(resolve(HERE, "repo", p), "utf8")]))
// The take starts with the typo tsc is about to catch (line 12, column 5).
const TYPO_FROM = '    queries: ["AI agent workflows'
if (!files[GATHER].includes(TYPO_FROM)) throw new Error("gather.ts changed: update the typo")
files[GATHER] = files[GATHER].replace(TYPO_FROM, '    query: ["AI agent workflows')

// A made-up workflow id for the link the CLI prints (the backend's
// workflowPageURL: /ai/workflows?r=<id>).
const LINK = "https://app.heyditto.ai/ai/workflows?r=7c1e4b92-5d3a-4f08-9b6e-2a8d1f0c3e57"
const APPLY = `heyditto workflows apply ${TOML}`

// What each step returns when the workflow runs in the simulator: the shapes
// gather.ts, the prompt and deliver.ts produce. Fictional results.
const BRIEF_TITLE = "Agent workflows: three releases worth a look"
const OUTPUTS: Record<string, unknown> = {
  gather: {
    memories: [
      { summary: "Tracking: agent workflow tooling and scheduled automations", date: "Nov 30" },
      { summary: "Open question: how to keep model spend low on scheduled jobs", date: "Dec 2" },
    ],
    web: [
      { title: "Release notes: workflow engine 4.2", url: "https://example.com/releases/4-2" },
      { title: "Typed tool calls for agent scripts", url: "https://example.org/blog/typed-tools" },
    ],
  },
  summarize: JSON.stringify({
    title: BRIEF_TITLE,
    summary:
      "- Workflow engine 4.2 adds retries per step (example.com/releases/4-2)\n- Typed tool calls are landing in more agent SDKs (example.org/blog/typed-tools)\n- Nothing new yet on keeping model spend low; still watching",
  }),
  deliver: { delivered: true, title: BRIEF_TITLE },
}

type ApplyArgs = { slug: string; name: string; description?: string; schedule?: { cron: string; timezone?: string }; steps: Record<string, any>[] }
const definition = (file: string) => {
  const a: ApplyArgs = JSON.parse(readFileSync(resolve(HERE, file), "utf8"))
  return {
    slug: a.slug, name: a.name, description: a.description, schedule: a.schedule ?? null,
    steps: a.steps.map((s) => ({
      key: s.key, name: s.name, kind: s.kind, goal: s.goal, script: s.script,
      allowedTools: s.allowed_tools, autoApproveTools: s.auto_approve_tools,
      timeoutSeconds: s.timeout_seconds, maxToolCalls: s.max_tool_calls, maxTurns: s.max_turns, budgetMillicents: s.budget_millicents,
      output: OUTPUTS[s.key],
    })),
  }
}
const V1 = definition("apply-v1.json"), V2 = definition("apply-v2.json")

const { browser, ctx, errors } = await launch()

// Ditto first, kept open in the background on Settings -> Workflows.
const ditto = await newPage(ctx, errors, "ditto")
await openDittoChat(ditto, SIM)
await ditto.evaluate(() => (window as any).__dittoSimulator.openSettingsTab("workflows"))
await ditto.getByText("Morning brief").first().waitFor()
const applyInDitto = async (def: unknown) => {
  const r = await ditto.evaluate((d) => (window as any).__dittoSimulator.applyWorkflow(d), def)
  return r as { action: string; changes: string[] }
}

// ---------------------------------------------------------------- editor helpers
const ed = await newPage(ctx, errors, "editor")
await ed.goto(SITE + "editor.html")
// The editor caches its glyph width on first measure (charW in editor.html),
// so the web fonts must be in before any pos/caret/squiggle call. Request
// them explicitly (unused faces load lazily), then wait for every load.
await ed.evaluate(async () => {
  await Promise.all([document.fonts.load('13px "JetBrains Mono"'), document.fonts.load('500 13px "JetBrains Mono"'), document.fonts.load("13px Inter")])
  await document.fonts.ready
})
await sleep(600)
await ed.evaluate((f) => (window as any).ed.load(f), files)
await ed.evaluate((p) => (window as any).ed.open(p), TOML)
await setCursor(ed, 1150, 620)
const E = (fn: string, ...args: unknown[]) => ed.evaluate(([fn, args]) => (window as any).ed[fn](...(args as unknown[])), [fn, args] as const)
const T = (fn: string, ...args: unknown[]) => ed.evaluate(([fn, args]) => (window as any).term[fn](...(args as unknown[])), [fn, args] as const)
const at = async (line: number, col: number) => (await E("pos", line, col)) as { x: number; y: number }
async function clickAt(s: Scene, p: Page, pt: { x: number; y: number }, ms = 600) {
  await s.moveTo(pt, ms)
  await sleep(120)
  await p.evaluate(() => (window as any).__cur.press())
  s.ev("click")
}
async function typeTerm(s: Scene, text: string, min = 22, max = 48) {
  for (const ch of text) {
    await T("type", ch)
    s.ev("key", ch)
    await sleep(min + Math.random() * (max - min))
  }
}
async function run(s: Scene, cmd: string, min?: number, max?: number) {
  await T("prompt")
  await s.hold(250)
  await typeTerm(s, cmd, min, max)
  await s.hold(300)
  s.ev("key")
  await T("enter")
}
// CLI output, as formatWorkflowPlan and the apply action write it.
const plan = (action: string, changes: string[], dry = false) => [
  `workflow weekly-topic-watch -&gt; personal: ${action}${dry && action !== "unchanged" ? " (dry run)" : ""}`,
  ...(changes.length ? [`  changes: ${changes.join(", ")}`] : []),
]
const status = (st: string) => `${st}: <span class="lnk">${LINK}</span>`

// S1 — the workflow, as a TOML file in the repo
{
  const s = new Scene(W, "s1_toml", ed)
  await s.start("editor")
  await s.hold(1000)
  await s.moveTo(await at(7, 4), 800)
  await s.hold(1100)
  await s.moveTo(await at(11, 6), 600)
  await s.hold(700)
  await s.moveTo(await at(16, 22), 600)
  await s.hold(600)
  await s.moveTo(await at(17, 12), 400)
  await s.hold(300)
  await s.moveTo(await at(18, 12), 350)
  await s.hold(700)
  await s.moveTo(await at(23, 14), 600)
  await s.hold(1100)
  await s.stop()
}

// S2 — a TypeScript script step
{
  const s = new Scene(W, "s2_script", ed)
  await s.start("editor")
  await s.hold(400)
  await s.click(ed.locator(`[data-path="${GATHER}"]`), 700)
  await E("open", GATHER)
  await s.hold(700)
  await s.moveTo(await at(7, 26), 700)
  await s.hold(1100)
  await s.moveTo(await at(11, 23), 600)
  await s.hold(1600)
  await s.stop()
}

// S3 — generate tool types, run tsc: the typo is caught
{
  await E("panel", true)
  await sleep(500)
  const s = new Scene(W, "s3_tsc", ed)
  await s.start("editor")
  await s.hold(250)
  await run(s, "heyditto workflows types --names search_memories,search_web,save_memory,notify_me --out .ditto/workflows/ditto-tools.d.ts", 8, 18)
  await s.hold(450)
  await T("print", "wrote 4 tool declaration(s) to .ditto/workflows/ditto-tools.d.ts")
  await s.hold(450)
  await run(s, "npx tsc -p .ditto/workflows", 25, 50)
  await s.hold(1000)
  await T("print",
    `<span class="a96">.ditto/workflows/weekly-topic-watch/gather.ts</span>:<span class="a93">12</span>:<span class="a93">5</span> - <span class="a91">error</span><span class="a90"> TS2353: </span>Object literal may only specify known properties, and 'query' does not exist in type '{ queries: string[]; }'.`,
    "",
    `<span class="a7">12</span>     query: ["AI agent workflows release notes this week"],`,
    `<span class="a7">  </span> <span class="a91">    ~~~~~</span>`,
    "",
    `Found 1 error in .ditto/workflows/weekly-topic-watch/gather.ts<span class="a90">:12</span>`,
  )
  await E("squiggle", 12, 5, 5)
  await E("problems", 1)
  await s.hold(500)
  await s.moveTo(await at(12, 8), 700)
  await s.hold(1900)
  await s.stop()
}

// S4 — fix the argument, tsc passes, apply creates the workflow
{
  const s = new Scene(W, "s4_apply", ed)
  await s.start("editor")
  await s.hold(300)
  await clickAt(s, ed, await at(12, 10), 500)
  await E("caret", 12, 10)
  await s.hold(350)
  await E("edit", 12, 9, 1, "")
  s.ev("key")
  await s.hold(180)
  for (const [i, ch] of [..."ies"].entries()) {
    await E("edit", 12, 9 + i, 0, ch)
    s.ev("key", ch)
    await sleep(90 + Math.random() * 60)
  }
  await s.hold(300)
  s.ev("key")
  await E("save")
  await E("clearSquiggle")
  await E("problems", 0)
  await s.hold(400)
  await s.moveTo({ x: 1260, y: 720 }, 500)
  await run(s, "npx tsc -p .ditto/workflows", 25, 50)
  await s.hold(1000)
  await run(s, APPLY, 18, 36)
  await s.hold(800)
  const r = await applyInDitto(V1)
  if (r.action !== "create") throw new Error(`first apply: ${r.action}`)
  await T("print", ...plan(r.action, r.changes), status("created"))
  s.ev("success")
  await s.hold(1800)
  await s.stop()
}

// S5 — apply again: unchanged, nothing written
{
  const s = new Scene(W, "s5_again", ed)
  await s.start("editor")
  await s.hold(300)
  await run(s, APPLY, 14, 28)
  await s.hold(800)
  const r = await applyInDitto(V1)
  if (r.action !== "unchanged") throw new Error(`second apply: ${r.action}`)
  await T("print", ...plan(r.action, r.changes))
  await T("prompt")
  await s.hold(1700)
  await s.stop()
}

// S6 — Ditto: the workflow is on the Workflows page; run it
{
  await setCursor(ditto, 1100, 640)
  const s = new Scene(W, "s6_app", ditto)
  await s.start("app.heyditto.ai/settings/workflows")
  await s.hold(800)
  const row = ditto.getByText("Weekly topic watch", { exact: true }).first()
  await s.moveTo(row, 700)
  await s.hold(500)
  await s.click(row, 300)
  await ditto.getByRole("button", { name: /Run now/ }).first().waitFor()
  await s.hold(900)
  await s.click(ditto.getByRole("button", { name: /Run now/ }).first(), 600)
  await ditto.getByText("Step 1 of 3").waitFor()
  s.ev("send")
  await s.hold(500)
  await setCursor(ditto, 1250, 700)
  await ditto.getByText(/Completed in/).waitFor({ timeout: 20_000 })
  s.ev("success")
  await s.hold(600)
  // Steps list in order: gather, summarize, deliver.
  const summarize = ditto.getByRole("button", { name: /Show data/ }).nth(1)
  await s.click(summarize, 700)
  await s.hold(2300)
  await s.stop()
}

// S7 — edit one line, dry run, apply: updated in place
{
  await E("open", TOML)
  await E("scrollTo", 1)
  await T("clear")
  await setCursor(ed, 1200, 420)
  const s = new Scene(W, "s7_edit", ed)
  await s.start("editor")
  await s.hold(500)
  // cron = "0 9 * * 1": the hour, 9, is column 11.
  if (files[TOML].split("\n")[7] !== 'cron = "0 9 * * 1"') throw new Error("TOML line 8 changed")
  await clickAt(s, ed, await at(8, 12), 700)
  await E("caret", 8, 12)
  await s.hold(400)
  await E("edit", 8, 11, 1, "")
  s.ev("key")
  await s.hold(200)
  await E("edit", 8, 11, 0, "8")
  s.ev("key", "8")
  await s.hold(400)
  s.ev("key")
  await E("save")
  await s.hold(500)
  await s.moveTo({ x: 1260, y: 760 }, 500)
  await run(s, `${APPLY} --dry-run`, 14, 28)
  await s.hold(900)
  await T("print", ...plan("update", ["schedule"], true))
  await s.hold(900)
  await run(s, APPLY, 10, 22)
  await s.hold(600)
  const r = await applyInDitto(V2)
  if (r.action !== "update" || r.changes.join() !== "schedule") throw new Error(`edit apply: ${r.action} ${r.changes}`)
  await T("print", ...plan(r.action, r.changes), status("updated"))
  s.ev("success")
  await s.hold(1800)
  await s.stop()
}

// S8 — Ditto: same workflow, new schedule, run history kept
{
  await setCursor(ditto, 900, 300)
  const s = new Scene(W, "s8_after", ditto)
  await s.start("app.heyditto.ai/settings/workflows")
  await s.hold(500)
  await s.click(ditto.getByText("Back to workflow", { exact: true }), 650)
  await ditto.getByText("Run history").waitFor()
  await s.hold(700)
  await s.moveTo(ditto.getByText(/Weekly on Mon at 8:00/).first(), 650)
  await s.hold(1200)
  await s.moveTo(ditto.getByText(/^Started by you/).first(), 650)
  await s.hold(2000)
  await s.stop()
}

await browser.close()
if (errors.length) {
  console.error("page errors:\n" + errors.join("\n"))
  process.exit(1)
}
