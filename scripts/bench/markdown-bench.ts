/**
 * DITTO-3034: compare the marked and Words chat markdown engines in the real
 * MarkdownRenderer, same build, same browser, same machine.
 *
 *   VITE_SIMULATOR=true SIMULATOR_SOLID_BUILD=production VITE_MARKDOWN_ENGINE_TOGGLE=true \
 *     bunx vite build --config vite.config.bench.ts   (writes build-bench/)
 *   bun scripts/bench/markdown-bench.ts [--out .tmp/markdown-bench] [--runs 5]
 *     [--cpu 4] [--chunk 12] [--interval 16] [--browser chromium|webkit|firefox]
 *     [--only parity,xss,chunks,stream]
 *
 * Every measurement opens a fresh page; engines alternate run by run (A B B A
 * ...) so drift on the machine lands on both. Chromium-only metrics (CPU
 * throttling, CDP main-thread and heap counters) are skipped elsewhere.
 */
import { mkdirSync, writeFileSync } from "node:fs"
import { join, resolve } from "node:path"
import { getDesktopContentSecurityPolicy } from "../../desktop/security"
import {
  chromium,
  firefox,
  webkit,
  type Browser,
  type CDPSession,
  type Page,
} from "playwright"

type Engine = "marked" | "words"
const ENGINES: Engine[] = ["marked", "words"]

const arg = (name: string, fallback: string) => {
  const at = process.argv.indexOf(`--${name}`)
  return at >= 0 ? process.argv[at + 1] : fallback
}
const OUT = resolve(arg("out", ".tmp/markdown-bench"))
const RUNS = Number(arg("runs", "5"))
const CPU = Number(arg("cpu", "4"))
const CHUNK = Number(arg("chunk", "12"))
const INTERVAL = Number(arg("interval", "16"))
const BROWSER = arg("browser", "chromium")
const ONLY = new Set(arg("only", "csp,parity,xss,chunks,stream").split(","))
const DIST = resolve(arg("dist", "build-bench"))

mkdirSync(OUT, { recursive: true })

// --- static server for build/bench ------------------------------------------
const server = Bun.serve({
  port: 0,
  hostname: "127.0.0.1",
  async fetch(request) {
    const url = new URL(request.url)
    const path = url.pathname
    const file = Bun.file(
      join(DIST, path === "/" ? "markdown-bench.html" : path)
    )
    if (!(await file.exists()))
      return new Response("not found", { status: 404 })
    // ?csp=desktop serves the page under the Electron shell's CSP;
    // ?csp=desktop-wasm adds 'wasm-unsafe-eval' to its script-src.
    const csp = url.searchParams.get("csp")
    const headers = new Headers()
    if (csp && path.endsWith(".html")) {
      let policy = getDesktopContentSecurityPolicy()
      if (csp === "desktop-wasm")
        policy = policy.replace(
          "script-src 'self'",
          "script-src 'self' 'wasm-unsafe-eval'"
        )
      headers.set("Content-Security-Policy", policy)
    }
    return new Response(file, { headers })
  },
})
const base = `http://127.0.0.1:${server.port}/markdown-bench.html`

const launch = async (): Promise<Browser> => {
  if (BROWSER === "webkit") return webkit.launch()
  if (BROWSER === "firefox") return firefox.launch()
  return chromium.launch({
    // New headless mode: a real compositor, so rAF runs at display rate.
    channel: "chromium",
    args: ["--enable-precise-memory-info", "--js-flags=--expose-gc"],
  })
}
const browser = await launch()
const isChromium = BROWSER === "chromium"

