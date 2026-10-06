/**
 * Generate docs screen renders (SVG) from the real simulator app.
 *
 * Sibling of generate-snapshots.ts, but for landing-astro's docs: each spec
 * boots the actual Solid app in Vite simulator mode, drives it into a
 * documented state (?snapshot=…), and captures a 2x-resolution screenshot
 * wrapped in an SVG envelope with a real <title>/<desc>. (A full
 * foreignObject DOM serialization was tried first and produced 5–13 MB per
 * screen — the raster-in-SVG at 2x is ~300 KB, looks identical at doc sizes,
 * and stays byte-stable because CI pins the Chromium build via the
 * lockfile.) landing-astro's docs-screens-sync workflow regenerates these on
 * every merge to main and commits only when they actually changed.
 *
 * Output: simulator/docs-screens/<name>.svg — filenames match
 * landing-astro/public/img/docs/screens/, which the sync workflow copies into.
 *
 * Determinism: fixed clock (page.clock.install), fixed viewport, animations
 * and transitions disabled, fonts settled before capture, single scenario of
 * mock data. If a screen still produces noisy diffs, tighten it here rather
 * than hand-editing the SVG output.
 */

import { mkdir } from "node:fs/promises"
import { dirname, resolve } from "node:path"
import { chromium, type Page } from "playwright"

interface DocScreenSpec {
  /** Output stem; must match the filename docs embed. */
  name: string
  /** SVG <title> (accessible name). */
  title: string
  /** SVG <desc> — written like good alt text. */
  desc: string
  /** ?snapshot= state understood by src/simulator/snapshotController.ts. */
  snapshot: string
  /** Additional query state used by the documented screen. */
  query?: Record<string, string>
  viewport: { width: number; height: number }
  settleMs?: number
  /** Extra interaction after snapshot-ready (e.g. open the threads drawer). */
  prepare?: (page: Page) => Promise<void>
}

const SIMULATOR_DIR = resolve(dirname(new URL(import.meta.url).pathname), "..")
const APP_DIR = resolve(SIMULATOR_DIR, "..")
const OUT_DIR = resolve(SIMULATOR_DIR, "docs-screens")
const PORT = Number(process.env.DOCS_SCREENS_PORT ?? "4373")
const BASE_URL = `http://127.0.0.1:${PORT}`
/** Frozen wall-clock for every capture — keeps relative timestamps stable. */
const FIXED_TIME = new Date("2026-07-01T17:00:00Z")

const DESKTOP = { width: 1600, height: 1000 }

/** The Workflows page is captured from an account with realistic workflows. */
const WORKFLOWS = { scenario: "workflows-docs" }

/** Opens "New workflow" and waits for the ready-made list under it. */
async function openNewWorkflow(page: Page) {
  await page.getByRole("button", { name: "New workflow" }).first().click()
  await page.getByText("Or start from a ready-made one").waitFor()
  await page.waitForTimeout(400)
}

/** Opens a ready-made workflow as an outline in the editor. */
async function openTemplate(page: Page, name: string) {
  await openNewWorkflow(page)
  await page.getByText(name, { exact: true }).first().click()
  await page.getByText("What it does").waitFor()
  await page.waitForTimeout(400)
}

/** Opens a chat thread by id through the simulator's control object. */
async function openThread(page: Page, threadId: string) {
  // Wait for the control object: without it the capture would quietly show
  // whichever chat was open instead of failing.
  await page.waitForFunction(() => "__dittoSimulator" in window, undefined, {
    timeout: 15_000,
  })
  await page.evaluate((id) => {
    const sim = (
      window as unknown as {
        __dittoSimulator: { openThread: (threadId: string) => void }
      }
    ).__dittoSimulator
    sim.openThread(id)
  }, threadId)
  await page.waitForTimeout(1500)
}

