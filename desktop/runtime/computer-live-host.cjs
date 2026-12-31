// Computer Use and Unified Live Mode host for Ditto Desktop (DITTO-1606, DITTO-1001, DITTO-1420).
//
// Two cleanly separated capabilities share this host:
//   1. Floating Ditto Pixel Live Overlay + Global Shortcut (Cmd+Shift+L):
//      Available to every signed-in Ditto Desktop user. No Computer Use
//      privileges, no Accessibility or Screen Recording access, and no
//      native helper process. Mirrors unified LiveModeContext state/emotions
//      into the always-on-top transparent floating Pixel window and forwards
//      user control actions back to the main window.
//   2. Desktop Computer Use (default deny, three gates in order):
//      a. availability: the signed-in renderer reports `desktop_live_mode`.
//      b. consent: Computer Use is off until the person presses Enable in the
//         native setup window or approves by voice for one Live call, after macOS Accessibility and Screen Recording
//         are granted. Enable is remembered on this Mac for that Ditto account
//         and restored at the next launch, until the person turns it off,
//         presses STOP or signs the account out. Voice consent is never kept.
//      c. active session: screen capture, frontmost-app context, and the 8
//         desktop tools run only while a unified (or legacy) Live session has
//         started a computer session with (a) and (b) satisfied.
const fs = require("node:fs")
const path = require("node:path")

const OPERATIONS = Object.freeze([
  "status",
  "set-available",
  "set-signed-in",
  "open-setup",
  "revoke",
  "live-toggle",
  "live-status",
  "live-stop",
  "live-token",
  "overlay-open",
  "overlay-close",
  "overlay-update",
  "focus-main",
  "computer-session-start",
  "computer-voice",
  "computer-session-stop",
  "computer-capture",
  "computer-frontmost",
  "computer-tool",
])
const DESKTOP_TOOLS = new Set([
  "computer_click",
  "computer_type_text",
  "computer_press_key",
  "computer_scroll",
  "computer_drag",
  "computer_open_app",
  "computer_get_state",
  "ditto_app",
])
const LIVE_WS_URL = "wss://api.heyditto.ai/api/v2/realtime/ws"
const LIVE_SHORTCUT = "CommandOrControl+Shift+L"
const LIVE_CHAT_SESSION = "main"
const SETTINGS_FILE = "computer-live.json"
const INVALID = Object.freeze({ ok: false, code: "invalid-operation" })

function errorMessage(error) {
  return error instanceof Error ? error.message : String(error)
}

function clipText(value, max) {
  if (typeof value !== "string") return null
  const trimmed = value.trim()
  if (!trimmed) return null
  return trimmed.length <= max ? trimmed : `${trimmed.slice(0, max - 1)}…`
}

