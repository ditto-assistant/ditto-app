// Packaged smoke for the Computer Use / Live bridge (DITTO-1606). It never
// prepares the helper, opens the aura or touches the screen: it checks what is
// packaged and that the bridge is default-deny from the real preload and main.
//
//   DITTO_DESKTOP_EXECUTABLE=<.app>/Contents/MacOS/Ditto \
//     node scripts/tests/desktop-computer-live-smoke.mjs
import { strict as assert } from "node:assert"
import { spawn, spawnSync } from "node:child_process"
import { existsSync, mkdirSync, mkdtempSync, rmSync } from "node:fs"
import { createServer } from "node:http"
import { dirname, join, resolve } from "node:path"
import { chromium } from "playwright"

const executable = process.env.DITTO_DESKTOP_EXECUTABLE
assert.ok(executable && existsSync(executable), "DITTO_DESKTOP_EXECUTABLE")
const resources = resolve(dirname(executable), "../Resources")
const helpers = join(resources, "channel-sidecars")
for (const file of [
  "ditto-computer-launcher",
  "ditto-computer-use",
  "Ditto Computer Use.app/Contents/Info.plist",
  "Ditto Computer Use.app/Contents/MacOS/DittoComputerUse",
  "Ditto Computer Use.app/Contents/Resources/ENGINE-LICENSE",
])
  assert.ok(existsSync(join(helpers, file)), `packaged ${file}`)
assert.ok(
  existsSync(join(helpers, "licenses/computer-use/ENGINE-LICENSE")),
  "packaged engine license"
)
const engine = existsSync(join(helpers, "Ditto Computer Use.app"))
const signature = spawnSync("/usr/bin/codesign", [
  "-dv",
  join(helpers, "ditto-computer-launcher"),
])
const asar = spawnSync(
  process.execPath,
  [
    resolve("node_modules/@electron/asar/bin/asar.js"),
    "list",
    join(resources, "app.asar"),
  ],
  { encoding: "utf8" }
)
assert.equal(asar.status, 0, asar.stderr)
for (const entry of [
  "/desktop/runtime/computer-live-host.cjs",
  "/desktop/runtime/src/computer-helper.cjs",
  "/desktop/runtime/src/computer-setup.html",
  "/desktop/runtime/src/computer-setup-preload.cjs",
  "/desktop/runtime/src/live/aura.html",
  "/desktop/runtime/src/live/aura-preload.cjs",
  "/desktop/runtime/src/live/client/session.js",
  "/desktop/runtime/src/live/client/pcm-worklet.js",
])
  assert.ok(asar.stdout.split("\n").includes(entry), `asar has ${entry}`)

mkdirSync(".tmp", { recursive: true })
const profile = mkdtempSync(resolve(".tmp/computer-live-smoke-"))
const server = createServer((_request, response) => {
  response.setHeader("content-type", "text/html")
  response.end("<!doctype html><title>fixture</title><p>fixture</p>")
})
await new Promise((done) => server.listen(0, "127.0.0.1", done))
const url = `http://127.0.0.1:${server.address().port}/`
const child = spawn(executable, ["--remote-debugging-port=0"], {
  env: {
    ...process.env,
    DITTO_DESKTOP_URL: url,
    DITTO_DESKTOP_USER_DATA_DIR: profile,
  },
  stdio: ["ignore", "pipe", "pipe"],
})
let browser
try {
  const endpoint = await new Promise((done, fail) => {
    const timer = setTimeout(
      () => fail(new Error("no DevTools endpoint")),
      30000
    )
    child.stderr.on("data", (data) => {
      const match = /DevTools listening on (ws:\/\/\S+)/.exec(String(data))
      if (match) {
        clearTimeout(timer)
        done(match[1])
      }
    })
  })
  browser = await chromium.connectOverCDP(endpoint)
  let page
  for (let i = 0; i < 100 && !page; i++) {
    page = browser
      .contexts()
      .flatMap((context) => context.pages())
      .find((candidate) => candidate.url() === url)
    if (!page) await new Promise((done) => setTimeout(done, 100))
  }
  assert.ok(page, "main window loaded the fixture")
  await page.waitForFunction(() => window.dittoDesktop?.computerLive)
  const result = await page.evaluate(async () => {
    const bridge = window.dittoDesktop.computerLive
    return {
      keys: Object.keys(bridge).sort(),
      frozen: Object.isFrozen(bridge),
      status: await bridge.status(),
      toggle: await bridge.liveToggle(),
      setup: await bridge.openSetup(),
      revoke: await bridge.revoke(),
      unknown: await window.require?.("electron"),
    }
  })
  assert.deepEqual(result.keys, [
    "liveClientContext",
    "liveStatus",
    "liveStop",
    "liveToggle",
    "liveTokenReply",
    "onEvent",
    "openSetup",
    "revoke",
    "setAvailable",
    "status",
  ])
  assert.equal(result.frozen, true)
  assert.equal(result.status.ok, true)
  assert.equal(result.status.value.available, false)
  assert.equal(result.status.value.computer.enabled, false)
  assert.deepEqual(result.toggle, { ok: false, code: "unavailable" })
  assert.deepEqual(result.setup, { ok: false, code: "unavailable" })
  assert.deepEqual(result.revoke, { ok: false, code: "unavailable" })
  assert.equal(result.unknown, undefined, "no Node require in the renderer")
  // Flag on: the host loads from the asar, but consent is still absent. This
  // never prepares the helper, so no TCC prompt and no window can appear.
  const available = await page.evaluate(async () => {
    const bridge = window.dittoDesktop.computerLive
    const events = []
    const stop = bridge.onEvent((event) => events.push(event))
    const on = await bridge.setAvailable(true)
    const revoked = await bridge.revoke()
    const off = await bridge.setAvailable(false)
    const after = await bridge.liveToggle()
    stop()
    return { on, revoked, off, after, events }
  })
  assert.equal(available.on.ok, true, JSON.stringify(available.on))
  assert.equal(available.on.value.available, true)
  assert.equal(
    available.on.value.computer.enabled,
    false,
    "flag is not consent"
  )
  assert.equal(available.on.value.computer.running, false)
  assert.equal(available.revoked.value.computer.enabled, false)
  assert.equal(available.off.value.available, false)
  assert.deepEqual(available.after, { ok: false, code: "unavailable" })
  assert.ok(
    available.events.every(
      (event) => event.type === "computer-enabled" && event.enabled === false
    ),
    JSON.stringify(available.events)
  )
  const windows = browser
    .contexts()
    .flatMap((context) => context.pages())
    .map((candidate) => candidate.url())
  assert.ok(
    !windows.some((value) => /aura\.html|computer-setup\.html/.test(value)),
    "no aura or setup window opened"
  )
  console.log(
    JSON.stringify(
      {
        ok: true,
        engineBundled: engine,
        launcherSignature: /Signature=adhoc/.test(signature.stderr)
          ? "adhoc"
          : /not signed/.test(signature.stderr)
            ? "unsigned"
            : "other",
        keys: result.keys.length,
        flagOn: available.on.value,
        events: available.events,
        status: result.status.value,
      },
      null,
      2
    )
  )
} finally {
  const closeStarted = Date.now()
  await browser?.close().catch(() => {})
  console.error(`CDP closed in ${Date.now() - closeStarted}ms`)
  const exited = new Promise((done) => child.once("exit", done))
  const quitStarted = Date.now()
  child.kill()
  await exited
  console.error(`app exited ${Date.now() - quitStarted}ms after SIGTERM`)
  server.close()
  rmSync(profile, { recursive: true, force: true })
}