const screens: DocScreenSpec[] = [
  {
    name: "chat-home",
    title: "Ditto chat workspace",
    desc: "The Ditto chat workspace: a conversation with recalled memories on the left and the memory sidebar on the right.",
    snapshot: "chat",
    viewport: DESKTOP,
  },
  {
    name: "threads-drawer",
    title: "Ditto threads drawer",
    desc: "The navigation drawer on a phone: search, main memory, files, memories, and the agent threads list with the active thread highlighted.",
    // The drawer only exists on narrow screens — desktop shows a persistent
    // sidebar (visible in chat-home). Capture it phone-sized.
    snapshot: "chat",
    viewport: { width: 390, height: 780 },
    prepare: async (page) => {
      await page.click('[aria-label="Open app menu"]')
      await page.waitForTimeout(700)
    },
  },
  {
    name: "memory-graph",
    title: "Ditto memory graph",
    desc: "The Memories surface on the map tab: the interactive knowledge-graph view of subjects and memories.",
    snapshot: "memories:map",
    viewport: DESKTOP,
    settleMs: 2500,
  },
  {
    name: "memory-dashboard",
    title: "Ditto memories dashboard",
    desc: "The Memories surface on the subjects tab: searchable subjects and recent memories.",
    snapshot: "memories:subjects",
    viewport: DESKTOP,
    settleMs: 1500,
  },
  {
    name: "settings-account",
    title: "Ditto account settings",
    desc: "The Settings surface on the Account tab: profile, linked accounts, and display options.",
    snapshot: "settings:general",
    viewport: DESKTOP,
  },
  {
    name: "settings-import",
    title: "Ditto import settings",
    desc: "The Import settings tab with the source picker, destination memory, and universal paste workflow.",
    snapshot: "settings:import",
    viewport: DESKTOP,
  },
  {
    name: "settings-import-chatgpt",
    title: "Import a ChatGPT export into Ditto",
    desc: "The Import settings tab with ChatGPT selected, showing the data export ZIP instructions and upload area.",
    snapshot: "settings:import",
    viewport: DESKTOP,
    query: { source: "chatgpt" },
    prepare: async (page) => {
      const source = page.locator('[aria-label="Import source"]')
      await source.locator('option[value="chatgpt"]').waitFor({
        state: "attached",
      })
      await source.selectOption("chatgpt")
      await page.waitForTimeout(250)
    },
  },
  {
    name: "settings-models",
    title: "Ditto model settings",
    desc: "The Settings surface on the Models tab: model cards grouped by provider with the active model highlighted.",
    snapshot: "settings:models",
    viewport: DESKTOP,
    settleMs: 1500,
  },
  {
    name: "settings-voice",
    title: "Ditto voice settings",
    desc: "The Settings surface on the Voice tab: voice selection with preview.",
    snapshot: "settings:voice",
    viewport: DESKTOP,
  },
  {
    name: "settings-mcp",
    title: "Ditto MCP settings",
    desc: "The Settings surface on the MCP tab: API keys and connected MCP servers.",
    snapshot: "settings:mcp",
    viewport: DESKTOP,
  },
  {
    name: "settings-apps",
    title: "Ditto connected apps settings",
    desc: "The Settings surface on the Apps tab: Google Workspace and other connected app integrations.",
    snapshot: "settings:apps",
    viewport: DESKTOP,
  },
  {
    name: "graph-sharing",
    title: "Knowledge graph sharing settings",
    desc: "The Settings surface on the Graphs tab: graph selector, Private, Specific friends, and Public sharing, subscriptions, and the dedicated graphs section.",
    snapshot: "settings:graphs",
    viewport: DESKTOP,
    settleMs: 1500,
  },
  {
    name: "settings-developer",
    title: "Ditto developer settings",
    desc: "The Settings surface on the Developer tab: Ditto Admin provisioning and the My apps section for creating apps and minting API keys.",
    snapshot: "settings:developer",
    viewport: DESKTOP,
    settleMs: 1500,
  },
  {
    name: "workflows-list",
    title: "The Workflows page in Ditto",
    desc: "The Workflows page: each workflow with its schedule and last run, and Run now, Pause and Edit beside it. A New workflow button sits above the list.",
    snapshot: "settings:workflows",
    query: WORKFLOWS,
    viewport: DESKTOP,
    settleMs: 1500,
  },
  {
    name: "workflows-new",
    title: "Starting a new workflow in Ditto",
    desc: "The New workflow screen: a box to describe the job in your own words with a Draft it button, and ready-made workflows grouped by category below it.",
    snapshot: "settings:workflows",
    query: WORKFLOWS,
    viewport: DESKTOP,
    settleMs: 1500,
    prepare: openNewWorkflow,
  },
  {
    name: "workflows-outline",
    title: "A workflow shown as an outline in Ditto",
    desc: "A ready-made workflow opened in the editor: one sentence saying what it does, then its steps as plain sentences with the parts you can change underlined, and a box to describe a change.",
    snapshot: "settings:workflows",
    query: WORKFLOWS,
    viewport: DESKTOP,
    settleMs: 1500,
    prepare: (page) => openTemplate(page, "Weekly meal plan"),
  },
  {
    name: "workflows-try",
    title: "Trying a workflow before saving it in Ditto",
    desc: "The editor after Try it: a line saying how the try went, what each step came back with, and the outline below with each step's result.",
    snapshot: "settings:workflows",
    query: WORKFLOWS,
    viewport: DESKTOP,
    settleMs: 1500,
    prepare: async (page) => {
      await openTemplate(page, "Weekly meal plan")
      await page.evaluate(() => {
        const sim = (
          window as unknown as {
            __dittoSimulator: { setRehearsalScript: (o: string[]) => void }
          }
        ).__dittoSimulator
        sim.setRehearsalScript(["passed"])
      })
      await page.getByRole("button", { name: "Try it" }).last().click()
      await page.getByText(/^Tried it/).waitFor({ timeout: 15_000 })
      await page.getByRole("button", { name: /Show what happened/ }).click()
      await page.getByText("New workflow").first().scrollIntoViewIfNeeded()
      await page.waitForTimeout(400)
    },
  },
  {
    name: "workflows-run",
    title: "A workflow run in Ditto",
    desc: "A finished run: how long it took and who started it, the result at the top, then each step with what it returned.",
    snapshot: "settings:workflows",
    query: WORKFLOWS,
    viewport: DESKTOP,
    settleMs: 1500,
    prepare: async (page) => {
      await page.getByText("Review project updates").first().click()
      await page.getByRole("button", { name: "Run now" }).first().click()
      await page.getByText(/^Completed in/).waitFor({ timeout: 20_000 })
      await page.waitForTimeout(600)
    },
  },
  {
    name: "workflows-chat-card",
    title: "A workflow built in chat in Ditto",
    desc: "A chat where Ditto was asked for a daily news digest: its reply carries the finished workflow on a card, with its steps, its schedule, and Save.",
    snapshot: "chat",
    viewport: DESKTOP,
    prepare: (page) => openThread(page, "sim-workflow-proposal"),
  },
  {
    name: "workflows-save-from-chat",
    title: "Saving a chat as a workflow in Ditto",
    desc: "A chat where Ditto finished a longer task: under its answer it offers to save the work as a workflow, with Save as workflow and Not now.",
    snapshot: "chat",
    query: { scenario: "workflow-from-chat" },
    viewport: DESKTOP,
    prepare: (page) => openThread(page, "sim-workflow-from-chat"),
  },
]

