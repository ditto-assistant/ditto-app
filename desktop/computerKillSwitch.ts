import {
  app,
  BrowserWindow,
  globalShortcut,
  ipcMain,
  Menu,
  nativeImage,
  Notification,
  Tray,
} from "electron"
import type { IpcMainInvokeEvent, WebContents } from "electron"

export const COMPUTER_LOCAL_POLICY_CHANNEL = "desktop:computer-local-policy"
export const COMPUTER_LOCAL_POLICY_EVENT_CHANNEL =
  "desktop:computer-local-policy-event"
export const LOCAL_COMPUTER_STOP_HOTKEY = "CommandOrControl+Shift+Escape"

export interface BuiltinDeniedApp {
  id: string
  label: string
}

export interface ComputerLocalPolicyStatus {
  supported: boolean
  platform: string
  hotkey: string
  hotkeyRegistered: boolean
  trayActive: boolean
  localStopped: boolean
  localStoppedAt: string | null
  localStoppedReason: string | null
  deniedApps: string[]
  builtinDeniedApps: BuiltinDeniedApp[]
  logPath: string
}

export interface ComputerLocalLogEntry {
  ts: string
  toolName: string
  decision: string
  outcome: string
  code?: string
  reason?: string
  targetApp?: string
  args?: Record<string, unknown>
}

export interface ComputerLocalPolicyLike {
  status(): {
    localStopped: boolean
    browserControlEnabled?: boolean
    localStoppedAt: string | null
    localStoppedReason: string | null
    deniedApps: string[]
    builtinDeniedApps: BuiltinDeniedApp[]
    logPath: string
  }
  stop(reason?: string): ReturnType<ComputerLocalPolicyLike["status"]>
  resume(): ReturnType<ComputerLocalPolicyLike["status"]>
  addDeniedApp(app: string): ReturnType<ComputerLocalPolicyLike["status"]>
  removeDeniedApp(app: string): ReturnType<ComputerLocalPolicyLike["status"]>
  setDeniedApps(apps: string[]): ReturnType<ComputerLocalPolicyLike["status"]>
  readLog(limit?: number): ComputerLocalLogEntry[]
  setComputerUseOn(uid: string, on: boolean): void
}

export interface RegisterComputerKillSwitchOptions {
  getLocalPolicy: () => ComputerLocalPolicyLike
  stopComputerRuntime: (reason: string) => Promise<void>
  openSafetySettings?: () => void
  onPolicyChange?: (status: ComputerLocalPolicyStatus) => void
  trustedSender: (event: IpcMainInvokeEvent) => boolean
  isAppContents: (contents: WebContents) => boolean
  logError: (message: string, error?: unknown) => void
  platform?: string
  registerShortcut?: (accelerator: string, callback: () => void) => boolean
  unregisterShortcut?: (accelerator: string) => void
  createTray?: () => Tray | null
  notify?: (title: string, body: string) => void
}

/**
 * Kill Switch Layer 5 (DITTO-3258): Mac-local STOP menu-bar item, global
 * hotkey (Cmd+Shift+Esc), and Mac-local denied-apps policy.
 *
 * Local STOP persists on disk inside `computer-local-policy.json` and kills
 * the helper, relay, and Live computer sessions immediately. No server frame
 * or cloud API call can override it — only an explicit local resume on this Mac.
 */
export interface LiveViewTrayIndicator {
  active: boolean
  controlState: "agent" | "human" | "paused"
  viewerLabel?: string
}