function sanitizeMirrorSnapshot(raw) {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null
  const approval =
    raw.pendingApproval &&
    typeof raw.pendingApproval === "object" &&
    !Array.isArray(raw.pendingApproval) &&
    typeof raw.pendingApproval.id === "string" &&
    raw.pendingApproval.id
      ? {
          id: raw.pendingApproval.id.slice(0, 200),
          title: clipText(raw.pendingApproval.title, 160) ?? "Approve action?",
          summary: clipText(raw.pendingApproval.summary, 280),
          delegated: raw.pendingApproval.delegated === true,
        }
      : null
  return {
    state: typeof raw.state === "string" ? raw.state.slice(0, 40) : "idle",
    mood: typeof raw.mood === "string" ? raw.mood.slice(0, 40) : "",
    motion: typeof raw.motion === "string" ? raw.motion.slice(0, 20) : "",
    emoteSeq:
      typeof raw.emoteSeq === "number" && Number.isFinite(raw.emoteSeq)
        ? raw.emoteSeq
        : 0,
    level:
      typeof raw.level === "number" && Number.isFinite(raw.level)
        ? Math.max(0, Math.min(1, raw.level))
        : 0,
    muted: raw.muted === true,
    status: clipText(raw.status, 80) ?? "",
    caption: clipText(raw.caption, 280),
    agent: clipText(raw.agent, 80),
    shape: typeof raw.shape === "string" ? raw.shape.slice(0, 24) : "round",
    tint: typeof raw.tint === "string" ? raw.tint.slice(0, 24) : "#5CE1E6",
    rimColor:
      typeof raw.rimColor === "string" ? raw.rimColor.slice(0, 24) : "#B9F6F8",
    coreColor:
      typeof raw.coreColor === "string"
        ? raw.coreColor.slice(0, 24)
        : "#0B2236",
    headColor:
      typeof raw.headColor === "string" ? raw.headColor.slice(0, 24) : "",
    startedAt:
      typeof raw.startedAt === "number" && Number.isFinite(raw.startedAt)
        ? raw.startedAt
        : null,
    cameraOn: raw.cameraOn === true,
    cameraVisible: raw.cameraVisible === true,
    cameraAvailable: raw.cameraAvailable === true,
    computerUseAvailable: raw.computerUseAvailable === true,
    computerUseEnabled: raw.computerUseEnabled === true,
    computerUseActive: raw.computerUseActive === true,
    pendingApproval: approval,
  }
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
  focusApp = () => {},
  notify = () => {},
  logError = () => {},
  onPermissionsChange,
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
  // Only window placement is kept here. Consent is in the Mac-local policy.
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
  let signedIn = false
  let account = null
  let restoring = null
  let revoking = Promise.resolve()
  let closed = false
  let shortcut = false
  let overlayOpen = false
  let liveBridge = null
  let computerBridge = null
  let voiceView = null
  let voiceDeadline = 0
  let voiceEpoch = 0

  const setMainBackgroundThrottling = (throttled) => {
    try {
      const win = getMainWindow?.()
      if (win && !win.isDestroyed?.()) {
        win.webContents?.setBackgroundThrottling?.(throttled)
      }
    } catch {
      // Non-fatal in test doubles or windows without webContents.
    }
  }

  const focusMainWindow = () => {
    const win = getMainWindow?.()
    if (!win || win.isDestroyed?.()) return false
    if (win.isMinimized?.()) win.restore?.()
    win.show?.()
    win.focus?.()
    focusApp()
    return true
  }

  const computer =
    modules.computer ?? new ComputerService({ dataDir: userDataDir })
  let lastReportedPermissions = null
  const reportPermissions = (status) => {
    if (typeof onPermissionsChange !== "function") return
    if (status?.probeError === true || status?.permissionsChecked === false) {
      // Transient permissions_status query failure: preserve last known capabilities.
      return
    }
    if (!status || status.running !== true) {
      if (lastReportedPermissions !== null) {
        lastReportedPermissions = null
        onPermissionsChange(null)
      }
      return
    }
    const key = `${status.accessibility === true}:${status.screenRecording === true}`
    if (key === lastReportedPermissions) return
    lastReportedPermissions = key
    onPermissionsChange({
      accessibility: status.accessibility === true,
      screenRecording: status.screenRecording === true,
      checkedAt: new Date().toISOString(),
    })
  }
  computer.onChange = (status) => {
    if (!status.enabled && (!status.running || computerBridge)) {
      stopComputerSession("computer-disabled")
      void live?.stop("computer-disabled")
    }
    reportPermissions(status)
    emit({ type: "computer-enabled", enabled: status.enabled === true })
    // The helper came up again (a restart, or a permission check): a choice
    // that could not be restored earlier can be now.
    if (status.running && !status.enabled) void restoreConsent()
  }

  const policy = computer.localPolicy
  const wantsComputerUse = () =>
    !closed &&
    available &&
    account !== null &&
    computer.enabled !== true &&
    policy?.isComputerUseOn(account) === true

  // Turns Computer Use back on for an account that turned it on before. Every
  // check of a first Enable applies again: macOS permissions and local STOP.
  function restoreConsent() {
    if (restoring || !wantsComputerUse()) return restoring
    const restore = async () => {
      try {
        // A revoke still in progress would stop the helper that this starts.
        await revoking
        if (wantsComputerUse()) await computer.enable()
      } catch (error) {
        logError("Computer Use could not be turned back on", error)
      } finally {
        restoring = null
      }
    }
    return (restoring = restore())
  }

  // The person turned Computer Use off. Forgets first, so nothing turns it back
  // on while `stop` runs; a choice that could not be saved is still an error.
  async function turnOff(stop) {
    let failure = null
    try {
      if (account !== null) policy?.setComputerUseOn(account, false)
    } catch (error) {
      failure = error
    }
    const result = await stop()
    if (failure) throw failure
    return result
  }

  async function enableAndRemember() {
    const uid = account
    const result = await computer.enable()
    if (uid !== null && uid === account && computer.enabled) {
      try {
        policy?.setComputerUseOn(uid, true)
      } catch (error) {
        logError("Computer Use will be off at the next launch", error)
      }
    }
    return result
  }

  // Only setup can enable Computer Use beyond one call. It sees the service
  // through this view, so turning the flag off also refuses a window that was
  // already open.
  const unavailable = () =>
    Promise.reject(new Error("Computer Use is not available for this account."))
  const consentView = {
    get paths() {
      return computer.paths
    },
    status: () => computer.status(),
    prepare: async () => {
      if (!available) return unavailable()
      await computer.prepare()
      await restoring
    },
    enable: () => (available ? enableAndRemember() : unavailable()),
    restart: async () => {
      if (!available) return unavailable()
      await computer.restart()
      await restoring
      return computer.status()
    },
    stop: () => turnOff(() => computer.stop()),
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
    onOverlayAction: (action, approvalId) => {
      if (action === "focus-app") focusMainWindow()
      emit({
        type: "overlay-action",
        action,
        ...(typeof approvalId === "string" && approvalId ? { approvalId } : {}),
      })
    },
    onGone: (reason) => {
      diagnostics.record({ event: "aura-gone", reason })
      if (overlayOpen) {
        overlayOpen = false
        if (voiceView || voiceDeadline) stopComputerSession("overlay-gone")
        ++voiceEpoch
        setMainBackgroundThrottling(true)
        emit({ type: "overlay-gone", reason })
        if (live?.state === "idle") return
      }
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

  // The isolated preload relays a completed Live consent exchange.
  // The floating window must remain present so the user can stop control.
  async function voiceConsent(step) {
    if (
      closed ||
      !available ||
      !signedIn ||
      !overlayOpen ||
      !aura.window ||
      computer.enabled ||
      computerBridge
    )
      return { ok: false, code: "computer-disabled" }
    if (step === "offer") {
      ++voiceEpoch
      voiceDeadline = Date.now() + 30000
      return { ok: true, value: true }
    }
    const pending = Date.now() < voiceDeadline
    voiceDeadline = 0
    const epoch = ++voiceEpoch
    if (!pending || step !== "accept") return { ok: true, value: false }
    const current = () =>
      !closed &&
      signedIn &&
      available &&
      overlayOpen &&
      !!aura.window &&
      epoch === voiceEpoch
    try {
      const view = await computer.prepareLiveCall(current)
      if (!view.enabled || !current()) return { ok: true, value: false }
      voiceView = view
      return startComputerSession()
    } catch {
      if (current()) computerSetup.show()
      return { ok: false, code: "computer-disabled" }
    }
  }

  function startComputerSession() {
    if (!available || (voiceView ?? computer).enabled !== true) {
      return { ok: false, code: "computer-disabled" }
    }
    if (computerBridge) return { ok: true, value: true }
    // Unified Live runs in the main renderer and mirrors into the aura window.
    // Register no `ditto-live:*` IPC channels here (avoiding duplicate-handler
    // collisions with legacy Live) and do not send a legacy `start` command to
    // the mirroring aura window.
    computerBridge = registerLiveBridge({
      ipcMain,
      computer: voiceView ?? computer,
      getMainWindow,
      getAuraWindow: () => aura.window,
      getSession: async () => ({
        token: "",
        wsUrl: LIVE_WS_URL,
        sessionId: LIVE_CHAT_SESSION,
      }),
      emit: () => {},
      recordDiagnostic: (entry) => diagnostics.record(entry),
      registerIpc: false,
      notifyAura: false,
    })
    computerBridge.startSession({ notifyAura: false })
    return { ok: true, value: true }
  }

  function stopComputerSession(reason = "stopped") {
    ++voiceEpoch
    voiceDeadline = 0
    voiceView = null
    const bridge = computerBridge
    computerBridge = null
    if (!bridge) return false
    diagnostics.record({
      event: "stop",
      source: diagnosticsModule.liveDiagnosticStopSource(reason),
    })
    bridge.dispose()
    return true
  }

  async function openOverlay() {
    if (closed) return false
    if (overlayOpen && aura.window) return true
    overlayOpen = true
    setMainBackgroundThrottling(false)
    try {
      await aura.open({ skipMicCheck: true })
      if (!overlayOpen || closed) {
        if (live.state === "idle") aura.close({ immediate: true })
        setMainBackgroundThrottling(true)
        return false
      }
      return true
    } catch (error) {
      overlayOpen = false
      setMainBackgroundThrottling(true)
      throw error
    }
  }

  function closeOverlay() {
    if (!overlayOpen) return false
    overlayOpen = false
    if (voiceView || voiceDeadline) stopComputerSession("overlay-closed")
    ++voiceEpoch
    setMainBackgroundThrottling(true)
    if (live.state === "idle") aura.close({ immediate: true })
    return true
  }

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

  function onGlobalShortcut() {
    if (closed) return
    if (signedIn) {
      emit({ type: "live-toggle-request" })
      return
    }
    if (available) void toggleLive()
  }

  function syncShortcut() {
    // Keep the global shortcut gated behind `desktop_live_mode` (`available`)
    // so non-flagged users keep Cmd+Shift+L in VS Code, Safari, etc.
    const want = !closed && available
    if (want && !shortcut) {
      shortcut = globalShortcut.register(LIVE_SHORTCUT, onGlobalShortcut)
      if (!shortcut)
        logError(
          `Ditto Live shortcut ${LIVE_SHORTCUT} is in use by another app.`
        )
    } else if (!want && shortcut) {
      globalShortcut.unregister(LIVE_SHORTCUT)
      shortcut = false
    }
  }

  // Ends Live and turns Computer Use off. Safe to repeat. The remembered choice
  // stays: only the "revoke" operation and the setup window's Stop forget it.
  function revoke(reason) {
    const run = async () => {
      stopComputerSession(reason)
      await live.stop(reason)
      await computer.stop()
    }
    const done = run()
    revoking = Promise.allSettled([revoking, done])
    return done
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
      live: { active: live.state !== "idle" || overlayOpen },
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
        syncShortcut()
        if (!available) await revoke("unavailable")
        else void restoreConsent()
        return { ok: true, value: await status() }
      }
      case "set-signed-in": {
        if (typeof args[0] !== "boolean") return INVALID
        const previous = account
        signedIn = args[0]
        account =
          signedIn && typeof args[1] === "string" && args[1] ? args[1] : null
        syncShortcut()
        if (!signedIn) closeOverlay()
        // One account's choice never carries over to the next account.
        if (!signedIn || (previous !== null && previous !== account))
          await revoke("signed-out")
        void restoreConsent()
        return { ok: true, value: signedIn }
      }
      case "overlay-open":
        return { ok: true, value: await openOverlay() }
      case "overlay-close":
        return { ok: true, value: closeOverlay() }
      case "overlay-update": {
        const snapshot = sanitizeMirrorSnapshot(args[0])
        if (!snapshot) return INVALID
        return { ok: true, value: aura.sendMirrorState?.(snapshot) === true }
      }
      case "focus-main":
        return { ok: true, value: focusMainWindow() }
      case "live-token": {
        const [id, reply] = args
        if (typeof id !== "string" || !reply || typeof reply !== "object")
          return INVALID
        return { ok: true, value: liveTokens.resolve(id, reply) }
      }
      case "live-stop":
        // The renderer signed out; Live and Computer Use must not keep acting for it.
        closeOverlay()
        await revoke("signed-out")
        return { ok: true, value: true }
      case "revoke":
        await turnOff(() => revoke("revoked"))
        return { ok: true, value: await status() }
      case "live-status":
        return {
          ok: true,
          value: { active: live.state !== "idle" || overlayOpen },
        }
      case "computer-session-stop":
        return {
          ok: true,
          value: stopComputerSession(
            typeof args[0] === "string" ? args[0].slice(0, 80) : "stopped"
          ),
        }
    }
    // Everything below needs the per-user `desktop_live_mode` flag.
    if (!available) return { ok: false, code: "unavailable" }
    switch (operation) {
      case "open-setup":
        computerSetup.show()
        return { ok: true, value: true }
      case "live-toggle":
        return { ok: true, value: await toggleLive() }
      case "computer-voice":
        return voiceConsent(args[0])
      case "computer-session-start":
        return startComputerSession()
      case "computer-capture": {
        if (!computerBridge || (voiceView ?? computer).enabled !== true)
          return { ok: false, code: "computer-disabled" }
        const opts =
          args[0] && typeof args[0] === "object" && !Array.isArray(args[0])
            ? args[0]
            : {}
        return { ok: true, value: await computerBridge.capture(opts) }
      }
      case "computer-frontmost": {
        if (!computerBridge || (voiceView ?? computer).enabled !== true)
          return { ok: false, code: "computer-disabled" }
        return { ok: true, value: await computerBridge.frontmost() }
      }
      case "computer-tool": {
        if (!computerBridge || (voiceView ?? computer).enabled !== true)
          return { ok: false, code: "computer-disabled" }
        const [name, toolArgs] = args
        if (typeof name !== "string" || !DESKTOP_TOOLS.has(name))
          return { ok: false, code: "invalid-operation" }
        return { ok: true, value: await computerBridge.tool(name, toolArgs) }
      }
    }
    return { ok: false, code: "invalid-operation" }
  }

  return {
    handle,
    toggleLive,
    stop: async (reason) => {
      closeOverlay()
      stopComputerSession(reason)
      emit({ type: "live-stop-request", reason })
      await live.stop(reason)
    },
    get available() {
      return available
    },
    get liveState() {
      return live.state
    },
    async close() {
      if (closed) return
      account = null
      closeOverlay()
      await revoke("quit").catch((error) =>
        logError("Failed to stop Computer Use", error)
      )
      closed = true
      signedIn = false
      available = false
      syncShortcut()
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
  sanitizeMirrorSnapshot,
}
