// node --test scripts/desktop/apple-online-check.test.mjs
import assert from "node:assert/strict"
import { spawnSync } from "node:child_process"
import { mkdtempSync, readFileSync, writeFileSync, chmodSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import test from "node:test"
import { fileURLToPath } from "node:url"

const helper = fileURLToPath(
  new URL("./apple-online-check.sh", import.meta.url)
)
const lost =
  'error is Error Domain=NSURLErrorDomain Code=-1005 "The network connection was lost."\nCloudKit\'s response is inconsistent with expections: (null)\nThe validate action failed! Error 68.'

// A fake `xcrun stapler validate` that prints `outputs[n]` and exits with
// `codes[n]` on its n-th call, counting calls in a file.
function fakeTool(outputs, codes) {
  const dir = mkdtempSync(join(tmpdir(), "apple-check-"))
  const count = join(dir, "count")
  writeFileSync(count, "0")
  const tool = join(dir, "tool.mjs")
  writeFileSync(
    tool,
    `import { readFileSync, writeFileSync } from "node:fs"
const n = Number(readFileSync(${JSON.stringify(count)}, "utf8"))
writeFileSync(${JSON.stringify(count)}, String(n + 1))
const outputs = ${JSON.stringify(outputs)}, codes = ${JSON.stringify(codes)}
process.stderr.write(outputs[Math.min(n, outputs.length - 1)] + "\\n")
process.exit(codes[Math.min(n, codes.length - 1)])
`
  )
  chmodSync(tool, 0o755)
  return {
    run: [process.execPath, tool],
    calls: () => Number(readFileSync(count, "utf8")),
  }
}

const check = (tool, env = {}) =>
  spawnSync("bash", [helper, ...tool.run], {
    encoding: "utf8",
    env: { ...process.env, APPLE_CHECK_DELAY_SECONDS: "0", ...env },
    timeout: 30_000,
  })

test("retries a check that lost its connection to Apple, then passes", () => {
  const tool = fakeTool(
    [lost, lost, "Ditto.app: The validate action worked!"],
    [68, 68, 0]
  )
  const result = check(tool)
  assert.equal(result.status, 0)
  assert.equal(tool.calls(), 3)
  assert.match(result.stdout, /validate action worked/)
  assert.match(
    result.stderr,
    /could not reach Apple's notarization service \(attempt 2 of 4/
  )
})

test("gives up with the tool's exit code after four network failures", () => {
  const tool = fakeTool([lost], [68])
  const result = check(tool)
  assert.equal(result.status, 68)
  assert.equal(tool.calls(), 4)
  assert.match(result.stdout, /Error 68/)
})

test("does not retry a genuine rejection", () => {
  const tool = fakeTool(
    ["Ditto.app: rejected\nsource=Unnotarized Developer ID"],
    [3]
  )
  const result = check(tool)
  assert.equal(result.status, 3)
  assert.equal(tool.calls(), 1)
  assert.match(result.stdout, /rejected/)
})

test("passes a successful check through unchanged, once", () => {
  const tool = fakeTool(
    ["Ditto.app: accepted\nsource=Notarized Developer ID"],
    [0]
  )
  const result = check(tool)
  assert.equal(result.status, 0)
  assert.equal(tool.calls(), 1)
  assert.match(
    result.stdout,
    /^Ditto.app: accepted\nsource=Notarized Developer ID$/m
  )
})

test("a non-numeric retry limit falls back to four attempts", () => {
  const tool = fakeTool([lost], [68])
  const result = check(tool, { APPLE_CHECK_ATTEMPTS: "abc" })
  assert.equal(result.status, 68)
  assert.equal(tool.calls(), 4)
})

test("does not retry a rejection that only mentions CloudKit", () => {
  const tool = fakeTool(
    ["CloudKit ticket lookup: the ticket for Ditto.app was revoked"],
    [65]
  )
  const result = check(tool)
  assert.equal(result.status, 65)
  assert.equal(tool.calls(), 1)
})