export function registerComputerKillSwitch(
  options: RegisterComputerKillSwitchOptions
): {
  resumeLocally: () => ComputerLocalPolicyStatus
  triggerLocalStop: (reason?: string) => Promise<ComputerLocalPolicyStatus>
  getStatus: () => ComputerLocalPolicyStatus
  setLiveViewIndicator: (indicator: LiveViewTrayIndicator) => void
  close: () => void
} {
  const platform = options.platform ?? process.platform
  const supported = platform === "darwin"
  const registerShortcut =
    options.registerShortcut ??
    ((accel, cb) => {
      try {
        return globalShortcut.register(accel, cb)
      } catch {
        return false
      }
    })
  const unregisterShortcut =
    options.unregisterShortcut ??
    ((accel) => {
      try {
        globalShortcut.unregister(accel)
      } catch {
        // Ignore teardown errors when app is already quitting.
      }
    })
  const showNotice =
    options.notify ??
    ((title, body) => {
      try {
        if (!Notification.isSupported()) return
        new Notification({ title, body }).show()
      } catch {
        // Notification failure must never block STOP.
      }
    })

  let closed = false
  let hotkeyRegistered = false
  let tray: Tray | null = null
  let liveViewIndicator: LiveViewTrayIndicator = {
    active: false,
    controlState: "agent",
    viewerLabel: "",
  }

  const buildStatus = (): ComputerLocalPolicyStatus => {
    const raw = options.getLocalPolicy().status()
    return {
      supported,
      platform,
      hotkey: LOCAL_COMPUTER_STOP_HOTKEY,
      hotkeyRegistered,
      trayActive: Boolean(tray),
      localStopped: raw.localStopped,
      localStoppedAt: raw.localStoppedAt,
      localStoppedReason: raw.localStoppedReason,
      deniedApps: raw.deniedApps,
      builtinDeniedApps: raw.builtinDeniedApps,
      logPath: raw.logPath,
    }
  }

  const updateTrayMenu = (status: ComputerLocalPolicyStatus) => {
    if (!tray || tray.isDestroyed()) return
    try {
      const viewer = liveViewIndicator.viewerLabel?.trim() || "phone"
      const isControlled =
        liveViewIndicator.active && liveViewIndicator.controlState === "human"
      const title = status.localStopped
        ? "Ditto STOPPED"
        : isControlled
          ? `Ditto · Controlled`
          : liveViewIndicator.active
            ? `Ditto · Viewed`
            : "Ditto"
      const tooltip = status.localStopped
        ? "Ditto local computer control is STOPPED on this Mac"
        : isControlled
          ? `Controlled from ${viewer} — click to STOP`
          : liveViewIndicator.active
            ? `Viewed from ${viewer} — click to STOP`
            : "Ditto local computer safety — click to STOP"
      const statusLabel = status.localStopped
        ? "Local Computer: STOPPED on this Mac"
        : isControlled
          ? `Controlled from ${viewer}`
          : liveViewIndicator.active
            ? `Viewed from ${viewer}`
            : "Local Computer: Ready"
      tray.setTitle(title)
      tray.setToolTip(tooltip)
      const menu = Menu.buildFromTemplate([
        {
          label: statusLabel,
          enabled: false,
        },
        { type: "separator" },
        {
          label: "STOP Local Computer Control",
          accelerator: LOCAL_COMPUTER_STOP_HOTKEY,
          click: () => {
            void triggerLocalStop("menu_bar").catch((error) => {
              options.logError("Tray STOP menu handler failed", error)
            })
          },
        },
        ...(status.localStopped
          ? [
              {
                label: "Resume on this Mac",
                click: () => {
                  try {
                    resumeLocally()
                  } catch (error) {
                    options.logError("Tray resume failed", error)
                    showNotice(
                      "Could not resume",
                      "Try again in Ditto settings."
                    )
                  }
                },
              },
            ]
          : []),
        { type: "separator" },
        {
          label: "Local Computer Safety Settings…",
          click: () => {
            options.openSafetySettings?.()
          },
        },
      ])
      tray.setContextMenu(menu)
    } catch (error) {
      options.logError("Failed to refresh local computer tray menu", error)
    }
  }

  const emitStatus = (): ComputerLocalPolicyStatus => {
    const next = buildStatus()
    updateTrayMenu(next)
    try {
      options.onPolicyChange?.(next)
    } catch (error) {
      options.logError("Computer kill-switch policy listener failed", error)
    }
    for (const win of BrowserWindow.getAllWindows()) {
      if (!win.isDestroyed() && options.isAppContents(win.webContents)) {
        win.webContents.send(COMPUTER_LOCAL_POLICY_EVENT_CHANNEL, next)
      }
    }
    return next
  }

  let stopInFlight: Promise<ComputerLocalPolicyStatus> | null = null

  const triggerLocalStop = async (
    reason = "manual"
  ): Promise<ComputerLocalPolicyStatus> => {
    if (stopInFlight) return stopInFlight
    const run = (async () => {
      // Persist STOP on disk FIRST so even if stopping the runtime throws or
      // races with a reconnect, every new action is already refused locally.
      // If disk persistence fails, still stop the runtime and surface a clear
      // notice rather than aborting shutdown.
      let persistError: unknown
      let persistFailed = false
      try {
        options.getLocalPolicy().stop(reason)
      } catch (error) {
        persistFailed = true
        persistError = error
        options.logError("Failed to persist Mac-local STOP policy", error)
      }
      let stopError: unknown
      let stopFailed = false
      try {
        await options.stopComputerRuntime(reason)
      } catch (error) {
        stopFailed = true
        stopError = error
        options.logError("Stopping local computer runtime failed", error)
      }
      const next = emitStatus()
      if (persistFailed || stopFailed) {
        if (persistFailed && stopFailed) {
          showNotice(
            "Local computer STOP incomplete",
            "The STOP setting could not be saved or active sessions confirmed stopped. Some sessions may still be running."
          )
        } else if (persistFailed) {
          showNotice(
            "Local computer stopped (could not save STOP flag)",
            "Active sessions were stopped, but the STOP setting could not be saved to disk."
          )
        } else {
          showNotice(
            "Local computer STOP incomplete",
            "The STOP setting was saved, but active sessions could not be confirmed stopped. Some sessions may still be running."
          )
        }
        throw persistFailed ? persistError : stopError
      }
      showNotice(
        "Local computer control stopped",
        "Ditto stopped local computer actions on this Mac. Resume directly on this Mac when ready."
      )
      return next
    })()
    stopInFlight = run
    try {
      return await run
    } finally {
      if (stopInFlight === run) stopInFlight = null
    }
  }

  const resumeLocally = () => {
    if (closed || !supported || stopInFlight) {
      throw new Error("Local computer control cannot resume right now.")
    }
    options.getLocalPolicy().resume()
    return emitStatus()
  }

  const ensureControlsInstalled = () => {
    if (closed || !supported) return
    if (!hotkeyRegistered) {
      hotkeyRegistered = registerShortcut(LOCAL_COMPUTER_STOP_HOTKEY, () => {
        void triggerLocalStop("hotkey").catch((error) => {
          options.logError("Global STOP hotkey handler failed", error)
        })
      })
      if (!hotkeyRegistered) {
        options.logError(
          `Could not register global STOP hotkey (${LOCAL_COMPUTER_STOP_HOTKEY}); another app may own it`,
          new Error("globalShortcut.register returned false")
        )
      }
    }
    if (!tray) {
      try {
        if (options.createTray) {
          tray = options.createTray()
        } else {
          // Empty template image with a crisp menu-bar title works cleanly on
          // macOS dark & light menu bars without requiring a binary icon file.
          const img = nativeImage.createEmpty()
          tray = new Tray(img)
        }
        if (tray) updateTrayMenu(buildStatus())
      } catch (error) {
        options.logError("Could not initialize local computer STOP tray", error)
        tray = null
      }
    }
  }

  if (app.isReady()) {
    ensureControlsInstalled()
  } else {
    void app.whenReady().then(() => ensureControlsInstalled())
  }

  ipcMain.handle(
    COMPUTER_LOCAL_POLICY_CHANNEL,
    async (event, operation: unknown, ...args: unknown[]) => {
      if (closed || !options.trustedSender(event)) {
        return { ok: false, code: "unauthorized" }
      }
      try {
        switch (operation) {
          case "status":
            return { ok: true, value: buildStatus() }
          case "stop": {
            const reason =
              typeof args[0] === "string" && args[0].trim()
                ? args[0].trim()
                : "settings_stop"
            return { ok: true, value: await triggerLocalStop(reason) }
          }
          case "resume": {
            return { ok: true, value: resumeLocally() }
          }
          case "add-denied-app": {
            if (typeof args[0] !== "string" || !args[0].trim()) {
              return { ok: false, code: "invalid-operation" }
            }
            options.getLocalPolicy().addDeniedApp(args[0])
            return { ok: true, value: emitStatus() }
          }
          case "remove-denied-app": {
            if (typeof args[0] !== "string" || !args[0].trim()) {
              return { ok: false, code: "invalid-operation" }
            }
            options.getLocalPolicy().removeDeniedApp(args[0])
            return { ok: true, value: emitStatus() }
          }
          case "set-denied-apps": {
            if (!Array.isArray(args[0])) {
              return { ok: false, code: "invalid-operation" }
            }
            options
              .getLocalPolicy()
              .setDeniedApps(
                args[0].filter((v): v is string => typeof v === "string")
              )
            return { ok: true, value: emitStatus() }
          }
          case "read-log": {
            const limit = typeof args[0] === "number" ? args[0] : 50
            return { ok: true, value: options.getLocalPolicy().readLog(limit) }
          }
          default:
            return { ok: false, code: "invalid-operation" }
        }
      } catch (error) {
        options.logError("Local computer policy operation failed", error)
        return { ok: false, code: "policy-failed" }
      }
    }
  )

  const close = () => {
    if (closed) return
    closed = true
    if (hotkeyRegistered) {
      unregisterShortcut(LOCAL_COMPUTER_STOP_HOTKEY)
      hotkeyRegistered = false
    }
    if (tray && !tray.isDestroyed()) {
      tray.destroy()
    }
    tray = null
  }

  app.on("before-quit", close)

  const setLiveViewIndicator = (indicator: LiveViewTrayIndicator) => {
    if (closed) return
    liveViewIndicator = {
      active: Boolean(indicator.active),
      controlState:
        indicator.controlState === "human" ||
        indicator.controlState === "paused"
          ? indicator.controlState
          : "agent",
      viewerLabel: indicator.viewerLabel?.trim() || "",
    }
    if (liveViewIndicator.active) {
      ensureControlsInstalled()
    }
    updateTrayMenu(buildStatus())
  }

  return {
    resumeLocally,
    triggerLocalStop,
    getStatus: buildStatus,
    setLiveViewIndicator,
    close,
  }
}
