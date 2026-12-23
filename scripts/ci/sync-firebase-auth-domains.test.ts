import { strict as assert } from "node:assert"
import { spawnSync } from "node:child_process"
import {
  chmodSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import test from "node:test"

// A stand-in for curl that serves the Identity Toolkit config from a JSON
// file. FAKE_ETAG makes GET return an ETag and PATCH enforce If-Match.
// FAKE_CLOBBER_ONCE drops that domain right after the first PATCH, which is
// what a concurrent writer that read before this PATCH does to it;
// FAKE_CLOBBER_ALWAYS drops it after every PATCH.
const FAKE_CURL = `#!/usr/bin/env bun
import { appendFileSync, existsSync, readFileSync, writeFileSync } from "node:fs"
const argv = process.argv.slice(2)
const dir = process.env.FAKE_STATE_DIR
const state = dir + "/config.json"
let method = "GET", out = "", headerFile = "", body = "", ifMatch = ""
for (let i = 0; i < argv.length; i++) {
  const a = argv[i]
  if (a === "-X") method = argv[++i]
  else if (a === "-o") out = argv[++i]
  else if (a === "-D") headerFile = argv[++i]
  else if (a === "-H") { const h = argv[++i]; if (h.startsWith("If-Match: ")) ifMatch = h.slice(10) }
  else if (a === "--data-binary") body = readFileSync(argv[++i].slice(1), "utf8")
  else if (a === "-w" || a === "--max-time") i++
}
appendFileSync(dir + "/requests.log", method + (ifMatch ? " if-match=" + ifMatch : "") + "\\n")
const etag = process.env.FAKE_ETAG ? '"v' + (existsSync(dir + "/version") ? readFileSync(dir + "/version", "utf8") : "1") + '"' : ""
if (method === "GET") {
  if (headerFile) writeFileSync(headerFile, "HTTP/2 200\\r\\n" + (etag ? "etag: " + etag + "\\r\\n" : "") + "\\r\\n")
  writeFileSync(out, readFileSync(state, "utf8"))
  process.stdout.write("200")
} else {
  if (process.env.FAKE_CONFLICT_ONCE && !existsSync(dir + "/conflicted")) {
    writeFileSync(dir + "/conflicted", "")
    writeFileSync(out, "{}")
    process.stdout.write("412")
    process.exit(0)
  }
  if (etag && ifMatch !== etag) { writeFileSync(out, "{}"); process.stdout.write("412"); process.exit(0) }
  const next = JSON.parse(body)
  const clobber = process.env.FAKE_CLOBBER_ONCE
  if (clobber && (process.env.FAKE_CLOBBER_ALWAYS || !existsSync(dir + "/clobbered"))) {
    writeFileSync(dir + "/clobbered", "")
    next.authorizedDomains = next.authorizedDomains.filter((d) => d !== clobber)
  }
  writeFileSync(state, JSON.stringify(next))
  if (etag) writeFileSync(dir + "/version", String(Number(etag.slice(2, -1)) + 1))
  writeFileSync(out, JSON.stringify(next))
  process.stdout.write("200")
}
`

function run(
  args: string[],
  domains: string[],
  env: Record<string, string> = {}
) {
  const dir = mkdtempSync(join(tmpdir(), "auth-domains-"))
  try {
    writeFileSync(join(dir, "curl"), FAKE_CURL)
    chmodSync(join(dir, "curl"), 0o755)
    writeFileSync(
      join(dir, "config.json"),
      JSON.stringify({ authorizedDomains: domains })
    )
    const result = spawnSync(
      "bash",
      ["scripts/sync-firebase-auth-domains.sh", ...args],
      {
        encoding: "utf8",
        env: {
          ...process.env,
          PATH: dir + ":" + process.env.PATH,
          FAKE_STATE_DIR: dir,
          FIREBASE_PROJECT_ID: "ditto-app-dev",
          FIREBASE_ACCESS_TOKEN: "test-token",
          FIREBASE_AUTH_DOMAINS_SETTLE_SECONDS: "0",
          FIREBASE_AUTH_DOMAINS_RETRY_PAUSE_SECONDS: "0",
          ...env,
        },
      }
    )
    return {
      status: result.status,
      output: result.stdout + result.stderr,
      domains: JSON.parse(readFileSync(join(dir, "config.json"), "utf8"))
        .authorizedDomains as string[],
      requests: readFileSync(join(dir, "requests.log"), "utf8")
        .trim()
        .split("\n"),
    }
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
}

const preview = "ditto-app-dev--pr42-abc.web.app"

test("writes without an ETag, then verifies after the settle window", () => {
  const add = run(["--add", preview], ["app.heyditto.ai"])
  assert.equal(add.status, 0, add.output)
  assert.deepEqual(add.domains, ["app.heyditto.ai", preview])
  assert.match(add.output, /waiting 0s before verifying/)
  assert.deepEqual(add.requests, ["GET", "PATCH", "GET"])

  const remove = run(["--remove-pr", "42"], ["app.heyditto.ai", preview])
  assert.equal(remove.status, 0, remove.output)
  assert.deepEqual(remove.domains, ["app.heyditto.ai"])
})

test("repairs a change a concurrent writer overwrote", () => {
  const add = run(["--add", preview], ["app.heyditto.ai"], {
    FAKE_CLOBBER_ONCE: preview,
  })
  assert.equal(add.status, 0, add.output)
  assert.match(add.output, /concurrent writer overwrote this change/)
  assert.deepEqual(add.domains, ["app.heyditto.ai", preview])
  assert.deepEqual(add.requests, ["GET", "PATCH", "GET", "GET", "PATCH", "GET"])
})

test("sync re-adds an expected domain a concurrent writer dropped", () => {
  const dir = mkdtempSync(join(tmpdir(), "auth-domains-config-"))
  try {
    const config = join(dir, "expected.json")
    writeFileSync(
      config,
      JSON.stringify({ authorizedDomains: ["app.heyditto.ai"] })
    )
    const sync = run(["--apply", "--config", config], [preview], {
      FAKE_CLOBBER_ONCE: "app.heyditto.ai",
    })
    assert.equal(sync.status, 0, sync.output)
    assert.deepEqual(sync.domains, ["app.heyditto.ai", preview])
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test("uses If-Match when the read carries an ETag and retries a conflict", () => {
  const add = run(["--add", preview], ["app.heyditto.ai"], {
    FAKE_ETAG: "1",
    FAKE_CONFLICT_ONCE: "1",
  })
  assert.equal(add.status, 0, add.output)
  assert.deepEqual(add.domains, ["app.heyditto.ai", preview])
  assert.deepEqual(add.requests, [
    "GET",
    'PATCH if-match="v1"',
    "GET",
    'PATCH if-match="v1"',
    "GET",
  ])
  assert.doesNotMatch(add.output, /waiting/)
})

test("gives up after a bounded number of overwritten attempts", () => {
  // Every PATCH is overwritten, so verification never sees the domain.
  const add = run(["--add", preview], ["app.heyditto.ai"], {
    FAKE_CLOBBER_ONCE: preview,
    FAKE_CLOBBER_ALWAYS: "1",
  })
  assert.equal(add.status, 1, add.output)
  assert.match(add.output, /Aborting after 5 attempts/)
  assert.equal(add.requests.filter((r) => r === "PATCH").length, 5)
})