const open = async (engine: Engine, query = "") => {
  const context = await browser.newContext({
    viewport: { width: 820, height: 1000 },
    deviceScaleFactor: 1,
    colorScheme: "dark",
  })
  const page = await context.newPage()
  const errors: string[] = []
  page.on("pageerror", (error) => errors.push(String(error)))
  page.on("console", (message) => {
    if (message.type() === "error" || message.type() === "warning")
      errors.push(`${message.type()}: ${message.text()}`)
  })
  await page.goto(`${base}?markdownEngine=${engine}${query}`)
  await page.waitForFunction(() => document.body.dataset.benchReady === "true")
  const info = await page.evaluate(() =>
    (
      window as unknown as { __bench: { ready(): Promise<unknown> } }
    ).__bench.ready()
  )
  let cdp: CDPSession | undefined
  if (isChromium) {
    cdp = await context.newCDPSession(page)
    await cdp.send("Performance.enable")
  }
  return { page, context, cdp, info, errors }
}

const bench = <T>(page: Page, call: string, ...args: unknown[]) =>
  page.evaluate(
    ([name, rest]) =>
      (
        (
          window as unknown as {
            __bench: Record<string, (...a: unknown[]) => T>
          }
        ).__bench[name as string] as (...a: unknown[]) => T
      )(...(rest as unknown[])),
    [call, args] as const
  ) as Promise<T>

const median = (values: number[]) => {
  if (values.length === 0) return NaN
  const sorted = [...values].sort((a, b) => a - b)
  const mid = sorted.length >> 1
  return sorted.length % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2
}
const percentile = (values: number[], p: number) => {
  if (values.length === 0) return NaN
  const sorted = [...values].sort((a, b) => a - b)
  return sorted[
    Math.min(sorted.length - 1, Math.floor((p / 100) * sorted.length))
  ]
}
const sum = (values: number[]) => values.reduce((a, b) => a + b, 0)
const round = (value: number, digits = 2) =>
  Number.isFinite(value) ? Number(value.toFixed(digits)) : value

const metricsMap = async (cdp: CDPSession) => {
  const { metrics } = (await cdp.send("Performance.getMetrics")) as {
    metrics: { name: string; value: number }[]
  }
  return Object.fromEntries(metrics.map((m) => [m.name, m.value]))
}
const heap = async (cdp: CDPSession) => {
  await cdp.send("HeapProfiler.collectGarbage")
  await cdp.send("HeapProfiler.collectGarbage")
  return (await cdp.send("Runtime.getHeapUsage")) as {
    usedSize: number
    totalSize: number
    backingStorageSize?: number
    embedderHeapUsedSize?: number
  }
}

const order = (run: number): Engine[] =>
  run % 2 === 0 ? ENGINES : [...ENGINES].reverse()

const results: Record<string, unknown> = {
  config: {
    RUNS,
    CPU,
    CHUNK,
    INTERVAL,
    BROWSER,
    startedAt: new Date().toISOString(),
  },
}

// --- CSP: does Words load under the desktop shell's policy? -----------------------
if (ONLY.has("csp")) {
  const csp: Record<string, unknown> = {}
  for (const mode of ["none", "desktop", "desktop-wasm"]) {
    const { page, context, info, errors } = await open(
      "words",
      mode === "none" ? "" : `&csp=${mode}`
    )
    const rendered = await page.evaluate(async () => {
      const bench = (
        window as unknown as {
          __bench: { renderParity(): Promise<Record<string, { html: string }>> }
        }
      ).__bench
      const out = await bench.renderParity()
      return {
        codeBlocks: document.querySelectorAll(".code-block-wrapper").length,
        wordsRoots: document.querySelectorAll('[data-markdown="root"]').length,
        fixtures: Object.keys(out).length,
      }
    })
    csp[mode] = { info, rendered, errors: errors.slice(0, 5) }
    await context.close()
  }
  results.csp = csp
  console.log("csp:", JSON.stringify(csp, null, 1))
}

// --- parity -------------------------------------------------------------------
if (ONLY.has("parity")) {
  const parity: Record<string, unknown> = {}
  for (const engine of ENGINES) {
    const { page, context, info, errors } = await open(engine)
    const out = await bench<Record<string, { html: string; text: string }>>(
      page,
      "renderParity"
    )
    const dir = join(OUT, `parity-${BROWSER}`, engine)
    mkdirSync(dir, { recursive: true })
    for (const name of Object.keys(out)) {
      const section = page.locator(`section[data-fixture="${name}"]`)
      await section.screenshot({ path: join(dir, `${name}.png`) })
    }
    await page.screenshot({ path: join(dir, "_all.png"), fullPage: true })
    parity[engine] = { info, errors, fixtures: out }
    await context.close()
  }
  results.parity = parity
  writeFileSync(
    join(OUT, `parity-${BROWSER}.json`),
    JSON.stringify(parity, null, 2)
  )
  console.log(`parity: wrote ${join(OUT, `parity-${BROWSER}.json`)}`)
}

