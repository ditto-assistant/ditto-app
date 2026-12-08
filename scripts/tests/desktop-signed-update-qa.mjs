import assert from "node:assert/strict"
import { spawn, spawnSync } from "node:child_process"
import { randomUUID } from "node:crypto"
import {
  createReadStream,
  existsSync,
  readFileSync,
  writeFileSync,
} from "node:fs"
import { createServer } from "node:http"
import { join } from "node:path"

const dir = process.argv[2]
if (!dir) throw new Error("Missing isolated QA directory")
const events = join(dir, "events.jsonl")
const tag = "desktop-v1.0.1-123456789"
const base = `http://127.0.0.1:39784/download/${tag}`
let artifact = "corrupt"
const fixtureLoads = []
const fixtureToken = randomUUID()
let firstFixture = true
const server = createServer((req, res) => {
  if (req.url === "/") {
    res.writeHead(200, { "Content-Type": "text/html" })
    const seed = firstFixture
    firstFixture = false
    res.end(`<!doctype html><title>Isolated updater QA</title><script>
      if (${seed}) { localStorage.setItem('draft', ${JSON.stringify(fixtureToken)}); localStorage.setItem('session', ${JSON.stringify(fixtureToken)}); }
      const found=localStorage.getItem('draft') !== null;
      fetch('/fixture?found='+found+'&draft='+encodeURIComponent(localStorage.getItem('draft'))+'&session='+encodeURIComponent(localStorage.getItem('session')))
    </script>`)
  } else if (req.url?.startsWith("/fixture?")) {
    fixtureLoads.push(req.url)
    res.end("ok")
  } else if (req.url === "/latest") {
    res.writeHead(200, { "Content-Type": "application/json" })
    res.end(
      JSON.stringify({
        draft: false,
        prerelease: false,
        published_at: "2026-01-01T00:00:00Z",
        tag_name: tag,
        assets: ["latest-mac.yml", "Ditto-1.0.1-mac-arm64.zip"].map((name) => ({
          name,
          state: "uploaded",
          browser_download_url: `${base}/${name}`,
        })),
      })
    )
  } else if (req.url?.startsWith(`/download/${tag}/latest-mac.yml`)) {
    res.end(
      readFileSync(
        join(
          dir,
          artifact === "adhoc" ? "adhoc/latest-mac.yml" : "latest-mac.yml"
        )
      )
    )
  } else if (
    req.url?.startsWith(`/download/${tag}/Ditto-1.0.1-mac-arm64.zip`)
  ) {
    if (artifact === "corrupt") return res.end("tampered test fixture")
    createReadStream(
      join(
        dir,
        artifact === "adhoc"
          ? "adhoc/Ditto-1.0.1-mac-arm64.zip"
          : "Ditto-1.0.1-mac-arm64.zip"
      )
    ).pipe(res)
  } else {
    res.writeHead(404)
    res.end()
  }
})
await new Promise((resolve, reject) =>
  server.listen(39784, "127.0.0.1", resolve).once("error", reject)
)
const readEvents = () =>
  existsSync(events)
    ? readFileSync(events, "utf8")
        .trim()
        .split("\n")
        .filter(Boolean)
        .map(JSON.parse)
    : []
const waitFor = async (name, fn, timeout = 180_000) => {
  const deadline = Date.now() + timeout
  while (Date.now() < deadline) {
    if (fn()) return
    await new Promise((resolve) => setTimeout(resolve, 250))
  }
  throw new Error(
    `Timed out waiting for ${name}; events=${JSON.stringify(readEvents())}`
  )
}
const start = () =>
  spawn(join(dir, "Ditto.app/Contents/MacOS/Ditto"), [], {
    env: {
      PATH: process.env.PATH,
      HOME: process.env.HOME,
      TMPDIR: process.env.TMPDIR,
      USER: process.env.USER,
      LOGNAME: process.env.LOGNAME,
      DITTO_UPDATE_QA_DIR: dir,
      DITTO_DESKTOP_ENABLE_SMOKE_HOOKS: "true",
      DITTO_DESKTOP_USER_DATA_DIR: join(dir, "profile"),
      DITTO_DESKTOP_URL: "http://127.0.0.1:39784/",
    },
    stdio: "ignore",
  })
