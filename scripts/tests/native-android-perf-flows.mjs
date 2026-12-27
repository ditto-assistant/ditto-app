#!/usr/bin/env node
// Screen-change, scroll, typing and memory samples for the installed Android
// app, driven by real touch and key events (`adb shell input`).
//
//   node scripts/tests/native-android-perf-flows.mjs --label before [--runs 3] [--cpu 4]
//
// Needs a simulator-data build with android.webContentsDebuggingEnabled, already
// installed. --cpu throttles the page's main thread to stand in for a phone.
import { execFileSync } from "node:child_process"
import { homedir } from "node:os"
import { parseArgs } from "node:util"

import WebSocket from "ws"

const { values } = parseArgs({
  options: {
    label: { type: "string", default: "run" },
    runs: { type: "string", default: "3" },
    cpu: { type: "string", default: "4" },
    package: { type: "string", default: "ai.omniaura.ditto" },
    port: { type: "string", default: "9335" },
  },
})
const ADB =
  process.env.ADB ?? `${homedir()}/Library/Android/sdk/platform-tools/adb`
const pkg = values.package
const adb = (...args) =>
  execFileSync(ADB, args, { encoding: "utf8", timeout: 60_000 })
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))

async function connect() {
  const pid = adb("shell", "pidof", pkg).trim()
  adb(
    "forward",
    `tcp:${values.port}`,
    `localabstract:webview_devtools_remote_${pid}`
  )
  const pages = await (
    await fetch(`http://127.0.0.1:${values.port}/json`)
  ).json()
  const socket = new WebSocket(
    pages.find((p) => p.type === "page").webSocketDebuggerUrl
  )
  await new Promise((resolve, reject) => {
    socket.once("open", resolve)
    socket.once("error", reject)
  })
  let id = 0
  const pending = new Map()
  let failure
  const fail = (error) => {
    failure ??= error
    for (const { reject } of pending.values()) reject(failure)
    pending.clear()
  }
  socket.on("error", fail)
  socket.on("close", () => fail(new Error("DevTools socket closed")))
  socket.on("message", (raw) => {
    const reply = JSON.parse(raw)
    pending.get(reply.id)?.resolve(reply)
    pending.delete(reply.id)
  })
  const send = (method, params = {}) =>
    new Promise((resolve, reject) => {
      if (failure) return reject(failure)
      pending.set(++id, { resolve, reject })
      socket.send(JSON.stringify({ id, method, params }))
    })
  const evaluate = async (expression) => {
    const reply = await send("Runtime.evaluate", {
      expression,
      awaitPromise: true,
      returnByValue: true,
    })
    if (reply.result?.exceptionDetails)
      throw new Error(JSON.stringify(reply.result.exceptionDetails))
    return reply.result?.result?.value
  }
  return { pid, send, evaluate, close: () => socket.close() }
}

// Records frame gaps, long tasks and input-to-paint until __probe.stop().
const START = `(() => {
  const s = { frames: [], tasks: [], events: [], on: true }
  let last = performance.now()
  const tick = (t) => { s.frames.push(t - last); last = t; if (s.on) requestAnimationFrame(tick) }
  requestAnimationFrame(tick)
  const observer = new PerformanceObserver((list) => {
    for (const e of list.getEntries())
      if (e.entryType === "longtask") s.tasks.push(e.duration)
      else if (/^(keydown|beforeinput|input|pointerup|click)$/.test(e.name)) s.events.push(e.duration)
  })
  observer.observe({ type: "longtask" })
  observer.observe({ type: "event", durationThreshold: 16 })
  window.__probe = { stop() {
    s.on = false
    observer.disconnect()
    const p = (list, q) => { const o = [...list].sort((a, b) => a - b); return o.length ? Math.round(o[Math.min(o.length - 1, Math.floor(o.length * q))]) : 0 }
    const f = s.frames.slice(1)
    return { frames: f.length, frameP95: p(f, 0.95), frameMax: p(f, 1), over50: f.filter((d) => d > 50).length,
      longTasks: s.tasks.length, longTaskMs: Math.round(s.tasks.reduce((a, b) => a + b, 0)), longTaskMax: p(s.tasks, 1),
      eventP50: p(s.events, 0.5), eventP95: p(s.events, 0.95), events: s.events.length }
  } }
})()`