// --- xss ------------------------------------------------------------------------
if (ONLY.has("xss")) {
  const xss: Record<string, unknown> = {}
  for (const engine of ENGINES) {
    const { page, context, info, errors } = await open(engine)
    xss[engine] = {
      info,
      errors,
      ...(await bench<Record<string, unknown>>(page, "renderXss")),
    }
    await context.close()
  }
  results.xss = xss
  writeFileSync(join(OUT, `xss-${BROWSER}.json`), JSON.stringify(xss, null, 2))
  console.log("xss:", JSON.stringify(xss, null, 1).slice(0, 4000))
}

// --- per-chunk render cost --------------------------------------------------------
type ChunkRun = {
  chunks: number
  script: number[]
  withLayout: number[]
  finalText: number
  mutatedInWindow: number
  mutatedLate: number
}
if (ONLY.has("chunks")) {
  const fixtures = ["shortReply", "longMixed", "longCode", "bigTable"]
  const chunks: Record<string, Record<Engine, ChunkRun[]>> = {}
  for (const fixture of fixtures) {
    chunks[fixture] = { marked: [], words: [] }
    for (let run = 0; run < RUNS; run++)
      for (const engine of order(run)) {
        const { page, context, cdp } = await open(engine, "&throttle=0")
        if (cdp && CPU > 1)
          await cdp.send("Emulation.setCPUThrottlingRate", { rate: CPU })
        const out = await bench<ChunkRun>(page, "perChunk", fixture, CHUNK)
        chunks[fixture][engine].push(out)
        await context.close()
        console.log(
          `chunks ${fixture} ${engine} run ${run}: median ${round(median(out.script), 3)} ms, total ${round(sum(out.withLayout))} ms`
        )
      }
  }
  const summary: Record<string, unknown> = {}
  for (const [fixture, byEngine] of Object.entries(chunks)) {
    summary[fixture] = Object.fromEntries(
      ENGINES.map((engine) => {
        const runs = byEngine[engine]
        // Per run: median and p95 per chunk, the last 10% of chunks (the
        // long end of the message), and the total. Then the median over runs.
        const per = runs.map((r) => {
          const tail = r.withLayout.slice(Math.floor(r.withLayout.length * 0.9))
          return {
            medianScript: median(r.script),
            medianWithLayout: median(r.withLayout),
            p95WithLayout: percentile(r.withLayout, 95),
            maxWithLayout: Math.max(...r.withLayout),
            tailMedianWithLayout: median(tail),
            totalWithLayout: sum(r.withLayout),
            finalText: r.finalText,
            mutatedInWindow: r.mutatedInWindow,
            mutatedLate: r.mutatedLate,
          }
        })
        const pick = (key: keyof (typeof per)[number]) =>
          round(median(per.map((p) => p[key])), 3)
        return [
          engine,
          {
            runs: runs.length,
            chunks: runs[0]?.chunks,
            medianScriptMs: pick("medianScript"),
            medianWithLayoutMs: pick("medianWithLayout"),
            p95WithLayoutMs: pick("p95WithLayout"),
            maxWithLayoutMs: pick("maxWithLayout"),
            tailMedianWithLayoutMs: pick("tailMedianWithLayout"),
            totalWithLayoutMs: pick("totalWithLayout"),
            finalTextChars: pick("finalText"),
            chunksRenderedInWindow: pick("mutatedInWindow"),
            chunksRenderedLate: pick("mutatedLate"),
          },
        ]
      })
    )
  }
  results.chunks = summary
  writeFileSync(join(OUT, `chunks-raw-${BROWSER}.json`), JSON.stringify(chunks))
  console.log("chunks summary:", JSON.stringify(summary, null, 1))
}