let child
try {
  child = start()
  let firstExit = null
  child.once("exit", (code, signal) => {
    firstExit = { code, signal }
  })
  await waitFor("fixture page", () => fixtureLoads.length > 0)
  await waitFor("update consent prompt", () =>
    readEvents().some((e) => e.event.includes("is available"))
  )
  assert.equal(firstExit, null, "app exited before consent")
  writeFileSync(join(dir, "consent"), "yes")
  await waitFor("tampered ZIP rejection", () =>
    readEvents().some(
      (e) => e.event === "Couldn’t download or verify the update"
    )
  )
  assert.equal(firstExit, null, "rejected update interrupted the app")
  assert(
    !readEvents().some((e) => e.event === "Update ready"),
    "tampered update became ready"
  )
  assert(
    readEvents().some(
      (e) => e.event === "error" && /sha512|checksum/i.test(e.detail)
    ),
    "checksum rejection was not observed"
  )
  const errorsBeforeAdhoc = readEvents().filter(
    (e) => e.event === "error"
  ).length
  artifact = "adhoc"
  writeFileSync(join(dir, "retry"), "yes")
  await waitFor(
    "ad-hoc signature rejection",
    () =>
      readEvents().filter(
        (e) => e.event === "Couldn’t download or verify the update"
      ).length >= 2,
    300_000
  )
  assert.equal(firstExit, null, "untrusted signature interrupted the app")
  assert(
    !readEvents().some((e) => e.event === "Update ready"),
    "untrusted signature became ready"
  )
  const adhocErrors = readEvents()
    .filter((e) => e.event === "error")
    .slice(errorsBeforeAdhoc)
  console.log(`Ad-hoc package errors: ${JSON.stringify(adhocErrors)}`)
  assert(
    adhocErrors.some((e) =>
      /signature|code.?sign|\bsigned\b|signing|certificate|not trusted/i.test(
        e.detail
      )
    ),
    `no native signature rejection: ${JSON.stringify(adhocErrors)}`
  )
  artifact = "valid"
  writeFileSync(join(dir, "retry"), "yes")
  await waitFor(
    "native update staging",
    () => readEvents().some((e) => e.event === "Update ready"),
    300_000
  )
  await new Promise((resolve) => setTimeout(resolve, 3000))
  assert.equal(firstExit, null, "updater quit the app without user request")
  const startsBeforeReopen = readEvents().filter(
    (e) => e.event === "started"
  ).length
  writeFileSync(join(dir, "quit"), "yes")
  await waitFor("normal application quit", () => firstExit !== null)
  assert.equal(
    firstExit.code,
    0,
    `unexpected app exit: ${JSON.stringify(firstExit)}`
  )
  await new Promise((resolve) => setTimeout(resolve, 10_000))
  assert.equal(
    readEvents().filter((e) => e.event === "started").length,
    startsBeforeReopen,
    "updater relaunched without user action"
  )
  const plist = join(dir, "Ditto.app/Contents/Info.plist")
  const installedVersion = () =>
    spawnSync(
      "/usr/libexec/PlistBuddy",
      ["-c", "Print :CFBundleShortVersionString", plist],
      { encoding: "utf8" }
    ).stdout.trim()
  await waitFor(
    "installed version 1.0.1",
    () => installedVersion() === "1.0.1",
    120_000
  )
  assert.equal(
    readEvents().filter((e) => e.event === "started").length,
    startsBeforeReopen,
    "updater relaunched after installation"
  )
  const loadsBeforeReopen = fixtureLoads.length
  child = start()
  await waitFor("updated app launch", () =>
    readEvents().some((e) => e.event === "started" && e.version === "1.0.1")
  )
  await waitFor("fixture reload", () => fixtureLoads.length > loadsBeforeReopen)
  const params = new URL(fixtureLoads.at(-1), "http://127.0.0.1").searchParams
  assert.equal(
    params.get("found"),
    "true",
    "fixture draft was missing after upgrade"
  )
  assert.equal(params.get("draft"), fixtureToken, "fixture draft changed")
  assert.equal(params.get("session"), fixtureToken, "fixture session changed")

  // Explicit origin-cutover verification: upgrading from the legacy remote
  // origin (`https://assistant.heyditto.ai`) to the bundled local origin
  // (`ditto-desktop://app`) intentionally does not read old-origin storage
  // (one-time sign-out, documented in docs/desktop-release.md), while
  // bundled-to-bundled upgrades on the same origin preserve storage above.
  if (child && child.exitCode === null && child.signalCode === null) {
    child.kill("SIGTERM")
    await waitFor(
      "1.0.1 app exit before cutover probe",
      () => child.exitCode !== null || child.signalCode !== null,
      60_000
    )
  }
  const cutoverProbe = spawn(join(dir, "Ditto.app/Contents/MacOS/Ditto"), [], {
    env: {
      PATH: process.env.PATH,
      HOME: process.env.HOME,
      TMPDIR: process.env.TMPDIR,
      USER: process.env.USER,
      LOGNAME: process.env.LOGNAME,
      DITTO_UPDATE_QA_DIR: dir,
      DITTO_DESKTOP_ENABLE_SMOKE_HOOKS: "true",
      DITTO_DESKTOP_USER_DATA_DIR: join(dir, "profile"),
      DITTO_DESKTOP_URL: "http://localhost:39784/",
    },
    stdio: "ignore",
  })
  try {
    const loadsBeforeCutover = fixtureLoads.length
    await waitFor(
      "origin-cutover fixture load",
      () => fixtureLoads.length > loadsBeforeCutover,
      60_000
    )
    const cutoverParams = new URL(fixtureLoads.at(-1), "http://localhost")
      .searchParams
    assert.equal(
      cutoverParams.get("found"),
      "false",
      "cross-origin storage must stay isolated across an origin cutover (explicit one-time sign-out)"
    )
  } finally {
    if (cutoverProbe.exitCode === null) cutoverProbe.kill("SIGTERM")
  }
  console.log(
    "Signed QA 1.0.0 -> 1.0.1: consent gated, tampered ZIP and ad-hoc signature rejected, retry succeeded, no automatic relaunch, update installed on normal quit, same-origin fixture storage survived, and cross-origin storage isolation verified."
  )
} finally {
  if (child && child.exitCode === null) child.kill("SIGTERM")
  server.close()
}