const MESSAGES =
  '[data-message-id], .chat-message-item, [data-testid="chat-message"]'
const COMPOSER = '[data-testid="chat-composer-textarea"], textarea'
const waitFrame = (condition) => `new Promise((resolve) => {
  const t0 = performance.now()
  const check = () => {
    if (${condition}) requestAnimationFrame(() => resolve(Math.round(performance.now() - t0)))
    else if (performance.now() - t0 > 15000) resolve(null)
    else requestAnimationFrame(check)
  }
  check()
})`
const memory = (pid) =>
  Math.round(
    Number(
      adb("shell", "dumpsys", "meminfo", pid).match(/TOTAL PSS:\s+(\d+)/)?.[1]
    ) / 1024
  )

async function run() {
  adb("shell", "am", "force-stop", pkg)
  await sleep(500)
  adb("shell", "am", "start", "-W", "-n", `${pkg}/.MainActivity`)
  await sleep(2500)
  const page = await connect()
  const result = { homePss: memory(page.pid) }
  await page.send("Emulation.setCPUThrottlingRate", {
    rate: Number(values.cpu),
  })

  await page.evaluate(START)
  result.openLongChatMs = await page.evaluate(`(async () => {
    const wait = ${waitFrame(`document.querySelectorAll('${MESSAGES}').length > 0`)}
    window.__dittoSimulator?.openThread?.("sim-history-long")
    return wait
  })()`)
  await sleep(1500)
  result.open = await page.evaluate("__probe.stop()")
  result.rows = await page.evaluate(
    `document.querySelectorAll('${MESSAGES}').length`
  )

  await page.evaluate(START)
  for (let i = 0; i < 4; i++) {
    adb("shell", "input", "swipe", "540", "700", "540", "1700", "120")
    await sleep(500)
  }
  for (let i = 0; i < 4; i++) {
    adb("shell", "input", "swipe", "540", "1700", "540", "700", "120")
    await sleep(500)
  }
  result.scroll = await page.evaluate("__probe.stop()")

  const box = await page.evaluate(`(() => {
    const el = [...document.querySelectorAll('${COMPOSER}')].find((e) => e.getBoundingClientRect().height > 8)
    if (!el) return null
    const r = el.getBoundingClientRect(), d = devicePixelRatio
    return { x: Math.round((r.left + r.width / 2) * d), y: Math.round((r.top + r.height / 2) * d), top: screen.height * d - innerHeight * d }
  })()`)
  if (box) {
    await page.evaluate(START)
    // The page starts below the status bar on some builds; tap via the page.
    await page.evaluate(
      `[...document.querySelectorAll('${COMPOSER}')].find((e) => e.getBoundingClientRect().height > 8).focus()`
    )
    adb("shell", "input", "tap", String(box.x), String(box.y))
    await sleep(1500)
    result.keyboard = await page.evaluate("__probe.stop()")
    await page.evaluate(START)
    for (const word of ["checking", "phone", "typing", "delay", "today"])
      adb("shell", "input", "text", `${word}%s`)
    await sleep(700)
    result.typing = await page.evaluate("__probe.stop()")
    result.typed = await page.evaluate(
      `(document.activeElement?.value ?? document.activeElement?.innerText ?? "").length`
    )
  }
  await page.send("Emulation.setCPUThrottlingRate", { rate: 1 })
  result.chatPss = memory(page.pid)
  page.close()
  return result
}

const results = []
for (let i = 0; i < Number(values.runs); i++) {
  results.push(await run())
  console.log(JSON.stringify({ label: values.label, run: i, ...results[i] }))
}
