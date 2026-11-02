// Trajectory-ingest benchmark for the desktop local index (DITTO-1460).
//
// Builds a synthetic ~/.codex tree shaped like the DITTO-1458 worst case: most
// bytes are tool output, a few rollouts are huge, and many rollouts sit in both
// sessions/ and archived_sessions/. Then measures one MemoryStore build:
//
//   node scripts/desktop/bench-trajectory-ingest.mjs fixture <dir> [--scale N]
//   node scripts/desktop/bench-trajectory-ingest.mjs run <memory.cjs> <dir> <data-dir>
//
// `run` reports JSON: cold scan(s) until nothing is deferred, a rescan with no
// changes, and a rescan after one turn is appended to the largest rollout.
// Each phase records wall time, bytes read from disk, the longest event-loop
// stall (main-thread blocking) and peak RSS. Fixture text is generated; it
// contains no user data. The full ~/code-shaped benchmark is DITTO-1462.

import fs from "node:fs"
import path from "node:path"
import { createRequire } from "node:module"
import { monitorEventLoopDelay } from "node:perf_hooks"

const [mode, ...rest] = process.argv.slice(2)

function uuid(seed) {
  const hex = (n, width) => n.toString(16).padStart(width, "0").slice(-width)
  return `${hex(0x0199a000 + seed, 8)}-${hex(seed, 4)}-7${hex(seed, 3)}-8${hex(seed * 7, 3)}-${hex(seed * 2654435761, 12)}`
}

function message(role, text) {
  return JSON.stringify({
    timestamp: "2026-10-25T10:00:00.000Z",
    type: "response_item",
    payload: {
      type: "message",
      role,
      content: [{ type: role === "user" ? "input_text" : "output_text", text }],
    },
  })
}

function toolOutput(seed, bytes) {
  const word = `tool-${seed.toString(36)} `
  return JSON.stringify({
    timestamp: "2026-10-25T10:00:00.000Z",
    type: "response_item",
    payload: {
      type: "function_call_output",
      call_id: `call_${seed}`,
      output: word.repeat(Math.ceil(bytes / word.length)),
    },
  })
}

// Writes one rollout of roughly `bytes`: user turn, tool outputs, answer.
function writeRollout(file, seed, bytes) {
  const fd = fs.openSync(file, "w")
  let written = 0
  let turn = 0
  try {
    while (written < bytes) {
      const lines = [
        message(
          "user",
          `Rollout ${seed} question ${turn}: fix flaky test number ${turn} in module m${seed % 97}`
        ),
        toolOutput(seed * 1000 + turn, 24 * 1024),
        toolOutput(seed * 1000 + turn + 500, 16 * 1024),
        message(
          "assistant",
          `Rollout ${seed} answer ${turn}: patched m${seed % 97} and verified the test passes.`
        ),
      ]
      const chunk = lines.join("\n") + "\n"
      fs.writeSync(fd, chunk)
      written += Buffer.byteLength(chunk)
      turn++
    }
  } finally {
    fs.closeSync(fd)
  }
}

function fixture(dir, scale) {
  const sessions = path.join(dir, "sessions", "2026", "10", "25")
  const archived = path.join(dir, "archived_sessions")
  fs.mkdirSync(sessions, { recursive: true })
  fs.mkdirSync(archived, { recursive: true })
  const plan = [
    ...Array.from({ length: 2 }, () => 384 * 1024 * 1024 * scale),
    ...Array.from(
      { length: 200 },
      (_, i) => (1 + (i % 7)) * 1024 * 1024 * scale
    ),
  ]
  let unique = 0
  let onDisk = 0
  plan.forEach((bytes, i) => {
    const name = `rollout-2026-10-25T10-00-${String(i).padStart(4, "0")}-${uuid(i + 1)}.jsonl`
    const file = path.join(sessions, name)
    writeRollout(file, i + 1, bytes)
    const size = fs.statSync(file).size
    unique += size
    onDisk += size
    // Two in three rollouts (and one of the huge ones) also live in the archive.
    if (i === 0 || (i >= 2 && i % 3 !== 0)) {
      fs.copyFileSync(file, path.join(archived, name))
      onDisk += size
    }
  })
  console.log(
    JSON.stringify({
      rollouts: plan.length,
      uniqueBytes: unique,
      onDiskBytes: onDisk,
    })
  )
}

