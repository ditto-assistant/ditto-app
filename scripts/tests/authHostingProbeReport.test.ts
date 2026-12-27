import { strict as assert } from "node:assert"
import { spawnSync } from "node:child_process"
import { mkdtempSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import test from "node:test"
import {
  emulatorOutput,
  type EmulatorRun,
  readProbeReport,
} from "./authHostingProbeReport"

const LOG = "/tmp/run/emulator.log"
const ended: EmulatorRun = { status: 0, signal: null, stdout: "", stderr: "" }

function withReport(
  contents: string | undefined,
  run: (path: string) => void
): void {
  const directory = mkdtempSync(join(tmpdir(), "hosting-probe-"))
  try {
    const path = join(directory, "report.json")
    if (contents !== undefined) writeFileSync(path, contents)
    run(path)
  } finally {
    rmSync(directory, { recursive: true, force: true })
  }
}

function failure(contents: string | undefined, run: EmulatorRun): string {
  let message = ""
  withReport(contents, (path) =>
    assert.throws(
      () => readProbeReport(path, run, LOG),
      (error: Error) => {
        message = error.message
        return true
      }
    )
  )
  return message
}

test("an emulator that fails to start reports its own status and output", () => {
  const run = spawnSync(
    process.execPath,
    ["-e", "console.error('port 5000 is taken'); process.exit(7)"],
    { encoding: "utf8" }
  )
  const message = failure(undefined, run)
  assert.match(message, /stopped before the probe ran/)
  assert.match(message, /Exit status: 7/)
  assert.match(message, /port 5000 is taken/)
  assert.ok(message.includes(LOG))
  assert.doesNotMatch(message, /ENOENT/)
})

test("a command that cannot start at all names the cause", () => {
  const run = spawnSync("ditto-no-such-command", [], { encoding: "utf8" })
  assert.equal(emulatorOutput(run), "")
  const message = failure(undefined, run)
  assert.match(message, /Exit status: none/)
  assert.match(message, /Cause: .*ditto-no-such-command/)
})

test("a timeout names the signal", () => {
  const run = spawnSync(process.execPath, ["-e", "setInterval(() => {}, 99)"], {
    encoding: "utf8",
    timeout: 50,
  })
  const message = failure(undefined, run)
  assert.match(message, /SIGTERM/)
  assert.match(message, /Cause: .*ETIMEDOUT/)
})

test("a broken or incomplete report points at the saved log", () => {
  for (const contents of [
    "{ not json",
    "null",
    '{"passed":true}',
    '{"redirects":[],"unchanged":[]}',
  ]) {
    const message = failure(contents, ended)
    assert.match(message, /report/)
    assert.ok(message.includes("Full log: " + LOG))
  }
})

test("long output keeps only its end", () => {
  const message = failure(undefined, {
    ...ended,
    status: 1,
    stdout: "first line " + "x".repeat(50_000),
    stderr: " the real reason",
  })
  assert.ok(message.endsWith("the real reason"))
  assert.ok(message.length < 3_000)
})

test("a finished report is returned whether the probe passed or not", () => {
  for (const passed of [true, false]) {
    const report = { passed, redirects: [], unchanged: [], error: "why" }
    withReport(JSON.stringify(report), (path) =>
      assert.deepEqual(
        readProbeReport(path, { ...ended, status: passed ? 0 : 1 }, LOG),
        report
      )
    )
  }
})
