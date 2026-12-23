/**
 * "Memory in every tool": a coding agent that knows nothing about your project,
 * then Ditto's memory connected to it over MCP, so it already does.
 *
 * Hand-written because the scene DSL can only drive simulator paths: the
 * terminal scenes run on a local render (./site/terminal.html), a generic,
 * fictional coding agent. The Ditto scenes (s2–s4) are the DSL scenes that
 * video_scene_write compiled into ./scenes/, run here on the real simulator in
 * manifest order, exactly as the generated record.ts would.
 *
 * The agent's tool call mirrors the backend's search_memories (pkg/mcp/
 * server.go: queries, limit; result {"memories": [...]} of memorystore
 * Memory rows: title, summary, source, timestamp). Project and facts are
 * fictional.
 *
 * usage: video-engine record <project-dir> (Video Studio: video_scene_record)
 */
import { readFileSync } from "node:fs"
import { dirname, resolve } from "node:path"
import { fileURLToPath, pathToFileURL } from "node:url"

const libPath = process.env.VIDEO_ENGINE_RECORD_LIB
if (!libPath) throw new Error("run this through video-engine record")
const lib: any = await import(pathToFileURL(libPath).href)
const { Scene, sleep, setCursor } = lib
const HERE = dirname(fileURLToPath(import.meta.url))
const W = resolve(process.argv[2] ?? HERE)
const manifest = JSON.parse(
  readFileSync(
    process.env.VIDEO_MANIFEST ?? resolve(HERE, "video.json"),
    "utf8"
  )
)
const wanted = process.env.VIDEO_SCENES
  ? new Set(
      process.env.VIDEO_SCENES.split(",")
        .map((n) => n.trim())
        .filter(Boolean)
    )
  : null
const SITE = pathToFileURL(resolve(HERE, "site", "terminal.html")).href

const ASK = "Add a refund endpoint to the orders service."
// What search_memories returns for the ask: four memories the user saved
// earlier, in Ditto chats and from another agent over MCP.
const MEMORIES = [
  {
    title: "Orders service: Go + chi, one handler file per route",
    meta: "Ditto chat · Oct 14",
  },
  {
    title: "Money is integer cents (amount_cents), never floats",
    meta: "Ditto chat · Nov 2",
  },
  {
    title: "Refunds: partial OK within 30 days, audit every one",
    meta: "Ditto chat · Nov 19",
  },
  {
    title: "Before pushing: make test-fast (needs docker compose)",
    meta: "MCP · Dec 1",
  },
]