function readBytes() {
  try {
    const io = fs.readFileSync("/proc/self/io", "utf8")
    return Number(io.match(/^rchar: (\d+)/m)[1])
  } catch {
    return null
  }
}

function dbBytes(dataDir) {
  return fs
    .readdirSync(dataDir)
    .filter((name) => name.startsWith("local-memory.sqlite"))
    .reduce((sum, name) => sum + fs.statSync(path.join(dataDir, name)).size, 0)
}

async function phase(name, fn) {
  const loop = monitorEventLoopDelay({ resolution: 10 })
  loop.enable()
  const bytesBefore = readBytes()
  const started = performance.now()
  const result = await fn()
  const ms = performance.now() - started
  loop.disable()
  return {
    phase: name,
    ms: Math.round(ms),
    readMB:
      bytesBefore === null
        ? null
        : Math.round((readBytes() - bytesBefore) / 1048576),
    maxStallMs: Math.round(loop.max / 1e6),
    ...result,
  }
}

async function run(modulePath, dir, dataDir) {
  const { MemoryStore } = createRequire(import.meta.url)(
    path.resolve(modulePath)
  )
  fs.rmSync(dataDir, { recursive: true, force: true })
  const store = new MemoryStore(dataDir)
  const options = {
    roots: [],
    trajectoryRoots: [
      ["codex", path.join(dir, "sessions")],
      ["codex", path.join(dir, "archived_sessions")],
    ],
  }
  const phases = []
  phases.push(
    await phase("cold", async () => {
      let scans = 0
      let indexed = 0
      let result
      do {
        result = await store.scan(options)
        indexed += result.codex
        scans++
      } while (result.deferred && scans < 100)
      return { scans, indexed, deferred: Boolean(result.deferred) }
    })
  )
  phases.push(
    await phase("rescan-unchanged", async () => ({
      indexed: (await store.scan(options)).codex,
    }))
  )
  const largest = fs
    .readdirSync(path.join(dir, "sessions", "2026", "10", "25"))
    .map((name) => path.join(dir, "sessions", "2026", "10", "25", name))
    .sort((a, b) => fs.statSync(b).size - fs.statSync(a).size)[0]
  const archivedCopy = path.join(
    dir,
    "archived_sessions",
    path.basename(largest)
  )
  const appended =
    message("user", "Appended question after the benchmark baseline") + "\n"
  // Truncate back afterwards so the fixture stays the same input for every run.
  const touched = [largest, archivedCopy]
    .filter((file) => fs.existsSync(file))
    .map((file) => [file, fs.statSync(file).size])
  try {
    for (const [file] of touched) fs.appendFileSync(file, appended)
    phases.push(
      await phase("rescan-after-append", async () => ({
        indexed: (await store.scan(options)).codex,
      }))
    )
  } finally {
    for (const [file, size] of touched) fs.truncateSync(file, size)
  }
  const docs = store.db
    .prepare("SELECT COUNT(*) AS n FROM docs WHERE source='codex'")
    .get().n
  const keys = store.db
    .prepare("SELECT COUNT(DISTINCT path) AS n FROM docs WHERE source='codex'")
    .get().n
  store.close()
  console.log(
    JSON.stringify({
      module: modulePath,
      docs,
      trajectories: keys,
      dbMB: Math.round(dbBytes(dataDir) / 1048576),
      peakRssMB: Math.round(process.resourceUsage().maxRSS / 1024),
      phases,
    })
  )
}

const scale = rest.includes("--scale")
  ? Number(rest[rest.indexOf("--scale") + 1])
  : 1
if (
  mode === "fixture" &&
  rest[0] &&
  rest[0] !== "--scale" &&
  Number.isFinite(scale) &&
  scale > 0
) {
  fixture(rest[0], scale)
} else if (mode === "run" && rest.length >= 3) {
  await run(rest[0], rest[1], rest[2])
} else {
  console.error(
    "usage: fixture <dir> [--scale N] | run <memory.cjs> <dir> <data-dir>"
  )
  process.exit(2)
}
