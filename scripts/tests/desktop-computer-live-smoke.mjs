// Packaged smoke for the Computer Use / Live bridge (DITTO-1606). It never
// prepares the helper, opens the aura or touches the screen: it checks what is
// packaged and that the bridge is default-deny from the real preload and main.
//
//   DITTO_DESKTOP_EXECUTABLE=<.app>/Contents/MacOS/Ditto \
//     node scripts/tests/desktop-computer-live-smoke.mjs
import { strict as assert } from "node:assert"
import { spawn, spawnSync } from "node:child_process"
import { existsSync, mkdirSync, mkdtempSync, rmSync } from "node:fs"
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
  "/dist-renderer/index.html",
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
// Launch the packaged app with no DITTO_DESKTOP_URL override (and explicitly
// try to pass a remote URL to prove packaged builds refuse it and still load
// the locally bundled ditto-desktop://app/ renderer from app.asar).
const expectedBundledOrigin = "ditto-desktop://app"
function getURLOrigin(rawURL) {
  const parsed = new URL(rawURL)
  if (
    parsed.protocol === "ditto-desktop:" &&
    parsed.hostname === "app" &&
    !parsed.port &&
    !parsed.username &&
    !parsed.password
  ) {
    return expectedBundledOrigin
  }
  return parsed.origin
}
const childEnv = {
  ...process.env,
  DITTO_DESKTOP_URL: "https://assistant.heyditto.ai/",
  DITTO_DESKTOP_USER_DATA_DIR: profile,
}
delete childEnv.ELECTRON_RUN_AS_NODE
const child = spawn(executable, ["--remote-debugging-port=0"], {
  env: childEnv,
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
      .find((candidate) => {
        try {
          return getURLOrigin(candidate.url()) === expectedBundledOrigin
        } catch {
          return false
        }
      })
    if (!page) await new Promise((done) => setTimeout(done, 100))
  }
  assert.ok(
    page,
    "main window loaded the locally bundled ditto-desktop://app renderer"
  )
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
      // Before the flag: nothing that captures, reads or drives the screen
      // may reach a host, and stop/close/update are no-ops.
      sessionStart: await bridge.computerSessionStart(),
      capture: await bridge.captureScreen({ maxWidth: 64 }),
      frontmost: await bridge.frontmost(),
      tool: await bridge.runComputerTool("computer_click", { x: 1, y: 1 }),
      sessionStop: await bridge.computerSessionStop("smoke"),
      overlayClose: await bridge.overlayClose(),
      overlayUpdate: await bridge.overlayUpdate({ state: "idle" }),
      signedOut: await bridge.setSignedIn(false),
      unknown: await window.require?.("electron"),
    }
  })
  // overlayOpen and focusMainWindow are deliberately not called: they are the
  // signed-in floating Pixel overlay (no Computer Use flag, consent, helper,
  // screen or input access; computer-live-host.cjs capability 1) and would
  // open a window or steal focus. They are gated only by trustedSender.
  assert.deepEqual(result.keys, [
    "captureScreen",
    "computerSessionStart",
    "computerSessionStop",
    "focusMainWindow",
    "frontmost",
    "liveClientContext",
    "liveStatus",
    "liveStop",
    "liveToggle",
    "liveTokenReply",
    "onEvent",
    "openSetup",
    "overlayClose",
    "overlayOpen",
    "overlayUpdate",
    "revoke",
    "runComputerTool",
    "setAvailable",
    "setSignedIn",
    "status",
  ])
  assert.equal(result.frozen, true)
  assert.equal(result.status.ok, true)
  assert.equal(result.status.value.available, false)
  assert.equal(result.status.value.computer.enabled, false)
  assert.deepEqual(result.toggle, { ok: false, code: "unavailable" })
  assert.deepEqual(result.setup, { ok: false, code: "unavailable" })
  assert.deepEqual(result.revoke, { ok: false, code: "unavailable" })
  for (const name of ["sessionStart", "capture", "frontmost", "tool"])
    assert.deepEqual(
      result[name],
      { ok: false, code: "unavailable" },
      `${name} denied before the flag`
    )
  for (const name of ["sessionStop", "overlayClose", "overlayUpdate"])
    assert.deepEqual(result[name], { ok: true, value: false }, name)
  assert.deepEqual(result.signedOut, { ok: true, value: false })
  assert.equal(result.unknown, undefined, "no Node require in the renderer")
  // Flag on: the host loads from the asar, but consent is still absent. This
  // never prepares the helper, so no TCC prompt and no window can appear.
  const available = await page.evaluate(async () => {
    const bridge = window.dittoDesktop.computerLive
    const events = []
    const stop = bridge.onEvent((event) => events.push(event))
    const on = await bridge.setAvailable(true)
    // Flag on, no consent: the host refuses before any computer session or
    // helper exists.
    const denied = {
      sessionStart: await bridge.computerSessionStart(),
      capture: await bridge.captureScreen({ maxWidth: 64 }),
      frontmost: await bridge.frontmost(),
      tool: await bridge.runComputerTool("computer_click", { x: 1, y: 1 }),
    }
    const revoked = await bridge.revoke()
    const off = await bridge.setAvailable(false)
    const after = await bridge.liveToggle()
    // Host exists now, but the flag is off again.
    const afterOff = {
      sessionStart: await bridge.computerSessionStart(),
      capture: await bridge.captureScreen({ maxWidth: 64 }),
      frontmost: await bridge.frontmost(),
      tool: await bridge.runComputerTool("computer_click", { x: 1, y: 1 }),
    }
    stop()
    return { on, denied, revoked, off, after, afterOff, events }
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
  for (const [name, value] of Object.entries(available.denied))
    assert.deepEqual(
      value,
      { ok: false, code: "computer-disabled" },
      `${name} denied without consent`
    )
  for (const [name, value] of Object.entries(available.afterOff))
    assert.deepEqual(
      value,
      { ok: false, code: "unavailable" },
      `${name} denied after the flag turns off`
    )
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
  if (child.exitCode === null && child.signalCode === null) {
    const exited = new Promise((done) => child.once("exit", done))
    const quitStarted = Date.now()
    child.kill()
    await exited
    console.error(`app exited ${Date.now() - quitStarted}ms after SIGTERM`)
  }
  rmSync(profile, { recursive: true, force: true })
}
