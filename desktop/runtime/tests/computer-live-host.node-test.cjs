const test = require("node:test")
const assert = require("node:assert/strict")
const fs = require("node:fs")
const os = require("node:os")
const path = require("node:path")
const { createComputerLiveHost, OPERATIONS } = require("../computer-live-host.cjs")
const controller = require("../src/live/aura-controller.cjs")
const diagnostics = require("../src/live/diagnostics.cjs")

// A ComputerService stand-in: TCC grants are fixture state, never the real Mac.
function fakeComputer({ accessibility = true, screenRecording = true } = {}) {
  const calls = []
  const computer = {
    paths: { app: "/nonexistent/Ditto Computer Use.app" },
    enabled: false,
    runtime: null,
    onChange: null,
    calls,
    async prepare() {
      calls.push("prepare")
      computer.runtime = {}
    },
    async status() {
      return {
        enabled: computer.enabled,
        running: Boolean(computer.runtime),
        accessibility: Boolean(computer.runtime) && accessibility,
        screenRecording: Boolean(computer.runtime) && screenRecording,
      }
    },
    async enable() {
      calls.push("enable")
      await computer.prepare()
      if (!accessibility || !screenRecording)
        throw new Error("Allow Accessibility and Screen Recording for Ditto Computer Use, then restart the helper.")
      computer.enabled = true
      computer.onChange?.(await computer.status())
      return computer.status()
    },
    async restart() {
      calls.push("restart")
    },
    async stop() {
      calls.push("stop")
      computer.enabled = false
      computer.runtime = null
      computer.onChange?.(await computer.status())
      return computer.status()
    },
  }
  return computer
}

function fakeIpc() {
  const handlers = new Map()
  const listeners = new Map()
  return {
    handlers,
    listeners,
    handle: (channel, fn) => {
      if (handlers.has(channel)) throw new Error(`duplicate handler ${channel}`)
      handlers.set(channel, fn)
    },
    removeHandler: (channel) => handlers.delete(channel),
    on: (channel, fn) => listeners.set(channel, fn),
    removeListener: (channel) => listeners.delete(channel),
  }
}

function setup({ computer = fakeComputer() } = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "ditto-computer-live-"))
  const ipcMain = fakeIpc()
  const shortcuts = new Set()
  const events = []
  const notices = []
  const setupWindow = { shown: 0, view: null }
  const aura = { opened: 0, closed: 0, window: null }
  const bridges = []
  const host = createComputerLiveHost({
    electron: {
      ipcMain,
      globalShortcut: {
        register: (accelerator) => (shortcuts.add(accelerator), true),
        unregister: (accelerator) => shortcuts.delete(accelerator),
      },
    },
    userDataDir: dir,
    logsDir: dir,
    getMainWindow: () => ({}),
    emit: (event) => events.push(event),
    notify: (message, detail) => notices.push([message, detail]),
    modules: {
      computer,
      auraController: controller,
      diagnostics,
      computerSetup: {
        createComputerSetup: (view) => {
          setupWindow.view = view
          return { show: () => setupWindow.shown++ }
        },
      },
      auraWindow: {
        createAuraWindow: () => ({
          open: async () => aura.opened++,
          close: () => aura.closed++,
          dispose: () => {},
          get window() {
            return aura.window
          },
        }),
      },
      liveBridge: {
        registerLiveBridge: (options) => {
          const bridge = {
            options,
            started: 0,
            disposed: 0,
            stops: new Set(),
            startSession: () => bridge.started++,
            onStop: (fn) => bridge.stops.add(fn),
            dispose: () => bridge.disposed++,
          }
          bridges.push(bridge)
          return bridge
        },
      },
    },
  })
  // Answer every Live token request the way the signed-in renderer would.
  const answerTokens = () => {
    for (const event of events.splice(0))
      if (event.type === "live-token-request")
        host.handle("live-token", event.id, { token: "fixture-token" })
  }
  return { host, computer, ipcMain, shortcuts, events, notices, setupWindow, aura, bridges, answerTokens }
}

async function startLive(context) {
  const toggled = context.host.handle("live-toggle")
  // createLiveController awaits the token request before opening the aura.
  for (let i = 0; i < 5; i++) {
    await new Promise(setImmediate)
    context.answerTokens()
  }
  return toggled
}

test("the operation allowlist is exact and everything else is refused", async () => {
  const { host } = setup()
  assert.deepEqual([...OPERATIONS].sort(), [
    "live-status",
    "live-stop",
    "live-toggle",
    "live-token",
    "open-setup",
    "revoke",
    "set-available",
    "status",
  ])
  for (const operation of [
    "enable",
    "computer-enable",
    "computer-cloud-link",
    "tool",
    "call",
    "constructor",
    "__proto__",
    undefined,
    42,
  ])
    assert.deepEqual(await host.handle(operation), { ok: false, code: "invalid-operation" })
  assert.deepEqual(await host.handle("set-available", "yes"), {
    ok: false,
    code: "invalid-operation",
  })
})