function escapeXml(text: string): string {
  return text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;")
}

/** Wrap a 2x screenshot in an accessible, correctly-sized SVG envelope. */
function wrapSvg(png: Buffer, spec: DocScreenSpec): string {
  const { width, height } = spec.viewport
  return [
    `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}" role="img" aria-labelledby="title desc">`,
    `  <title id="title">${escapeXml(spec.title)}</title>`,
    `  <desc id="desc">${escapeXml(spec.desc)}</desc>`,
    `  <image width="${width}" height="${height}" href="data:image/png;base64,${png.toString("base64")}"/>`,
    `</svg>`,
    ``,
  ].join("\n")
}

async function waitForServer() {
  const deadline = Date.now() + 60_000
  while (Date.now() < deadline) {
    try {
      const response = await fetch(BASE_URL)
      if (response.ok) return
    } catch {
      // keep waiting
    }
    await new Promise((resolveWait) => setTimeout(resolveWait, 250))
  }
  throw new Error(`Timed out waiting for simulator at ${BASE_URL}`)
}

async function capture(page: Page, spec: DocScreenSpec): Promise<string> {
  await page.clock.install({ time: FIXED_TIME })
  const url = new URL(BASE_URL)
  url.searchParams.set("snapshot", spec.snapshot)
  url.searchParams.set("snapshotTheme", "light")
  for (const [key, value] of Object.entries(spec.query ?? {})) {
    url.searchParams.set(key, value)
  }
  await page.goto(url.toString(), { waitUntil: "domcontentloaded" })
  await page.waitForFunction(
    () => document.documentElement.dataset.snapshotReady === "true",
    undefined,
    { timeout: 15_000 }
  )
  await page.addStyleTag({
    content:
      "*,*::before,*::after{animation:none!important;transition:none!important;caret-color:transparent!important}" +
      "html{scrollbar-width:none}::-webkit-scrollbar{display:none}" +
      // Dev-only helpers the simulator build mounts on <body>: the render
      // highlighter (a full-viewport shadow host) and the component grabber.
      // They draw boxes over fields that re-render, which is not the app.
      'body>div[style*="2147483646"],[class^="solid-grab-"]{display:none!important}',
  })
  await page.evaluate(() => document.fonts.ready)
  await page.waitForTimeout(spec.settleMs ?? 900)
  if (spec.prepare) {
    await spec.prepare(page)
  }

  const png = await page.screenshot({
    type: "png",
    fullPage: false,
    animations: "disabled",
  })
  return wrapSvg(png, spec)
}

