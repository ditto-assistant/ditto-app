const test = require("node:test")
const assert = require("node:assert/strict")
const fs = require("node:fs")
const os = require("node:os")
const path = require("node:path")
const { ComputerLocalPolicy } = require("../src/computer-local-policy.cjs")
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
  const aura = {
    opened: 0,
    closed: 0,
    window: null,
    mirrorSnapshots: [],
    onOverlayAction: null,
    onGone: null,
    openImpl: null,
  }
  const bridges = []
  const shortcutHandlers = new Map()
  const mainWindow = {
    shown: 0,
    focused: 0,
    throttling: [],
    show() {
      this.shown++
    },
    focus() {
      this.focused++
    },
    webContents: {
      setBackgroundThrottling(value) {
        mainWindow.throttling.push(value)
      },
    },
  }
  const host = createComputerLiveHost({
    electron: {
      ipcMain,
      globalShortcut: {
        register: (accelerator, fn) => {
          shortcuts.add(accelerator)
          shortcutHandlers.set(accelerator, fn)
          return true
        },
        unregister: (accelerator) => {
          shortcuts.delete(accelerator)
          shortcutHandlers.delete(accelerator)
        },
      },
    },
    userDataDir: dir,
    logsDir: dir,
    getMainWindow: () => mainWindow,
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
        createAuraWindow: (opts) => {
          aura.onOverlayAction = opts?.onOverlayAction ?? null
          aura.onGone = opts?.onGone ?? null
          return {
            open: async (openOpts) => {
              if (aura.openImpl) return aura.openImpl(openOpts)
              aura.opened++
              aura.window = { id: aura.opened }
            },
            close: () => {
              aura.closed++
              aura.window = null
            },
            sendMirrorState: (snapshot) => {
              if (!aura.window) return false
              aura.mirrorSnapshots.push(snapshot)
              return true
            },
            dispose: () => {
              aura.window = null
            },
            get window() {
              return aura.window
            },
          }
        },
      },
      liveBridge: {
        registerLiveBridge: (options) => {
          const bridge = {
            options,
            started: 0,
            disposed: 0,
            stops: new Set(),
            captures: [],
            tools: [],
            startSession: (startOpts) => {
              bridge.started++
              bridge.startOpts = startOpts
            },
            capture: async (opts) => {
              bridge.captures.push(opts)
              return { data: "frame", mimeType: "image/jpeg", width: 1280, height: 720 }
            },
            frontmost: async () => ({ app: "Safari", title: "Docs", isDitto: false }),
            tool: async (name, args) => {
              bridge.tools.push([name, args])
              return { ok: true, result: { name } }
            },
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
  return {
    host,
    computer,
    ipcMain,
    shortcuts,
    shortcutHandlers,
    mainWindow,
    events,
    notices,
    setupWindow,
    aura,
    bridges,
    answerTokens,
  }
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
    "computer-capture",
    "computer-frontmost",
    "computer-session-start",
    "computer-session-stop",
    "computer-tool",
    "computer-voice",
    "focus-main",
    "live-status",
    "live-stop",
    "live-toggle",
    "live-token",
    "open-setup",
    "overlay-close",
    "overlay-open",
    "overlay-update",
    "revoke",
    "set-available",
    "set-signed-in",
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

test("unified floating Pixel overlay works without Computer Use while global shortcut stays behind the flag", async () => {
  const { host, computer, shortcuts, shortcutHandlers, mainWindow, events, aura } = setup()
  assert.deepEqual(await host.handle("set-signed-in", true), { ok: true, value: true })
  assert.equal(shortcuts.size, 0, "global shortcut must not be grabbed without desktop_live_mode")

  assert.deepEqual(await host.handle("overlay-open"), { ok: true, value: true })
  assert.equal(aura.opened, 1)
  assert.deepEqual(mainWindow.throttling, [false])
  assert.deepEqual(
    await host.handle("overlay-update", {
      state: "speaking",
      mood: "celebrate",
      level: 0.75,
      muted: false,
      status: "Speaking...",
      agent: "Ditto",
      shape: "ears",
      tint: "#5AE89A",
    }),
    { ok: true, value: true },
  )
  assert.equal(aura.mirrorSnapshots.length, 1)
  assert.equal(aura.mirrorSnapshots[0].mood, "celebrate")
  assert.equal(aura.mirrorSnapshots[0].shape, "ears")

  aura.onOverlayAction("focus-app")
  assert.equal(mainWindow.shown, 1)
  assert.equal(mainWindow.focused, 1)
  assert.deepEqual(events.at(-1), { type: "overlay-action", action: "focus-app" })

  aura.onOverlayAction("approve", "approval-123")
  assert.deepEqual(events.at(-1), {
    type: "overlay-action",
    action: "approve",
    approvalId: "approval-123",
  })

  // Computer Use remains strictly blocked without the flag and consent.
  assert.deepEqual(await host.handle("computer-session-start"), {
    ok: false,
    code: "unavailable",
  })
  assert.deepEqual(computer.calls, [])

  // Once the flag is enabled, the global shortcut registers and triggers unified Live.
  await host.handle("set-available", true)
  assert.deepEqual([...shortcuts], ["CommandOrControl+Shift+L"])
  shortcutHandlers.get("CommandOrControl+Shift+L")()
  assert.deepEqual(events.at(-1), { type: "live-toggle-request" })

  assert.deepEqual(await host.handle("overlay-close"), { ok: true, value: true })
  assert.equal(aura.closed, 1)
  assert.deepEqual(mainWindow.throttling, [false, true])
})

test("unified Computer Use bridge registers no duplicate IPC and never sends legacy start to a mirroring aura", async () => {
  const { registerLiveBridge } = require("../src/live/live-bridge.cjs")
  const sentToAura = []
  const fakeWin = {
    isDestroyed: () => false,
    webContents: {
      mainFrame: {},
      send: (ch, payload) => sentToAura.push([ch, payload]),
      on() {},
      removeListener() {},
    },
  }
  const ipc = fakeIpc()
  const computer = fakeComputer()
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "ditto-live-bridge-noipc-"))
  const host = createComputerLiveHost({
    electron: {
      ipcMain: ipc,
      globalShortcut: { register: () => true, unregister: () => {} },
    },
    userDataDir: dir,
    logsDir: dir,
    getMainWindow: () => fakeWin,
    emit: () => {},
    modules: {
      computer,
      auraController: controller,
      diagnostics,
      computerSetup: {
        createComputerSetup: (view) => ({ show: () => {}, view }),
      },
      auraWindow: {
        createAuraWindow: () => ({
          open: async () => {},
          close: () => {},
          sendMirrorState: () => true,
          dispose: () => {},
          get window() {
            return fakeWin
          },
        }),
      },
      liveBridge: {
        registerLiveBridge: (opts) =>
          registerLiveBridge({
            ...opts,
            electron: {
              BrowserWindow: class {},
              desktopCapturer: { getSources: async () => [] },
              screen: {
                getAllDisplays: () => [],
                getCursorScreenPoint: () => ({ x: 0, y: 0 }),
                getDisplayNearestPoint: () => ({
                  id: 1,
                  bounds: { x: 0, y: 0, width: 1440, height: 900 },
                  scaleFactor: 2,
                }),
              },
              app: {},
            },
          }),
      },
    },
  })

  await host.handle("set-available", true)
  await computer.enable()
  await host.handle("overlay-open")
  assert.deepEqual(await host.handle("computer-session-start"), { ok: true, value: true })
  assert.equal(ipc.handlers.size, 0, "capture-only computerBridge must not register ditto-live IPC")
  assert.equal(
    sentToAura.some(([, payload]) => payload?.type === "start"),
    false,
    "mirroring aura must not receive legacy start command",
  )

  // A legacy live bridge can also coexist without duplicate IPC errors.
  const legacy = registerLiveBridge({
    ipcMain: ipc,
    computer,
    getMainWindow: () => fakeWin,
    getAuraWindow: () => fakeWin,
    getSession: async () => ({ token: "t", wsUrl: "wss://x", sessionId: "main" }),
    emit: () => {},
    electron: {
      BrowserWindow: class {},
      desktopCapturer: { getSources: async () => [] },
      screen: { getAllDisplays: () => [] },
      app: {},
    },
  })
  assert.ok(ipc.handlers.size > 0)
  await host.handle("computer-session-stop", "done")
  assert.ok(ipc.handlers.size > 0, "stopping computer session must not remove legacy IPC handlers")
  legacy.dispose()
  await host.close()
})

test("shared aura lifecycle guards prevent overlay from closing or stranding an active Live session", async () => {
  const context = setup()
  const { host, setupWindow, aura } = context
  await host.handle("set-available", true)
  await setupWindow.view.enable()
  await startLive(context)
  assert.equal(host.liveState, "active")

  // Opening and closing the overlay while Live is active must not close Live's window.
  await host.handle("overlay-open")
  const closedBefore = aura.closed
  await host.handle("overlay-close")
  assert.equal(aura.closed, closedBefore)
  assert.equal(host.liveState, "active")

  // If the shared aura window disappears while overlayOpen and Live are both active, Live stops too.
  await host.handle("overlay-open")
  aura.onGone("aura-closed")
  await new Promise(setImmediate)
  assert.equal(host.liveState, "idle")

  // A stale pending overlay open resolving after Live becomes active must not close Live's window.
  let resolveSlowOpen
  aura.openImpl = () =>
    new Promise((resolve) => {
      resolveSlowOpen = () => {
        aura.opened++
        aura.window = { id: aura.opened }
        resolve()
      }
    })
  const slowOverlay = host.handle("overlay-open")
  await new Promise(setImmediate)
  // Clear overlayOpen while open is pending, then start Live before slowOverlay resumes.
  await host.handle("overlay-close")
  aura.openImpl = null
  await startLive(context)
  const closedBeforeResolve = aura.closed
  resolveSlowOpen()
  assert.deepEqual(await slowOverlay, { ok: true, value: false })
  assert.equal(aura.closed, closedBeforeResolve, "stale overlay open must not close Live's window")
  await host.close()
})

test("unified Computer Use session ops enforce flag, consent, active session, and tool allowlist", async () => {
  const { host, setupWindow, bridges, events, aura } = setup()
  await host.handle("set-available", true)
  // Flag on alone is not consent.
  assert.deepEqual(await host.handle("computer-session-start"), {
    ok: false,
    code: "computer-disabled",
  })
  assert.deepEqual(await host.handle("computer-capture"), {
    ok: false,
    code: "computer-disabled",
  })

  await setupWindow.view.enable()
  assert.deepEqual(await host.handle("computer-session-start"), { ok: true, value: true })
  assert.equal(bridges.length, 1)
  assert.equal(bridges[0].started, 1)

  const frame = await host.handle("computer-capture", { maxWidth: 1280 })
  assert.equal(frame.ok, true)
  assert.equal(frame.value.data, "frame")
  const front = await host.handle("computer-frontmost")
  assert.equal(front.ok, true)
  assert.equal(front.value.app, "Safari")

  assert.deepEqual(await host.handle("computer-tool", "computer_click", { x: 1, y: 2 }), {
    ok: true,
    value: { ok: true, result: { name: "computer_click" } },
  })
  assert.deepEqual(await host.handle("computer-tool", "shell_exec", {}), {
    ok: false,
    code: "invalid-operation",
  })

  // System suspend / lock-screen closes overlay, stops computer session, and notifies renderer.
  await host.handle("overlay-open")
  await host.stop("lock-screen")
  assert.equal(aura.closed, 1)
  assert.equal(bridges[0].disposed, 1)
  assert.ok(events.some((e) => e.type === "live-stop-request" && e.reason === "lock-screen"))
  assert.deepEqual(await host.handle("computer-capture"), {
    ok: false,
    code: "computer-disabled",
  })
})

test("spoken consent needs a visible call, is single-use and never enables ordinary sessions", async () => {
  const { host, computer, aura } = setup()
  computer.prepareLiveCall = async (current) => ({ get enabled() { return current() } })
  await host.handle("set-available", true)
  await host.handle("set-signed-in", true)
  assert.equal((await host.handle("computer-voice", "offer")).ok, false)
  await host.handle("overlay-open")
  assert.equal((await host.handle("computer-voice", "accept")).value, false)
  await host.handle("computer-voice", "offer")
  await host.handle("computer-voice", "cancel")
  assert.equal((await host.handle("computer-voice", "accept")).value, false)
  await host.handle("computer-voice", "offer")
  assert.equal((await host.handle("computer-voice", "accept")).value, true)
  assert.equal(computer.enabled, false)
  aura.onGone("crash")
  assert.equal((await host.handle("computer-capture")).ok, false)
  await host.handle("overlay-open")
  assert.equal((await host.handle("computer-session-start")).ok, false)
  await host.close()
})

test("flag loss during an offer prevents even preparing the helper", async () => {
  const { host, computer } = setup()
  let preparations = 0
  computer.prepareLiveCall = async () => { preparations++ }
  await host.handle("set-available", true)
  await host.handle("set-signed-in", true)
  await host.handle("overlay-open")
  await host.handle("computer-voice", "offer")
  await host.handle("set-available", false)
  assert.equal((await host.handle("computer-voice", "accept")).ok, false)
  assert.equal(preparations, 0)
  await host.close()
})

for (const operation of ["revoke", "overlay-close", "computer-session-stop"]) {
  test(`${operation} cancels voice approval during permission checks`, async (t) => {
    const { host, computer } = setup()
    t.after(() => host.close())
    const ready = Promise.withResolvers()
    computer.prepareLiveCall = async () => ready.promise
    await host.handle("set-available", true)
    await host.handle("set-signed-in", true)
    await host.handle("overlay-open")
    assert.equal((await host.handle("computer-voice", "offer")).value, true)
    const approval = host.handle("computer-voice", "accept")
    await host.handle(operation)
    ready.resolve({ enabled: true })
    assert.equal((await approval).value, false)
    assert.equal((await host.handle("computer-capture")).ok, false)
    assert.equal(computer.enabled, false)
  })
}

// A new launch: a fresh host and helper over the same Mac-local policy folder.
async function launch(dir, { uid = "ana", grants, account = true } = {}) {
  const computer = fakeComputer(grants)
  computer.localPolicy = new ComputerLocalPolicy({ userDataDir: dir })
  const context = setup({ computer })
  if (account) {
    await context.host.handle("set-signed-in", true, uid)
    await context.host.handle("set-available", true)
    await new Promise(setImmediate)
  }
  return context
}
const policyDir = () => fs.mkdtempSync(path.join(os.tmpdir(), "ditto-consent-"))

async function enabledOnce() {
  const dir = policyDir()
  const first = await launch(dir)
  assert.equal(first.computer.enabled, false, "never on before the first Enable")
  await first.setupWindow.view.enable()
  return { dir, first }
}

test("Computer Use enabled once comes back on at the next launch", async () => {
  const { dir, first } = await enabledOnce()
  await first.host.close()
  assert.equal(first.computer.enabled, false)
  const next = await launch(dir)
  assert.equal(next.computer.enabled, true)
  assert.equal(next.setupWindow.shown, 0)
  assert.ok(next.events.some((e) => e.type === "computer-enabled" && e.enabled))
})

test("turning Computer Use off, STOP and signing the account out are remembered too", async () => {
  for (const [label, act] of [
    ["revoke", ({ host }) => host.handle("revoke")],
    ["setup window Stop", ({ setupWindow }) => setupWindow.view.stop()],
    [
      "emergency STOP",
      async ({ computer }) => {
        computer.localPolicy.stop("hotkey")
        await computer.stop()
        computer.localPolicy.resume()
      },
    ],
    ["sign-out", ({ computer }) => computer.localPolicy.setComputerUseOn("ana", false)],
  ]) {
    const { dir, first } = await enabledOnce()
    await act(first)
    await first.host.close()
    assert.equal((await launch(dir)).computer.enabled, false, label)
  }
})

test("one account's Computer Use choice never applies to another account", async () => {
  const { dir, first } = await enabledOnce()
  await first.host.handle("set-signed-in", true, "ben")
  await new Promise(setImmediate)
  assert.equal(first.computer.enabled, false, "off after switching accounts")
  await first.host.handle("set-signed-in", true, "ana")
  await new Promise(setImmediate)
  assert.equal(first.computer.enabled, true, "back on for the account that enabled it")
  assert.equal((await launch(dir, { uid: "ben" })).computer.enabled, false)
})

test("a page reload turns Computer Use back on although the sign-out is still stopping it", async () => {
  const { first } = await enabledOnce()
  const { host, computer } = first
  const stop = computer.stop
  computer.stop = async () => {
    await new Promise(setImmediate)
    return stop()
  }
  const signedOut = host.handle("set-signed-in", false)
  await host.handle("set-signed-in", true, "ana")
  await signedOut
  await new Promise(setImmediate)
  assert.equal(computer.enabled, true)
})

test("restoring still needs the flag and the macOS permissions, and retries when the helper restarts", async () => {
  const { dir } = await enabledOnce()
  const grants = { screenRecording: false }
  const denied = await launch(dir, { grants })
  assert.equal(denied.computer.enabled, false)

  const unflagged = await launch(dir, { account: false })
  await unflagged.host.handle("set-signed-in", true, "ana")
  await new Promise(setImmediate)
  assert.deepEqual(unflagged.computer.calls, [])

  const next = await launch(dir)
  await next.computer.stop()
  assert.equal(next.computer.enabled, false)
  await next.computer.prepare()
  next.computer.onChange(await next.computer.status())
  await new Promise(setImmediate)
  assert.equal(next.computer.enabled, true)
})