const { browser, ctx, errors } = await lib.launch()
try {
  // The terminal render: the coding agent.
  const term = await lib.newPage(ctx, errors, "terminal")
  await term.goto(SITE)
  await term.evaluate(async () => {
    await Promise.all([
      document.fonts.load('20px "JetBrains Mono"'),
      document.fonts.load('600 20px "JetBrains Mono"'),
      document.fonts.load("14px Inter"),
    ])
    await document.fonts.ready
  })
  const T = (fn: string, ...args: unknown[]) =>
    term.evaluate(([fn, args]: any) => (window as any).term[fn](...args), [
      fn,
      args,
    ] as const)
  async function typeAsk(s: any, text: string, min = 32, max = 70) {
    for (const ch of text) {
      await T("type", ch)
      s.ev("key", ch)
      await sleep(min + Math.random() * (max - min))
    }
  }

  // The editor with an agent panel: the second tool.
  const panel = await lib.newPage(ctx, errors, "panel")
  await panel.goto(`${SITE}?look=panel`)
  await panel.evaluate(() => document.fonts.ready)
  const P = (fn: string, ...args: unknown[]) =>
    panel.evaluate(([fn, args]: any) => (window as any).term[fn](...args), [
      fn,
      args,
    ] as const)

  // Ditto: the real simulator, flags replayed from the Video Studio journal.
  const ditto = await lib.newPage(ctx, errors, "ditto")
  await lib.openSim(ditto, "/?demo")
  // The journal replays after the app has booted, so boot-time queries (the
  // notification feed, GitHub status) already ran with every seeded flag on.
  // Flags and overrides persist in sessionStorage: reload once so the app
  // boots with them, as production would.
  await ditto.reload()
  await lib.simReady(ditto)
  await lib.applySimJournal(ditto)
  // The seeded GitHub connection needs reauth, which raises an ungated
  // "GitHub needs attention" bell. Overrides live in page memory, so the
  // reload drops the journal's /github/status override before boot; mark
  // GitHub healthy directly (it refetches and the notification clears).
  await ditto.evaluate(() =>
    (window as any).__dittoSimulator.configureGitHub({
      connected: true,
      reauthorizationRequired: false,
    })
  )
  await ditto
    .getByRole("button", { name: "Settings", exact: true })
    .waitFor({ timeout: 30_000 })
  await sleep(1200)
  // Start in Settings, so the home sidebar (chat-app rows) never shows.
  await ditto.getByRole("button", { name: "Settings", exact: true }).click()
  await ditto.getByRole("tab", { name: "Connectors" }).waitFor()
  await sleep(800)

  const scenes: Record<string, (s: any) => Promise<void>> = {
    // S1 — a fresh agent session knows nothing, so it asks.
    async s1_before(s) {
      await setCursor(term, 1500, 860)
      await s.hold(900)
      await typeAsk(s, ASK)
      await s.hold(350)
      s.ev("send")
      await T("submit")
      await T("think")
      await s.hold(1300)
      await T("unthink")
      s.ev("answer")
      await T(
        "say",
        "Happy to. Before I start, a few questions:\n- Which framework does the orders service use?\n- How do you store money amounts?\n- What are the refund rules?\n- How do you run the tests?",
        75
      )
      await s.hold(3800)
    },
    // S5 — Ditto connected over MCP: same ask, it searches memory first.
    async s5_search(s) {
      await T("clear")
      await T("connect", true)
      await setCursor(term, 1500, 860)
      await s.hold(900)
      await typeAsk(s, ASK, 28, 60)
      await s.hold(300)
      s.ev("send")
      await T("submit")
      await T("think")
      await s.hold(700)
      await T("unthink")
      await T("tool", "search_memories", {
        queries: ["larkspur orders service conventions", "refund rules"],
        limit: 5,
      })
      s.ev("card")
      await T("think", "searching memory…")
      await s.hold(1000)
      await T("unthink")
      s.ev("success")
      await T("result", "4 memories", MEMORIES, 320)
      await s.hold(2200)
    },
    // S6 — it answers with the project's own context and starts work.
    async s6_answer(s) {
      await s.hold(400)
      s.ev("answer")
      await T(
        "say",
        "Found your conventions in Ditto. I'll follow them:\n- Go + chi: new handler in `internal/orders/http/refunds.go`\n- Amounts in integer cents (`amount_cents`)\n- Partial refunds within **30 days**, each written to `refund_audit`\n- `make test-fast` before pushing",
        62
      )
      await s.hold(900)
      s.ev("message")
      await T("edit", "Writing internal/orders/http/refunds.go")
      await s.hold(900)
      await T("edit", "Writing db/0043_refunds.sql")
      await s.hold(3400)
    },
    // S7 — a different tool, the same memory.
    async s7_other(s) {
      await setCursor(panel, 1500, 860)
      await s.hold(700)
      const ask = "What's our rule for migrations?"
      for (const ch of ask) {
        await P("type", ch)
        s.ev("key", ch)
        await sleep(30 + Math.random() * 40)
      }
      await s.hold(300)
      s.ev("send")
      await P("submit")
      await P("tool", "search_memories", {
        queries: ["database migration rules"],
        limit: 5,
      })
      s.ev("card")
      await s.hold(800)
      s.ev("success")
      await P("result", "1 memory", [
        {
          title: "Migrations are additive; drop columns a release later",
          meta: "Ditto chat · Sep 30",
        },
      ])
      await s.hold(600)
      s.ev("answer")
      await P(
        "say",
        "Additive only. Add `gift_note` now, and drop `legacy_note` one release later.",
        70
      )
      await s.hold(3200)
    },
  }

  const pageFor = (name: string) =>
    name === "s7_other" ? panel : scenes[name] ? term : ditto
  for (const sc of manifest.scenes as { name: string; chrome?: string }[]) {
    if (wanted && !wanted.has(sc.name)) continue
    const page = pageFor(sc.name)
    const s = new Scene(W, sc.name, page)
    const address =
      (sc.chrome && manifest.chrome?.[sc.chrome]?.url) || sc.chrome || "app"
    if (scenes[sc.name]) {
      await s.start(address)
      await scenes[sc.name](s)
    } else {
      // A DSL scene from ./scenes, compiled by video_scene_write.
      const mod = await import(
        pathToFileURL(resolve(HERE, "scenes", `${sc.name}.ts`)).href
      )
      if (sc.name === "s2_settings") await setCursor(ditto, 900, 420)
      await s.start(address)
      await mod.default({ s, page, lib })
    }
    await s.stop()
  }
} finally {
  await browser.close()
}
if (errors.length) {
  console.error("page errors:\n" + errors.join("\n"))
  process.exit(1)
}
