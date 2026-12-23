#!/usr/bin/env node
// Cold-launch A/B for installed Android builds of the real Capacitor app.
//
//   node scripts/tests/native-android-perf-launch.mjs --apk base=a.apk --apk r8=b.apk \
//     [--samples 8] [--rounds 2] [--settle 2500] [--out launches.jsonl]
//
// Builds share one application id, so they alternate in blocks (A B, B A, ...)
// and each install is compiled with its bundled profile first, as Play does.
// Timings are read over WebView DevTools only after the launch has settled, so
// attaching does not slow the launch being measured. The build needs
// `android.webContentsDebuggingEnabled` in the synced capacitor.config.json.
import { execFileSync } from "node:child_process"
import { appendFileSync } from "node:fs"
import { homedir } from "node:os"
import { parseArgs } from "node:util"

import WebSocket from "ws"

const { values } = parseArgs({
  options: {
    apk: { type: "string", multiple: true },
    samples: { type: "string", default: "8" },
    rounds: { type: "string", default: "2" },
    settle: { type: "string", default: "2500" },
    package: { type: "string", default: "ai.omniaura.ditto" },
    out: { type: "string" },
    port: { type: "string", default: "9333" },
  },
})
const ADB =
  process.env.ADB ?? `${homedir()}/Library/Android/sdk/platform-tools/adb`
const pkg = values.package
const port = Number(values.port)
const adb = (...args) =>
  execFileSync(ADB, args, { encoding: "utf8", timeout: 120_000 })
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))

const READ = `(async () => {
  const buffered = (type) => new Promise((resolve) => {
    const seen = []
    try {
      new PerformanceObserver((list) => seen.push(...list.getEntries())).observe({ type, buffered: true })
    } catch {}
    setTimeout(() => resolve(seen), 50)
  })
  const [lcp, tasks] = await Promise.all([buffered("largest-contentful-paint"), buffered("longtask")])
  const fcp = performance.getEntriesByName("first-contentful-paint")[0]
  return {
    timeOrigin: performance.timeOrigin,
    path: location.pathname,
    fcp: fcp ? fcp.startTime : null,
    lcp: lcp.length ? lcp.at(-1).startTime : null,
    longTaskMs: tasks.reduce((sum, t) => sum + t.duration, 0),
    longTaskMax: tasks.reduce((max, t) => Math.max(max, t.duration), 0),
    text: document.body.innerText.length,
  }
})()`

async function readPage(pid) {
  adb("forward", `tcp:${port}`, `localabstract:webview_devtools_remote_${pid}`)
  const pages = await (await fetch(`http://127.0.0.1:${port}/json`)).json()
  const page = pages.find((p) => p.type === "page")
  if (!page) throw new Error("No inspectable page")
  const socket = new WebSocket(page.webSocketDebuggerUrl)
  await new Promise((resolve, reject) => {
    socket.once("open", resolve)
    socket.once("error", reject)
  })
  try {
    return await new Promise((resolve, reject) => {
      socket.once("error", reject)
      socket.once("close", () => reject(new Error("DevTools socket closed")))
      socket.on("message", (raw) => {
        const reply = JSON.parse(raw)
        if (reply.id !== 1) return
        const value = reply.result?.result?.value
        if (value) resolve(value)
        else reject(new Error(JSON.stringify(reply)))
      })
      socket.send(
        JSON.stringify({
          id: 1,
          method: "Runtime.evaluate",
          params: { expression: READ, awaitPromise: true, returnByValue: true },
        })
      )
    })
  } finally {
    socket.close()
  }
}

async function launch(label, round, sample) {
  adb("shell", "am", "force-stop", pkg)
  await sleep(1000)
  const out = adb("shell", `date +%s%3N; am start -W -n ${pkg}/.MainActivity`)
  const startedAt = Number(out.split("\n")[0])
  const activityMs = Number(out.match(/TotalTime: (\d+)/)?.[1])
  await sleep(Number(values.settle))
  const pid = adb("shell", "pidof", pkg).trim()
  const memory = adb("shell", "dumpsys", "meminfo", pid)
  const page = await readPage(pid)
  const origin = page.timeOrigin - startedAt
  const paintMs = (time) => (time === null ? null : Math.round(origin + time))
  return {
    label,
    round,
    sample,
    activityMs,
    navigationMs: Math.round(origin),
    fcpMs: paintMs(page.fcp),
    lcpMs: paintMs(page.lcp),
    longTaskMs: Math.round(page.longTaskMs),
    longTaskMax: Math.round(page.longTaskMax),
    pssMb: Math.round(Number(memory.match(/TOTAL PSS:\s+(\d+)/)?.[1]) / 1024),
    textLength: page.text,
    path: page.path,
  }
}

const builds = (values.apk ?? []).map((entry) => {
  const split = entry.indexOf("=")
  return { label: entry.slice(0, split), file: entry.slice(split + 1) }
})
if (!builds.length) throw new Error("Pass at least one --apk label=path")

const rows = []
for (let round = 0; round < Number(values.rounds); round++) {
  for (const { label, file } of round % 2 ? [...builds].reverse() : builds) {
    adb("install", "-r", file)
    adb("shell", "cmd", "package", "compile", "-m", "speed-profile", "-f", pkg)
    // The first launch after an install does one-time work; discard it.
    for (let sample = -1; sample < Number(values.samples); sample++) {
      const row = await launch(label, round, sample)
      if (sample < 0) continue
      rows.push(row)
      if (values.out) appendFileSync(values.out, `${JSON.stringify(row)}\n`)
    }
  }
}

const quantile = (sorted, q) => sorted[Math.floor((sorted.length - 1) * q)]
for (const { label } of builds) {
  const own = rows.filter((row) => row.label === label)
  const summary = {}
  for (const key of [
    "activityMs",
    "navigationMs",
    "fcpMs",
    "lcpMs",
    "longTaskMs",
    "longTaskMax",
    "pssMb",
  ]) {
    const sorted = own
      .map((row) => row[key])
      .filter((value) => value !== null)
      .sort((a, b) => a - b)
    const missing = own.length - sorted.length
    summary[key] = sorted.length
      ? `${quantile(sorted, 0.5)} (${quantile(sorted, 0.25)}-${quantile(sorted, 0.75)})`
      : "none"
    if (missing) summary[key] += `, ${missing} missing`
  }
  console.log(label, `n=${own.length}`, JSON.stringify(summary))
}
