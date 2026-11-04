// Computer Use and Live mode for the ditto-app desktop shell (DITTO-1606).
//
// Adapted from ditto-desktop feat/desktop-computer-use@d30f753 main.cjs
// (setupLive, toggleLive, the ditto:computer-* and ditto:live-* handlers).
// The extracted modules under ./src stay unchanged; this file only wires them.
//
// Default deny, three gates in order:
//   1. availability: the signed-in renderer reports the per-user
//      `desktop_live_mode` flag (off by default); nothing below runs without it.
//   2. consent: Computer Use is off until the person presses Enable in the
//      native setup window, after macOS Accessibility and Screen Recording are
//      granted to the separate helper. Consent is never persisted: every app
//      launch, revoke, sign-out, suspend and lock starts from off again.
//   3. Live: starting Live requires 1 and 2; disabling Computer Use stops it.
// The cloud relay (ComputerRelay, backend#3477) is not activated: the served
// API has no relay contract, so no lease ever leaves this process.
const fs = require("node:fs")
const path = require("node:path")

const OPERATIONS = Object.freeze([
  "status",
  "set-available",
  "open-setup",
  "revoke",
  "live-toggle",
  "live-status",
  "live-stop",
  "live-token",
])
const LIVE_WS_URL = "wss://api.heyditto.ai/api/v2/realtime/ws"
const LIVE_SHORTCUT = "CommandOrControl+Shift+L"
const LIVE_CHAT_SESSION = "main"
const SETTINGS_FILE = "computer-live.json"
const INVALID = Object.freeze({ ok: false, code: "invalid-operation" })

function errorMessage(error) {
  return error instanceof Error ? error.message : String(error)
}

function readSettings(file) {
  try {
    const info = fs.lstatSync(file)
    if (!info.isFile() || info.size > 64 * 1024) return {}
    const value = JSON.parse(fs.readFileSync(file, "utf8"))
    return value && typeof value === "object" && !Array.isArray(value)
      ? value
      : {}
  } catch {
    return {}
  }
}