// --- production-like streaming -------------------------------------------------------
type StreamRun = {
  chunks: number
  durationMs: number
  frames: number[]
  longTasks: number[]
  domNodes: number
  finalText: number
}
if (ONLY.has("stream")) {
  const fixtures = ["longMixed", "longCode"]
  const stream: Record<string, Record<Engine, unknown[]>> = {}
  for (const fixture of fixtures) {
    stream[fixture] = { marked: [], words: [] }
    for (let run = 0; run < RUNS; run++)
      for (const engine of order(run)) {
        const { page, context, cdp } = await open(engine)
        if (cdp && CPU > 1)
          await cdp.send("Emulation.setCPUThrottlingRate", { rate: CPU })
        const heapBefore = cdp ? await heap(cdp) : undefined
        const before = cdp ? await metricsMap(cdp) : undefined
        const out = await bench<StreamRun>(
          page,
          "stream",
          fixture,
          CHUNK,
          INTERVAL
        )
        const after = cdp ? await metricsMap(cdp) : undefined
        const heapAfter = cdp ? await heap(cdp) : undefined
        const vsync = 1000 / 60
        const dropped = sum(
          out.frames.map((d) => Math.max(0, Math.round(d / vsync) - 1))
        )
        const delta = (key: string) =>
          before && after ? (after[key] - before[key]) * 1000 : NaN
        const record = {
          durationMs: round(out.durationMs),
          frames: out.frames.length,
          frameP50Ms: round(median(out.frames)),
          frameP95Ms: round(percentile(out.frames, 95)),
          frameMaxMs: round(Math.max(...out.frames)),
          droppedFrames: dropped,
          droppedPct: round((100 * dropped) / (dropped + out.frames.length)),
          framesOver50Ms: out.frames.filter((d) => d > 50).length,
          longTasks: out.longTasks.length,
          longTaskMs: round(sum(out.longTasks)),
          totalBlockingMs: round(
            sum(out.longTasks.map((d) => Math.max(0, d - 50)))
          ),
          taskMs: round(delta("TaskDuration")),
          scriptMs: round(delta("ScriptDuration")),
          layoutMs: round(delta("LayoutDuration")),
          styleMs: round(delta("RecalcStyleDuration")),
          heapBeforeMB: heapBefore
            ? round(heapBefore.usedSize / 2 ** 20, 3)
            : NaN,
          heapAfterMB: heapAfter ? round(heapAfter.usedSize / 2 ** 20, 3) : NaN,
          backingStoreAfterMB:
            heapAfter?.backingStorageSize !== undefined
              ? round(heapAfter.backingStorageSize / 2 ** 20, 3)
              : NaN,
          domNodes: out.domNodes,
          finalText: out.finalText,
        }
        stream[fixture][engine].push(record)
        await context.close()
        console.log(
          `stream ${fixture} ${engine} run ${run}:`,
          JSON.stringify(record)
        )
      }
  }
  const summary: Record<string, unknown> = {}
  for (const [fixture, byEngine] of Object.entries(stream)) {
    summary[fixture] = Object.fromEntries(
      ENGINES.map((engine) => {
        const runs = byEngine[engine] as Record<string, number>[]
        const keys = Object.keys(runs[0] ?? {})
        return [
          engine,
          Object.fromEntries(
            keys.map((key) => [key, round(median(runs.map((r) => r[key])), 3)])
          ),
        ]
      })
    )
  }
  results.stream = summary
  writeFileSync(
    join(OUT, `stream-raw-${BROWSER}.json`),
    JSON.stringify(stream, null, 2)
  )
  console.log("stream summary:", JSON.stringify(summary, null, 1))
}

results.finishedAt = new Date().toISOString()
writeFileSync(
  join(OUT, `results-${BROWSER}.json`),
  JSON.stringify(results, null, 2)
)
await browser.close()
server.stop()
console.log(`done: ${join(OUT, `results-${BROWSER}.json`)}`)
