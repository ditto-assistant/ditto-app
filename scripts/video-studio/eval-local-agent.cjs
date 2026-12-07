#!/usr/bin/env node
// Eval harness for the local video agent (DITTO-3645). Runs each storyboard
// through desktop/runtime/src/video-agent.cjs on each engine and reports the
// §4.4 reward signals: success (cut_qa pass, every scene's action covers its
// narration, zero locator failures), frontier escalations, fallbacks and wall
// time, local vs frontier.
//
//   node scripts/video-studio/eval-local-agent.cjs [options]
//
// Options:
//   --storyboard <file>   repeatable; default: storyboards/*.storyboard.json
//   --engines <list>      comma list of auto | local | frontier (default
//                         auto,frontier). auto = local with frontier fallback,
//                         local = local only, frontier = Ditto Router only
//   --runs <n>            runs per storyboard and engine (default 1)
//   --world sim|real      sim (default): a deterministic stand-in for the
//                         video tools (sim-world.cjs), no simulator or
//                         engine. real: the real VideoService against
//                         registered checkouts (needs --repo-dir and the
//                         engine's dependencies)
//   --repo-dir <key=dir>  real world: owner/name=checkout, repeatable
//   --local-base <url>    local OpenAI-compatible base (default Ollama
//                         http://127.0.0.1:11434/v1)
//   --local-model <name>  default: the endpoint's first listed model
//   --frontier-base <url> default https://router.heyditto.ai/v1
//   --frontier-model <m>  default anthropic/claude-sonnet-5.5
//   --max-turns <n>       default 60
//   --local-turn-budget <n> auto: local turns before fallback (default 40)
//   --call-timeout <sec>  per local call (default 180)
//   --out <dir>           report.json and episodes.jsonl (default: temp dir)
//
// The frontier key comes from DITTO_ROUTER_KEY (a Ditto API key for Ditto
// Router). Without it, frontier runs and fallbacks are skipped and the
// report says so.

const fs = require("node:fs")
const os = require("node:os")
const path = require("node:path")

const {
  VideoAgentRunner,
  VideoAgentSettings,
} = require("../../desktop/runtime/src/video-agent.cjs")
const { SimVideoWorld } = require("./sim-world.cjs")

function parseArgv(argv) {
  const opts = {
    storyboards: [],
    engines: ["auto", "frontier"],
    runs: 1,
    world: "sim",
    repoDirs: {},
    localBase: "http://127.0.0.1:11434/v1",
    localModel: "",
    frontierBase: "https://router.heyditto.ai/v1",
    frontierModel: "anthropic/claude-sonnet-5.5",
    maxTurns: 60,
    localTurnBudget: 40,
    callTimeout: 180,
    out: null,
  }
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i]
    const next = () => {
      const v = argv[++i]
      if (v === undefined) throw new Error(`${a} needs a value`)
      return v
    }
    if (a === "--storyboard") opts.storyboards.push(next())
    else if (a === "--engines") opts.engines = next().split(",").filter(Boolean)
    else if (a === "--runs") opts.runs = Math.max(1, Number(next()) | 0)
    else if (a === "--world") opts.world = next()
    else if (a === "--repo-dir") {
      const [key, dir] = next().split("=")
      opts.repoDirs[key] = dir
    } else if (a === "--local-base") opts.localBase = next()
    else if (a === "--local-model") opts.localModel = next()
    else if (a === "--frontier-base") opts.frontierBase = next()
    else if (a === "--frontier-model") opts.frontierModel = next()
    else if (a === "--max-turns") opts.maxTurns = Number(next())
    else if (a === "--local-turn-budget") opts.localTurnBudget = Number(next())
    else if (a === "--call-timeout") opts.callTimeout = Number(next())
    else if (a === "--out") opts.out = next()
    else throw new Error(`unknown argument ${a}`)
  }
  for (const e of opts.engines)
    if (!["auto", "local", "frontier"].includes(e))
      throw new Error(`unknown engine ${e}`)
  if (!["sim", "real"].includes(opts.world))
    throw new Error("--world is sim or real")
  if (!opts.storyboards.length) {
    const dir = path.join(__dirname, "storyboards")
    opts.storyboards = fs
      .readdirSync(dir)
      .filter((f) => f.endsWith(".storyboard.json"))
      .sort()
      .map((f) => path.join(dir, f))
  }
  return opts
}

