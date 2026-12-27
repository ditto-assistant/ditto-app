// Trajectory-ingest benchmark for the desktop local index (DITTO-1460).
//
// Builds a synthetic ~/.codex tree shaped like the DITTO-1458 worst case: most
// bytes are tool output, a few rollouts are huge, and many rollouts sit in both
// sessions/ and archived_sessions/. Then measures one MemoryStore build:
//
//   node scripts/desktop/bench-trajectory-ingest.mjs fixture <dir> [--scale N]
//   node scripts/desktop/bench-trajectory-ingest.mjs run <memory.cjs> <dir> <data-dir>
//   node scripts/desktop/bench-trajectory-ingest.mjs fixture-sqlite <dir> [--scale N]
//   node scripts/desktop/bench-trajectory-ingest.mjs run-sqlite <memory.cjs> <dir> <data-dir>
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
import { DatabaseSync } from "node:sqlite"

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

function sqliteFixture(dir, scale) {
  fs.mkdirSync(dir, { recursive: true })
  const state = new DatabaseSync(path.join(dir, "state_5.sqlite"))
  const history = new DatabaseSync(path.join(dir, "thread_history_1.sqlite"))
  try {
    state.exec(
      "CREATE TABLE threads(id TEXT PRIMARY KEY,title TEXT,name TEXT,updated_at INTEGER,history_mode TEXT)"
    )
    history.exec(
      "CREATE TABLE thread_items(thread_id TEXT,rollout_ordinal INTEGER,item_type TEXT,item_json TEXT,created_at_ms INTEGER); CREATE UNIQUE INDEX idx_thread_items_page ON thread_items(thread_id,rollout_ordinal)"
    )
    const thread = state.prepare("INSERT INTO threads VALUES(?,?,?,?,?)")
    const item = history.prepare("INSERT INTO thread_items VALUES(?,?,?,?,?)")
    const turns = Math.max(1, Math.ceil(1000 * scale))
    const tool = JSON.stringify({
      type: "commandExecution",
      output: "Synthetic tool output. ".repeat(1200),
    })
    state.exec("BEGIN")
    history.exec("BEGIN")
    for (let i = 0; i < 202; i++) {
      const id = uuid(i + 1)
      thread.run(
        id,
        `Initial prompt ${i}`,
        `Renamed conversation ${i}`,
        1792922400,
        "paginated"
      )
      for (let turn = 0; turn < turns; turn++) {
        const ordinal = turn * 3
        item.run(
          id,
          ordinal,
          "userMessage",
          JSON.stringify({
            type: "userMessage",
            content: [{ type: "text", text: `Question ${i}/${turn}` }],
          }),
          1792922400000 + ordinal * 1000
        )
        item.run(
          id,
          ordinal + 1,
          "commandExecution",
          tool,
          1792922400000 + (ordinal + 1) * 1000
        )
        item.run(
          id,
          ordinal + 2,
          "agentMessage",
          JSON.stringify({
            type: "agentMessage",
            text: `Answer ${i}/${turn}`,
            phase: "final",
          }),
          1792922400000 + (ordinal + 2) * 1000
        )
      }
    }
    state.exec("COMMIT")
    history.exec("COMMIT")
    console.log(
      JSON.stringify({
        threads: 202,
        items: 202 * turns * 3,
        messages: 202 * turns * 2,
      })
    )
  } finally {
    state.close()
    history.close()
  }
}

async function runSQLite(modulePath, dir, dataDir) {
  const { MemoryStore } = createRequire(import.meta.url)(
    path.resolve(modulePath)
  )
  fs.mkdirSync(dataDir, { recursive: true })
  if (fs.existsSync(path.join(dataDir, "local-memory.sqlite")))
    throw new Error("Use a fresh data directory for the SQLite benchmark.")
  const store = new MemoryStore(dataDir)
  const options = { roots: [], trajectoryRoots: [], codexSQLiteRoots: [dir] }
  const scanAll = async () => {
    let scans = 0
    let indexed = 0
    let result
    do {
      result = await store.scan(options)
      indexed += result.codex
      if (result.skipped)
        throw new Error("SQLite fixture could not be scanned.")
    } while (++scans < 10000 && result.deferred)
    return { scans, indexed, deferred: Boolean(result.deferred) }
  }
  const phases = []
  try {
    phases.push(await phase("cold-sqlite", scanAll))
    phases.push(await phase("rescan-unchanged-sqlite", scanAll))
    const history = new DatabaseSync(path.join(dir, "thread_history_1.sqlite"))
    const last = history
      .prepare(
        "SELECT thread_id,MAX(rollout_ordinal) ordinal FROM thread_items WHERE thread_id=?"
      )
      .get(uuid(1))
    try {
      history.prepare("INSERT INTO thread_items VALUES(?,?,?,?,?)").run(
        last.thread_id,
        last.ordinal + 1,
        "agentMessage",
        JSON.stringify({
          type: "agentMessage",
          text: "Appended SQLite answer",
          phase: "final",
        }),
        1792922500000
      )
      phases.push(await phase("rescan-after-append-sqlite", scanAll))
    } finally {
      history
        .prepare(
          "DELETE FROM thread_items WHERE thread_id=? AND rollout_ordinal=?"
        )
        .run(last.thread_id, last.ordinal + 1)
      history.close()
    }
    console.log(
      JSON.stringify({
        docs: store.stats().codex,
        peakRssMB: Math.round(process.resourceUsage().maxRSS / 1024),
        phases,
      })
    )
  } finally {
    store.close()
  }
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
} else if (
  mode === "fixture-sqlite" &&
  rest[0] &&
  Number.isFinite(scale) &&
  scale > 0
) {
  sqliteFixture(rest[0], scale)
} else if (mode === "run-sqlite" && rest.length >= 3) {
  await runSQLite(rest[0], rest[1], rest[2])
} else {
  console.error(
    "usage: fixture[-sqlite] <dir> [--scale N] | run[-sqlite] <memory.cjs> <dir> <data-dir>"
  )
  process.exit(2)
}