await mkdir(OUT_DIR, { recursive: true })

const only = process.argv[2]
const selected = only ? screens.filter((s) => s.name === only) : screens
if (only && selected.length === 0) {
  throw new Error(`Unknown screen "${only}"`)
}

const server = Bun.spawn(
  ["bun", "run", "simulator", "--host", "127.0.0.1", "--port", String(PORT)],
  {
    cwd: APP_DIR,
    env: { ...process.env, VITE_SIMULATOR: "true" },
    stdout: "pipe",
    stderr: "pipe",
  }
)

try {
  await waitForServer()
  // CI installs the pinned Playwright chromium; local/agent environments can
  // point at a preinstalled build instead of downloading one.
  const browser = await chromium.launch({
    executablePath: process.env.DOCS_SCREENS_CHROMIUM || undefined,
  })
  try {
    const failures: string[] = []
    for (const spec of selected) {
      const page = await browser.newPage({
        viewport: spec.viewport,
        deviceScaleFactor: 2,
      })
      page.on("pageerror", (error) => {
        console.log(`[browser:pageerror] ${spec.name}: ${error.message}`)
      })
      try {
        const svg = await capture(page, spec)
        const outputPath = resolve(OUT_DIR, `${spec.name}.svg`)
        await Bun.write(outputPath, svg)
        console.log(
          `Wrote ${outputPath} (${(svg.length / 1024).toFixed(0)} KB)`
        )
      } catch (error) {
        failures.push(spec.name)
        console.error(`FAILED ${spec.name}:`, error)
      } finally {
        await page.close()
      }
    }
    if (failures.length > 0) {
      throw new Error(`Failed screens: ${failures.join(", ")}`)
    }
  } finally {
    await browser.close()
  }
} finally {
  server.kill()
  await server.exited
}