const log = (...parts) =>
  console.error(`[eval ${new Date().toISOString().slice(11, 19)}]`, ...parts)

// The world an episode runs in: a fresh sim world per episode, or the real
// VideoService with the checkouts registered.
async function makeWorld(opts, storyboard, root) {
  if (opts.world === "sim") {
    const world = new SimVideoWorld({ storyboard, root, jobs: true })
    return { video: world, close: async () => {} }
  }
  const {
    VideoService,
    VideoStudioSettings,
  } = require("../../desktop/runtime/src/video-service.cjs")
  const dir = opts.repoDirs[storyboard.repo]
  if (!dir)
    throw new Error(
      `--repo-dir ${storyboard.repo}=<checkout> is required for --world real`
    )
  const userDataDir = path.join(root, "userdata")
  fs.mkdirSync(userDataDir, { recursive: true })
  const settings = new VideoStudioSettings({ userDataDir })
  await settings.addRepo(path.resolve(dir))
  const video = new VideoService({
    settings,
    userDataDir,
    workRoot: path.join(root, "studio"),
  })
  video.setEnabled(true)
  return { video, close: () => video.close() }
}

function median(values) {
  const v = values.filter(Number.isFinite).sort((a, b) => a - b)
  if (!v.length) return null
  const mid = Math.floor(v.length / 2)
  return v.length % 2 ? v[mid] : (v[mid - 1] + v[mid]) / 2
}

function summarize(episodes) {
  const n = episodes.length
  const rate = (f) =>
    n ? Math.round((episodes.filter(f).length / n) * 1000) / 10 : null
  return {
    episodes: n,
    successPct: rate((e) => e.success),
    cutQaPassPct: rate((e) => e.cutQaPass),
    scenesCoverVoPct: rate((e) => e.allScenesCoverVo),
    fallbacks: episodes.filter((e) => e.fallback).length,
    fallbackReasons: [
      ...new Set(episodes.map((e) => e.fallback?.reason).filter(Boolean)),
    ],
    escalationsTotal: episodes.reduce((s, e) => s + e.frontierEscalations, 0),
    escalationsPerVideo: n
      ? episodes.reduce((s, e) => s + e.frontierEscalations, 0) / n
      : null,
    medianWallSec: median(episodes.map((e) => e.wallSec)),
    medianTurns: median(episodes.map((e) => e.turns)),
    medianToolCalls: median(episodes.map((e) => e.toolCalls)),
    parseFailures: episodes.reduce((s, e) => s + e.parseFailures, 0),
    outcomes: episodes.reduce(
      (m, e) => ({ ...m, [e.outcome]: (m[e.outcome] || 0) + 1 }),
      {}
    ),
    localTokens: episodes.reduce(
      (s, e) => s + e.tokens.local.prompt + e.tokens.local.completion,
      0
    ),
    frontierTokens: episodes.reduce(
      (s, e) => s + e.tokens.frontier.prompt + e.tokens.frontier.completion,
      0
    ),
  }
}

async function resolveLocalModel(base) {
  try {
    const res = await fetch(`${base.replace(/\/+$/, "")}/models`, {
      signal: AbortSignal.timeout(3000),
    })
    if (!res.ok) return null
    const data = await res.json()
    return (data.data || []).map((m) => m.id).filter((id) => !/embed/i.test(id))
  } catch {
    return null
  }
}