test("nothing native runs until the account's flag reports available", async () => {
  const { host, computer, shortcuts, setupWindow, aura } = setup()
  const status = await host.handle("status")
  assert.equal(status.value.available, false)
  assert.equal(status.value.computer.enabled, false)
  assert.deepEqual(await host.handle("open-setup"), { ok: false, code: "unavailable" })
  assert.deepEqual(await host.handle("live-toggle"), { ok: false, code: "unavailable" })
  assert.equal(await host.toggleLive(), false)
  assert.equal(setupWindow.shown, 0)
  assert.equal(aura.opened, 0)
  assert.equal(shortcuts.size, 0)
  // The consent window cannot prepare or enable the helper either.
  await assert.rejects(setupWindow.view.enable(), /not available/)
  await assert.rejects(setupWindow.view.prepare(), /not available/)
  assert.deepEqual(computer.calls, [])
})

test("Computer Use stays off until the person consents in the setup window", async () => {
  const context = setup()
  const { host, computer, setupWindow, aura, shortcuts } = context
  await host.handle("set-available", true)
  assert.deepEqual([...shortcuts], ["CommandOrControl+Shift+L"])
  assert.equal(computer.enabled, false, "availability is not consent")

  // Live without consent opens setup instead of starting.
  const result = await startLive(context)
  assert.deepEqual(result, { ok: true, value: false })
  assert.equal(setupWindow.shown, 1)
  assert.equal(aura.opened, 0)

  // The renderer has no operation that grants consent.
  assert.equal(computer.calls.includes("enable"), false)
  await setupWindow.view.enable()
  assert.equal(computer.enabled, true)
  assert.deepEqual(await startLive(context), { ok: true, value: true })
  assert.equal(aura.opened, 1)
  assert.equal(context.bridges[0].started, 1)
  assert.equal((await host.handle("live-status")).value.active, true)
})

test("a refused macOS permission leaves Computer Use off", async () => {
  const context = setup({ computer: fakeComputer({ screenRecording: false }) })
  await context.host.handle("set-available", true)
  await assert.rejects(context.setupWindow.view.enable(), /Screen Recording/)
  assert.equal(context.computer.enabled, false)
  assert.deepEqual(await startLive(context), { ok: true, value: false })
  assert.equal(context.aura.opened, 0)
})

test("revoke ends Live and Computer Use, and Live cannot restart without new consent", async () => {
  const context = setup()
  const { host, computer, setupWindow, aura } = context
  await host.handle("set-available", true)
  await setupWindow.view.enable()
  await startLive(context)
  assert.equal(aura.opened, 1)

  const revoked = await host.handle("revoke")
  assert.equal(revoked.value.computer.enabled, false)
  assert.equal(revoked.value.live.active, false)
  assert.equal(computer.enabled, false)
  assert.equal(aura.closed, 1)
  assert.equal(context.bridges[0].disposed, 1)

  assert.deepEqual(await startLive(context), { ok: true, value: false })
  assert.equal(aura.opened, 1, "no second aura without consent")
  assert.equal(setupWindow.shown, 1)
})

test("sign-out, losing the flag and quitting each revoke consent", async () => {
  for (const [label, act] of [
    ["sign-out", (host) => host.handle("live-stop")],
    ["flag off", (host) => host.handle("set-available", false)],
    ["quit", (host) => host.close()],
  ]) {
    const context = setup()
    const { host, computer, setupWindow, aura, shortcuts } = context
    await host.handle("set-available", true)
    await setupWindow.view.enable()
    await startLive(context)
    await act(host)
    assert.equal(computer.enabled, false, label)
    assert.equal(aura.closed, 1, label)
    assert.equal((await host.handle("live-status")).value?.active ?? false, false, label)
    if (label !== "sign-out") assert.equal(shortcuts.size, 0, label)
  }
})

test("disabling Computer Use from the setup window stops a running Live session", async () => {
  const context = setup()
  const { host, setupWindow, aura } = context
  await host.handle("set-available", true)
  await setupWindow.view.enable()
  await startLive(context)
  await setupWindow.view.stop()
  await new Promise(setImmediate)
  assert.equal(aura.closed, 1)
  assert.equal((await host.handle("live-status")).value.active, false)
})

test("a closed host refuses every operation", async () => {
  const { host } = setup()
  await host.close()
  for (const operation of OPERATIONS)
    assert.deepEqual(await host.handle(operation, true), { ok: false, code: "closed" })
})

test("Live tokens are only accepted for an outstanding request", async () => {
  const { host } = setup()
  await host.handle("set-available", true)
  assert.deepEqual(await host.handle("live-token", "never-asked", { token: "x" }), {
    ok: true,
    value: false,
  })
  assert.deepEqual(await host.handle("live-token", "id"), {
    ok: false,
    code: "invalid-operation",
  })
})
