#!/usr/bin/env bun
/** Attach only to our loopback simulator for separate, explicitly diagnostic captures.
 * LS_DEBUG_CDP=1 on simulator-large-space-perf exposes the isolated browser port.
 * CDP_URL=http://127.0.0.1:<port> SIMULATOR_URL=http://127.0.0.1:4175 \
 * LS_OUT_DIR=.tmp/ditto-2802/cdp bun scripts/tests/large-space-cdp-capture.ts
 * Captures change execution; never use their timings as acceptance samples.
 */
import { appendFileSync, mkdirSync, writeFileSync } from "node:fs"
import { join } from "node:path"

const root = new URL(process.env.CDP_URL ?? "http://127.0.0.1:9222")
const base = new URL(process.env.SIMULATOR_URL ?? "http://127.0.0.1:4173")
for (const url of [root, base]) {
  if (
    url.protocol !== "http:" ||
    !["127.0.0.1", "localhost", "[::1]"].includes(url.hostname)
  )
    throw new Error(
      "Diagnostics require an HTTP loopback browser and simulator"
    )
}
const directory = process.env.LS_OUT_DIR ?? ".tmp/ditto-2802/cdp"
mkdirSync(directory, { recursive: true })
const targets: unknown = await fetch(new URL("/json/list", root), {
  signal: AbortSignal.timeout(10000),
}).then((r) => r.json())
if (!Array.isArray(targets)) throw new Error("Invalid browser target list")
const target = targets.find((value) => {
  if (
    !value ||
    typeof value !== "object" ||
    value.type !== "page" ||
    typeof value.url !== "string"
  )
    return false
  const url = new URL(value.url)
  return (
    url.origin === base.origin &&
    ["large-space-20k", "large-space-50k"].includes(
      url.searchParams.get("scenario") ?? ""
    )
  )
})
if (!target || typeof target.webSocketDebuggerUrl !== "string")
  throw new Error("No matching synthetic simulator target")
const debuggerURL = new URL(target.webSocketDebuggerUrl)
if (debuggerURL.protocol !== "ws:" || debuggerURL.host !== root.host)
  throw new Error("Debugger must belong to the selected loopback browser")
const socket = new WebSocket(debuggerURL)
await new Promise<void>((resolve, reject) => {
  const timer = setTimeout(() => {
    try {
      socket.close()
    } catch {
      /* handshake has not completed */
    }
    reject(new Error("CDP connection timed out"))
  }, 10000)
  socket.addEventListener(
    "open",
    () => {
      clearTimeout(timer)
      resolve()
    },
    { once: true }
  )
  const failed = () => {
    clearTimeout(timer)
    reject(new Error("CDP connection failed"))
  }
  socket.addEventListener("error", failed, { once: true })
  socket.addEventListener("close", failed, { once: true })
})

let sequence = 0
const pending = new Map<
  number,
  {
    resolve: (value: any) => void
    reject: (error: Error) => void
    timer: ReturnType<typeof setTimeout>
  }
>()
let snapshotPath: string | undefined
let traceDone: ((value: { stream?: string }) => void) | undefined
socket.addEventListener("message", (event) => {
  const message = JSON.parse(String(event.data))
  if (message.id) {
    const request = pending.get(message.id)
    if (!request) return
    pending.delete(message.id)
    clearTimeout(request.timer)
    if (message.error) request.reject(new Error(JSON.stringify(message.error)))
    else request.resolve(message.result)
  } else if (
    message.method === "HeapProfiler.addHeapSnapshotChunk" &&
    snapshotPath
  ) {
    appendFileSync(snapshotPath, message.params.chunk)
  } else if (message.method === "Tracing.tracingComplete")
    traceDone?.(message.params)
})
function send(
  method: string,
  params: Record<string, unknown> = {},
  timeoutMs = 15_000
): Promise<any> {
  const id = ++sequence
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      pending.delete(id)
      reject(new Error(`CDP timeout: ${method}`))
    }, timeoutMs)
    pending.set(id, { resolve, reject, timer })
    socket.send(JSON.stringify({ id, method, params }))
  })
}
const errors: Record<string, string> = {}
let executionTerminated = false
const attempt = async <T>(
  name: string,
  action: () => Promise<T>
): Promise<T | undefined> => {
  try {
    return await action()
  } catch (error) {
    errors[name] = String(error)
    return undefined
  }
}
try {
  await send("Profiler.enable")
  await send("Profiler.start")
  await send("Tracing.start", {
    categories: "devtools.timeline,v8,disabled-by-default-v8.gc",
    transferMode: "ReturnAsStream",
  })
  console.log("Diagnostic CPU and trace capture started")
  await new Promise((resolve) => setTimeout(resolve, 10_000))
  const dom = await attempt("dom", () => send("Memory.getDOMCounters"))
  const heap = await attempt("heapUsage", () => send("Runtime.getHeapUsage"))
  const profile = await attempt("cpu", () => send("Profiler.stop"))
  if (profile)
    writeFileSync(
      join(directory, "freeze.cpuprofile"),
      JSON.stringify(profile.profile)
    )
  const state = await attempt("state", () =>
    send(
      "Runtime.evaluate",
      {
        expression:
          "JSON.stringify({queries:window.__dittoSimulator?.queryStates(),requests:window.__dittoSimRequests,scroll:window.__dittoChatScrollWrites})",
        returnByValue: true,
      },
      3000
    )
  )
  if (process.env.LS_CDP_TERMINATE === "1") {
    // Explicit diagnostic escape hatch for our wedged synthetic page only.
    await attempt("terminate", async () => {
      await send("Runtime.terminateExecution", {}, 5000)
      executionTerminated = true
    })
  }
  await attempt("snapshot", async () => {
    await send("HeapProfiler.enable")
    snapshotPath = join(directory, "freeze.heapsnapshot")
    writeFileSync(snapshotPath, "")
    await send(
      "HeapProfiler.takeHeapSnapshot",
      { reportProgress: false, captureNumericValue: true },
      120_000
    )
    snapshotPath = undefined
  })
  await attempt("trace", async () => {
    const completed = new Promise<{ stream?: string }>((resolve) => {
      traceDone = resolve
    })
    await send("Tracing.end")
    const result = await Promise.race([
      completed,
      new Promise<never>((_, reject) =>
        setTimeout(() => reject(new Error("Trace completion timed out")), 15000)
      ),
    ])
    if (!result.stream) throw new Error("Trace stream missing")
    const path = join(directory, "freeze.trace.json")
    writeFileSync(path, "")
    for (;;) {
      const chunk = await send("IO.read", { handle: result.stream })
      appendFileSync(
        path,
        chunk.base64Encoded ? Buffer.from(chunk.data, "base64") : chunk.data
      )
      if (chunk.eof) break
    }
    await send("IO.close", { handle: result.stream })
  })
  writeFileSync(
    join(directory, "capture.json"),
    JSON.stringify(
      {
        diagnostic: true,
        simulatorURL: target.url,
        dom,
        heap,
        state,
        errors,
        terminationRequested: process.env.LS_CDP_TERMINATE === "1",
        executionTerminated,
      },
      null,
      2
    )
  )
  console.log(
    `Diagnostic capture completed; errors=${Object.keys(errors).join(",") || "none"}`
  )
} finally {
  for (const request of pending.values()) {
    clearTimeout(request.timer)
    request.reject(new Error("Capture closed"))
  }
  pending.clear()
  socket.close()
}
process.exit(Object.keys(errors).length ? 2 : 0)
