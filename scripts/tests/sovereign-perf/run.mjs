/**
 * Measures what Sovereign Memory costs on this device, in a real browser.
 *
 *   bun run perf:sovereign
 *
 * It runs the app's own vault, encrypted store, search index and model in
 * Chromium against an in-memory relay with synthetic memories. No account,
 * network or server is involved, so it says nothing about the backend.
 *
 * Options (environment):
 *   PERF_MEMORIES  1000,10000   vault sizes (about 1.7 KB of text each)
 *   PERF_LATENCY   70           milliseconds per simulated request
 *   PERF_ANSWER    0            extra milliseconds for the model's answer
 *   PERF_TYPING    4000         milliseconds spent typing after a later unlock
 *   PERF_CPU       1            CPU slowdown
 *   PERF_RUNS      3            repeats; medians are reported
 *   PERF_OUT       .tmp/sovereign-perf.json
 *
 * Numbers from different machines are not comparable, so measure before and
 * after on the same one.
 */
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  rmSync,
  writeFileSync,
} from "node:fs"
import { tmpdir } from "node:os"
import { dirname, join, resolve } from "node:path"
import { fileURLToPath } from "node:url"
import { chromium } from "playwright"
import { build, preview } from "vite"
import { splitLargeAssetPlugin } from "../../build/split-large-asset.ts"

const env = process.env
const here = dirname(fileURLToPath(import.meta.url))
const root = resolve(here, "../../..")
const sizes = (env.PERF_MEMORIES || "1000,10000").split(",").map(Number)
const latency = Number(env.PERF_LATENCY ?? 70)
const answerMs = Number(env.PERF_ANSWER ?? 0)
const typingMs = Number(env.PERF_TYPING ?? 4000)
const cpu = Number(env.PERF_CPU || 1)
const runs = Number(env.PERF_RUNS || 3)
const out = env.PERF_OUT || join(root, ".tmp/sovereign-perf.json")
const outDir = mkdtempSync(join(tmpdir(), "sovereign-perf-"))
const systemChromium = "/opt/pw-browsers/chromium"
const median = (values) =>
  values.toSorted((a, b) => a - b)[Math.floor(values.length / 2)]

const config = {
  configFile: false,
  root: here,
  logLevel: "error",
  build: { outDir, emptyOutDir: true, target: "esnext" },
}
let server, browser
try {
  await build({
    ...config,
    plugins: [splitLargeAssetPlugin()],
    resolve: {
      alias: [
        { find: "@/lib/fetchDittoAPI", replacement: join(here, "api.ts") },
        { find: "@", replacement: join(root, "src") },
      ],
    },
  })
  server = await preview({ ...config, preview: { port: 0 } })
  browser = await chromium.launch(
    existsSync(chromium.executablePath()) || !existsSync(systemChromium)
      ? {}
      : { executablePath: systemChromium }
  )
  const report = []
  for (const memories of sizes) {
    const samples = []
    for (let i = 0; i < runs; i++) {
      const context = await browser.newContext()
      const page = await context.newPage()
      await page.goto(server.resolvedUrls.local[0])
      if (cpu > 1)
        await (
          await context.newCDPSession(page)
        ).send("Emulation.setCPUThrottlingRate", { rate: cpu })
      samples.push(
        await page.evaluate((options) => window.runSovereignPerf(options), {
          memories,
          latency,
          answerMs,
          typingMs,
        })
      )
      await context.close()
    }
    const rows = Object.keys(samples[0]).map((step) => ({
      memories,
      step,
      ms: median(samples.map((sample) => sample[step].ms)),
      "answer shown (ms)":
        median(samples.map((sample) => sample[step].answered)) ?? "",
      "longest freeze (ms)": median(
        samples.map((sample) => sample[step].longest)
      ),
      requests: median(samples.map((sample) => sample[step].calls)),
    }))
    console.table(rows)
    report.push({ memories, latency, answerMs, cpu, rows, samples })
  }
  mkdirSync(dirname(out), { recursive: true })
  writeFileSync(out, JSON.stringify(report, null, 2))
} finally {
  await browser?.close()
  await server?.close()
  rmSync(outDir, { recursive: true, force: true })
}