async function main() {
  const opts = parseArgv(process.argv.slice(2))
  const out =
    opts.out || fs.mkdtempSync(path.join(os.tmpdir(), "video-agent-eval-"))
  fs.mkdirSync(out, { recursive: true })
  const key = process.env.DITTO_ROUTER_KEY || ""
  const notes = []

  const localModels = await resolveLocalModel(opts.localBase)
  if (!localModels?.length) {
    notes.push(
      `No local OpenAI-compatible endpoint at ${opts.localBase}; local engines skipped (frontier only).`
    )
    opts.engines = opts.engines.filter((e) => e === "frontier")
  } else if (!opts.localModel) opts.localModel = localModels[0]
  if (!key) {
    notes.push(
      "DITTO_ROUTER_KEY is not set; frontier runs skipped and auto runs cannot fall back."
    )
    opts.engines = opts.engines.filter((e) => e !== "frontier")
  }
  for (const note of notes) log(note)

  const storyboards = opts.storyboards.map((file) =>
    JSON.parse(fs.readFileSync(file, "utf8"))
  )
  const episodes = []
  const episodesFile = path.join(out, "episodes.jsonl")
  for (const engine of opts.engines) {
    for (const storyboard of storyboards) {
      for (let run = 0; run < opts.runs; run++) {
        const root = fs.mkdtempSync(
          path.join(out, `${engine}-${storyboard.slug}-`)
        )
        const world = await makeWorld(opts, storyboard, root)
        try {
          const settings = new VideoAgentSettings()
          settings.set({
            baseUrl: opts.localBase,
            model: opts.localModel,
            frontierModel: opts.frontierModel,
            mode: engine,
            maxTurns: opts.maxTurns,
            localTurnBudget: opts.localTurnBudget,
            callTimeoutSec: opts.callTimeout,
          })
          const runner = new VideoAgentRunner({
            videoService: world.video,
            settings,
            frontierTarget: async () => {
              if (!key) throw new Error("No frontier key.")
              return { baseUrl: opts.frontierBase, token: key }
            },
          })
          log(`▶ ${engine} ${storyboard.slug} run ${run + 1}`)
          const result = await runner.run(storyboard, {
            metricsFile: episodesFile,
            transcriptDir: path.join(out, "transcripts"),
            onEvent: (event) => {
              if (event.type === "fallback")
                log(`  ↪ fallback: ${event.reason} (${event.detail})`)
              if (event.type === "escalation")
                log(`  ↑ ask_frontier ${event.task}`)
            },
          })
          const m = result.metrics
          log(
            `  ${m.outcome} success=${m.success} qa=${m.cutQaPass} vo=${m.allScenesCoverVo} locators=${m.locatorFailuresFinal} turns=${m.turns} esc=${m.frontierEscalations} ${m.wallSec}s${m.error ? ` (${m.error.code}: ${m.error.message})` : ""}`
          )
          episodes.push({ ...m, evalEngine: engine })
        } finally {
          await world.close()
        }
      }
    }
  }

  const byEngine = Object.fromEntries(
    opts.engines.map((engine) => [
      engine,
      summarize(episodes.filter((e) => e.evalEngine === engine)),
    ])
  )
  const local = byEngine.auto || byEngine.local
  const frontier = byEngine.frontier
  const report = {
    world: opts.world,
    localBase: opts.localBase,
    localModel: opts.localModel || null,
    frontierModel: opts.frontierModel,
    storyboards: storyboards.map((s) => s.slug),
    runs: opts.runs,
    notes,
    byEngine,
    wallTimeRatioLocalVsFrontier:
      local?.medianWallSec && frontier?.medianWallSec
        ? Math.round((local.medianWallSec / frontier.medianWallSec) * 100) / 100
        : null,
  }
  fs.writeFileSync(
    path.join(out, "report.json"),
    `${JSON.stringify(report, null, 2)}\n`
  )

  const rows = Object.entries(byEngine).map(
    ([engine, s]) =>
      `| ${engine} | ${s.episodes} | ${s.successPct}% | ${s.cutQaPassPct}% | ${s.scenesCoverVoPct}% | ${s.escalationsPerVideo?.toFixed(2)} | ${s.fallbacks} | ${s.medianWallSec}s | ${s.medianTurns} |`
  )
  console.log(
    [
      `World: ${opts.world}. Local: ${opts.localModel || "none"} at ${opts.localBase}. Frontier: ${opts.frontierModel}.`,
      ...notes,
      "",
      "| engine | episodes | success | cut_qa pass | action≥VO | escalations/video | fallbacks | median wall | median turns |",
      "|---|---|---|---|---|---|---|---|---|",
      ...rows,
      "",
      report.wallTimeRatioLocalVsFrontier !== null
        ? `Median wall time, local vs frontier: ${report.wallTimeRatioLocalVsFrontier}×`
        : "",
      `Report: ${path.join(out, "report.json")}`,
    ].join("\n")
  )
}

main().catch((error) => {
  console.error(error?.stack || error)
  process.exit(1)
})