function createComputerLiveHost({
  electron,
  userDataDir,
  logsDir,
  getMainWindow,
  emit,
  notify = () => {},
  logError = () => {},
  // Test seams; the extracted runtime modules by default.
  modules = {},
}) {
  const load = (name, file) => modules[name] ?? require(file)
  const { ComputerService } = load(
    "computerService",
    "./src/computer-service.cjs"
  )
  const { createComputerSetup } = load(
    "computerSetup",
    "./src/computer-setup.cjs"
  )
  const { createAuraWindow } = load("auraWindow", "./src/live/aura-window.cjs")
  const diagnosticsModule = load("diagnostics", "./src/live/diagnostics.cjs")
  const controllerModule = load(
    "auraController",
    "./src/live/aura-controller.cjs"
  )
  const { registerLiveBridge } = load(
    "liveBridge",
    "./src/live/live-bridge.cjs"
  )
  const { ipcMain, globalShortcut } = electron

  const settingsFile = path.join(userDataDir, SETTINGS_FILE)
  // Only window placement is kept on disk. Consent is deliberately absent.
  const getSetting = (key, fallback) =>
    readSettings(settingsFile)[key] ?? fallback
  const setSetting = (key, value) => {
    try {
      const next = { ...readSettings(settingsFile), [key]: value }
      fs.writeFileSync(settingsFile, `${JSON.stringify(next)}\n`, {
        mode: 0o600,
      })
    } catch (error) {
      logError("Failed to save Live setting", error)
    }
  }

  let available = false
  let closed = false
  let shortcut = false
  let liveBridge = null
  const computer =
    modules.computer ?? new ComputerService({ dataDir: userDataDir })
  computer.onChange = (status) => {
    if (!status.enabled) void live?.stop("computer-disabled")
    emit({ type: "computer-enabled", enabled: status.enabled === true })
  }
  // The setup window is the only place consent is given. It sees the service
  // through this view, so turning the flag off also refuses a window that was
  // already open.
  const unavailable = () =>
    Promise.reject(new Error("Computer Use is not available for this account."))
  const consentView = {
    get paths() {
      return computer.paths
    },
    status: () => computer.status(),
    prepare: () => (available ? computer.prepare() : unavailable()),
    enable: () => (available ? computer.enable() : unavailable()),
    restart: () => (available ? computer.restart() : unavailable()),
    stop: () => computer.stop(),
  }
  const computerSetup = createComputerSetup(consentView, () => ({
    connected: false,
  }))
  const diagnostics = diagnosticsModule.createLiveDiagnostics(
    path.join(logsDir, "live-diagnostics.json")
  )
  const stopDiagnostics = diagnosticsModule.registerLiveDiagnosticIPC({
    ipcMain,
    getAuraWindow: () => aura.window,
    record: (entry) => diagnostics.record(entry),
  })
  const aura = createAuraWindow({
    getSetting,
    setSetting,
    onGone: (reason) => {
      diagnostics.record({ event: "aura-gone", reason })
      if (live?.state === "idle") return
      void live.stop(reason)
      notify(
        "Live stopped",
        "The Live window closed unexpectedly. Start it again."
      )
    },
  })
  // Live borrows the signed-in renderer's Firebase token; it is never stored.
  const liveTokens = controllerModule.createTokenRequester({
    send: (id) => {
      const window = getMainWindow()
      if (!window) return false
      emit({ type: "live-token-request", id })
      return true
    },
  })
  const live = controllerModule.createLiveController({
    isComputerEnabled: () => available && computer.enabled === true,
    openComputerSetup: () => {
      if (available) computerSetup.show()
    },
    prepare: () => liveTokens.request(),
    open: async () => {
      liveBridge = registerLiveBridge({
        ipcMain,
        computer,
        getMainWindow,
        getAuraWindow: () => aura.window,
        getSession: async () => ({
          token: await liveTokens.request(),
          wsUrl: LIVE_WS_URL,
          // Every Live turn lands in the person's main chat, as on the desktop app.
          sessionId: LIVE_CHAT_SESSION,
        }),
        emit: (channel, value) => {
          if (channel === "ditto:live-state")
            emit({ type: "live-state", state: value })
        },
        recordDiagnostic: (entry) => diagnostics.record(entry),
      })
      liveBridge.onStop((reason) => {
        diagnostics.record({
          event: "stop",
          source: diagnosticsModule.liveDiagnosticStopSource(reason),
        })
        void live.stop("aura")
        const notice = controllerModule.liveStopNotice(reason)
        if (notice) notify("Live stopped", notice)
      })
      await aura.open()
      liveBridge.startSession()
    },
    // Disposing first lets the bridge send `stop` to the aura and end its
    // Computer Use session, which removes the cursor, before the window goes.
    close: (reason) => {
      diagnostics.record({
        event: "stop",
        source: diagnosticsModule.liveDiagnosticStopSource(reason),
      })
      const bridge = liveBridge
      liveBridge = null
      bridge?.dispose()
      aura.close()
    },
    onActive: (active) => emit({ type: "live-active", active }),
  })

  async function toggleLive() {
    if (closed || !available) return false
    try {
      await live.toggle()
    } catch (error) {
      notify("Live could not start", errorMessage(error))
    }
    return live.state !== "idle"
  }

  function setShortcut(enabled) {
    if (enabled && !shortcut) {
      shortcut = globalShortcut.register(LIVE_SHORTCUT, () => void toggleLive())
      if (!shortcut)
        logError(
          `Ditto Live shortcut ${LIVE_SHORTCUT} is in use by another app.`
        )
    } else if (!enabled && shortcut) {
      globalShortcut.unregister(LIVE_SHORTCUT)
      shortcut = false
    }
  }

  // Ends Live and revokes Computer Use consent. Safe to repeat.
  async function revoke(reason) {
    await live.stop(reason)
    await computer.stop()
  }

  async function status() {
    const computerStatus = available
      ? await computer.status()
      : {
          enabled: false,
          running: false,
          accessibility: false,
          screenRecording: false,
        }
    return {
      available,
      computer: {
        enabled: computerStatus.enabled === true,
        running: computerStatus.running === true,
        accessibility: computerStatus.accessibility === true,
        screenRecording: computerStatus.screenRecording === true,
      },
      live: { active: live.state !== "idle" },
    }
  }

  async function handle(operation, ...args) {
    if (closed) return { ok: false, code: "closed" }
    if (!OPERATIONS.includes(operation)) return INVALID
    switch (operation) {
      case "status":
        return { ok: true, value: await status() }
      case "set-available": {
        if (typeof args[0] !== "boolean") return INVALID
        available = args[0]
        setShortcut(available)
        if (!available) await revoke("unavailable")
        return { ok: true, value: await status() }
      }
      case "live-token": {
        const [id, reply] = args
        if (typeof id !== "string" || !reply || typeof reply !== "object")
          return INVALID
        return { ok: true, value: liveTokens.resolve(id, reply) }
      }
      case "live-stop":
        // The renderer signed out; Live and Computer Use must not keep acting for it.
        await revoke("signed-out")
        return { ok: true, value: true }
      case "revoke":
        await revoke("revoked")
        return { ok: true, value: await status() }
      case "live-status":
        return { ok: true, value: { active: live.state !== "idle" } }
    }
    // Everything below needs the per-user flag.
    if (!available) return { ok: false, code: "unavailable" }
    switch (operation) {
      case "open-setup":
        computerSetup.show()
        return { ok: true, value: true }
      case "live-toggle":
        return { ok: true, value: await toggleLive() }
    }
    return { ok: false, code: "invalid-operation" }
  }

  return {
    handle,
    toggleLive,
    stop: (reason) => live.stop(reason),
    get available() {
      return available
    },
    get liveState() {
      return live.state
    },
    async close() {
      if (closed) return
      await revoke("quit").catch((error) =>
        logError("Failed to stop Computer Use", error)
      )
      closed = true
      setShortcut(false)
      stopDiagnostics()
      aura.dispose?.()
    },
  }
}

module.exports = {
  createComputerLiveHost,
  OPERATIONS,
  LIVE_SHORTCUT,
  LIVE_WS_URL,
}
