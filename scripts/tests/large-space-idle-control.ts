#!/usr/bin/env bun
/** DITTO-2802: measure CDP's own idle CPU cost, without loading Ditto.
 * Linux only. Three fresh contexts per rate; fixed 5 s quieting + 10 s sample.
 * This diagnostic cannot pass the app's performance budgets or be subtracted
 * from an app sample as if its cost were a constant.
 */
import { chromium } from "playwright"
import { execFileSync } from "node:child_process"
import { createHash } from "node:crypto"
import { cpus, totalmem } from "node:os"
import { mkdirSync, readFileSync, writeFileSync } from "node:fs"
import { dirname } from "node:path"

if (process.platform !== "linux")
  throw new Error("The idle control requires Linux process CPU counters")
const sourceSHA = process.env.BENCHMARK_SHA
if (!sourceSHA || !/^[0-9a-f]{40}$/.test(sourceSHA))
  throw new Error("BENCHMARK_SHA must identify the full committed source SHA")
const output = process.env.LS_CONTROL_OUT
if (!output) throw new Error("LS_CONTROL_OUT is required")
const hz = Number(execFileSync("getconf", ["CLK_TCK"], { encoding: "utf8" }))
if (!Number.isFinite(hz) || hz <= 0)
  throw new Error("Kernel CPU clock rate unavailable")
const readCpu = (pids: number[]) => ({
  at: performance.now(),
  ticks: pids.reduce((sum, pid) => {
    const stat = readFileSync(`/proc/${pid}/stat`, "utf8")
    const fields = stat
      .slice(stat.lastIndexOf(")") + 2)
      .trim()
      .split(/\s+/)
    const ticks = Number(fields[11]) + Number(fields[12])
    if (!Number.isFinite(ticks)) throw new Error("Invalid renderer CPU ticks")
    return sum + ticks
  }, 0),
})
const records: Array<Record<string, unknown>> = []
const browser = await chromium.launch({
  executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH || undefined,
})
const browserCDP = await browser.newBrowserCDPSession()
const save = () => {
  mkdirSync(dirname(output), { recursive: true })
  writeFileSync(
    output,
    JSON.stringify(
      {
        diagnostic: true,
        acceptanceEligible: false,
        sourceSHA,
        harnessSHA256: createHash("sha256")
          .update(readFileSync(import.meta.filename))
          .digest("hex"),
        browserVersion: browser.version(),
        hardware: {
          cpu: cpus()[0]?.model,
          cores: cpus().length,
          totalMemoryBytes: totalmem(),
        },
        content: "Empty HTML document; no app, scripts, timers or animations",
        profiles: [1, 4, 6],
        runsPerProfile: 3,
        quietingMs: 5000,
        sampleMs: 10000,
        records,
      },
      null,
      2
    )
  )
}
try {
  for (const cpu of [1, 4, 6]) {
    for (let run = 1; run <= 3; run++) {
      const context = await browser.newContext({
        viewport: { width: 1440, height: 900 },
      })
      try {
        const page = await context.newPage()
        await page.setContent(
          "<!doctype html><html><head><title>DITTO-2802 blank control</title></head><body></body></html>"
        )
        const cdp = await context.newCDPSession(page)
        await cdp.send("Performance.enable")
        await cdp.send("Emulation.setCPUThrottlingRate", { rate: cpu })
        await page.waitForTimeout(5000)
        const { processInfo } = await browserCDP.send(
          "SystemInfo.getProcessInfo"
        )
        const pids = processInfo
          .filter((p) => p.type === "renderer")
          .map((p) => p.id)
        if (!pids.length) throw new Error("No dedicated control renderer")
        const beforeMetrics = await cdp.send("Performance.getMetrics")
        const before = readCpu(pids)
        await page.waitForTimeout(10000)
        const after = readCpu(pids)
        const afterMetrics = await cdp.send("Performance.getMetrics")
        const metric = (result: typeof afterMetrics, name: string) =>
          result.metrics.find((m) => m.name === name)?.value ?? NaN
        const record = {
          cpu,
          run,
          rendererPIDs: pids,
          wallMs: after.at - before.at,
          cpuSeconds: (after.ticks - before.ticks) / hz,
          rendererCpuPercentOneCore:
            (100 * (after.ticks - before.ticks)) /
            hz /
            ((after.at - before.at) / 1000),
          mainThreadTaskTimeMs:
            1000 *
            (metric(afterMetrics, "TaskDuration") -
              metric(beforeMetrics, "TaskDuration")),
        }
        records.push(record)
        save()
        console.log(JSON.stringify(record))
      } finally {
        await context.close()
      }
    }
  }
} finally {
  save()
  await browser.close()
}
