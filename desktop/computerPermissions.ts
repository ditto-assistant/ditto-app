import { app, BrowserWindow, ipcMain, shell } from "electron"
import type { IpcMainInvokeEvent, WebContents } from "electron"

export const COMPUTER_PERMISSIONS_CHANNEL = "desktop:computer-permissions"
export const COMPUTER_PERMISSIONS_EVENT_CHANNEL =
  "desktop:computer-permissions-event"
export const HELPER_BUNDLE_ID = "ai.heyditto.computer-use"

export const SYSTEM_SETTINGS_PANES = Object.freeze({
  accessibility:
    "x-apple.systempreferences:com.apple.preference.security?Privacy_Accessibility",
  screenRecording:
    "x-apple.systempreferences:com.apple.preference.security?Privacy_ScreenCapture",
})

export type ComputerPermissionPane = keyof typeof SYSTEM_SETTINGS_PANES

export interface ComputerUseCapabilitiesSnapshot {
  accessibility: boolean
  screenRecording: boolean
  checkedAt: string
  /**
   * True when this Mac lets Ditto control its local browser. The backend refuses
   * local browser calls as "requires a newer version" when this is missing.
   */
  browserCdp?: boolean
  allowAutonomousLocalSocialWrites?: boolean
  autonomousSocialOrigins?: string[]
}

/** What this Mac tells the backend it can do. Null until macOS permissions are known. */
export function composeComputerUseCapabilities(input: {
  permissions: {
    accessibility: boolean
    screenRecording: boolean
    checkedAt: string
  } | null
  browserControlEnabled: boolean
  autonomousSocialOrigins: readonly string[]
}): ComputerUseCapabilitiesSnapshot | null {
  if (!input.permissions) return null
  const { accessibility, screenRecording, checkedAt } = input.permissions
  return {
    accessibility,
    screenRecording,
    checkedAt,
    browserCdp: input.browserControlEnabled,
    ...(input.autonomousSocialOrigins.length > 0
      ? {
          allowAutonomousLocalSocialWrites: true,
          autonomousSocialOrigins: [...input.autonomousSocialOrigins],
        }
      : {}),
  }
}

export interface ComputerPermissionsStatus {
  supported: boolean
  platform: string
  helperBundleId: string
  helperRunning: boolean
  checked: boolean
  accessibility: boolean
  screenRecording: boolean
  checkedAt: string | null
  error: string | null
}

export interface ComputerServiceLike {
  readonly paths: { app: string }
  prepare(): Promise<void>
  status(): Promise<{
    enabled: boolean
    running: boolean
    accessibility: boolean
    screenRecording: boolean
    permissionsChecked?: boolean
    probeError?: boolean
  }>
  restart(): Promise<unknown>
  stop(): Promise<unknown>
}

export interface RegisterComputerPermissionsOptions {
  getComputerService: () => ComputerServiceLike
  trustedSender: (event: IpcMainInvokeEvent) => boolean
  isAppContents: (contents: WebContents) => boolean
  logError: (message: string, error?: unknown) => void
  onPermissionsChange?: (
    snapshot: ComputerUseCapabilitiesSnapshot | null
  ) => void
  showPanel?: (
    sender: WebContents,
    pane: ComputerPermissionPane,
    helperPath: string
  ) => (() => void) | undefined
  platform?: string
  openExternal?: (url: string) => Promise<void>
  showItemInFolder?: (fullPath: string) => void
  now?: () => Date
}

function isPane(value: unknown): value is ComputerPermissionPane {
  return value === "accessibility" || value === "screenRecording"
}

function sanitizeError(error: unknown): string {
  const text = error instanceof Error ? error.message : String(error)
  return text.trim().slice(0, 200) || "Could not check macOS permissions."
}

/**
 * macOS TCC permission onboarding for Ditto Computer Use.app (DITTO-3255).
 *
 * Strictly read-only inspection + local System Settings deep-links + helper
 * restart. Never calls `enable()`, never starts a computer session, and never
 * activates any remote control relay.
 */
export function registerComputerPermissions(
  options: RegisterComputerPermissionsOptions
): {
  refreshIfRunning: () => Promise<ComputerPermissionsStatus>
  close: () => void
} {
  const platform = options.platform ?? process.platform
  const supported = platform === "darwin"
  const openExternal =
    options.openExternal ?? ((url) => shell.openExternal(url))
  const showItemInFolder =
    options.showItemInFolder ?? ((fullPath) => shell.showItemInFolder(fullPath))
  const now = options.now ?? (() => new Date())

  let closed = false
  let available = false
  let panel: { pane: ComputerPermissionPane; close: () => void } | undefined
  let generation = 0
  const dismissPanel = () => {
    generation++
    panel?.close()
    panel = undefined
  }
  let service: ComputerServiceLike | undefined
  let restartInFlight: Promise<ComputerPermissionsStatus> | null = null
  const makeStatus = (
    patch: Partial<ComputerPermissionsStatus> = {}
  ): ComputerPermissionsStatus => ({
    supported,
    platform,
    helperBundleId: HELPER_BUNDLE_ID,
    helperRunning: false,
    checked: false,
    accessibility: false,
    screenRecording: false,
    checkedAt: null,
    error: null,
    ...patch,
  })
  let lastStatus: ComputerPermissionsStatus = makeStatus()
  let lastReportedKey: string | null = null

  const emitStatus = (
    next: ComputerPermissionsStatus,
    { clearRemoteOnStop = false }: { clearRemoteOnStop?: boolean } = {}
  ) => {
    lastStatus = next
    if (panel && next.checked && next[panel.pane]) dismissPanel()
    for (const window of BrowserWindow.getAllWindows()) {
      if (!window.isDestroyed() && options.isAppContents(window.webContents)) {
        window.webContents.send(COMPUTER_PERMISSIONS_EVENT_CHANNEL, next)
      }
    }
    if (next.checked && next.checkedAt) {
      const key = `${next.accessibility}:${next.screenRecording}`
      if (key !== lastReportedKey) {
        lastReportedKey = key
        options.onPermissionsChange?.({
          accessibility: next.accessibility,
          screenRecording: next.screenRecording,
          checkedAt: next.checkedAt,
        })
      }
    } else if (clearRemoteOnStop && lastReportedKey !== null) {
      lastReportedKey = null
      options.onPermissionsChange?.(null)
    }
  }

  const getService = () => {
    service ??= options.getComputerService()
    return service
  }

  const queryHelperStatus = async (
    prepareFirst: boolean
  ): Promise<ComputerPermissionsStatus> => {
    if (!supported) return lastStatus
    try {
      const svc = getService()
      if (prepareFirst) {
        try {
          await svc.prepare()
        } catch (prepError) {
          options.logError("Computer Use helper preparation failed", prepError)
          let running = false
          try {
            const probe = await svc.status()
            running = probe?.running === true
          } catch {
            running = false
          }
          const next = makeStatus({
            helperRunning: running,
            checked: false,
            accessibility: lastStatus.accessibility,
            screenRecording: lastStatus.screenRecording,
            checkedAt: lastStatus.checkedAt,
            error: sanitizeError(prepError),
          })
          emitStatus(next, { clearRemoteOnStop: !running })
          return next
        }
      }
      const raw = await svc.status()
      if (raw?.probeError === true || raw?.permissionsChecked === false) {
        const next = makeStatus({
          helperRunning: raw?.running === true,
          checked: false,
          accessibility: lastStatus.accessibility,
          screenRecording: lastStatus.screenRecording,
          checkedAt: lastStatus.checkedAt,
          error:
            "Couldn't read permissions from Ditto Computer Use. Try checking again or restarting the helper.",
        })
        emitStatus(next)
        return next
      }
      const running = raw?.running === true
      if (!running) {
        const next = makeStatus({
          helperRunning: false,
          checked: false,
          accessibility: lastStatus.accessibility,
          screenRecording: lastStatus.screenRecording,
          checkedAt: lastStatus.checkedAt,
          error: prepareFirst
            ? "Ditto Computer Use is not running. Try restarting the helper."
            : null,
        })
        emitStatus(next, { clearRemoteOnStop: true })
        return next
      }
      if (
        typeof raw.accessibility !== "boolean" ||
        typeof raw.screenRecording !== "boolean"
      ) {
        const next = makeStatus({
          helperRunning: true,
          checked: false,
          accessibility: lastStatus.accessibility,
          screenRecording: lastStatus.screenRecording,
          checkedAt: lastStatus.checkedAt,
          error: "Ditto Computer Use returned an incomplete permission status.",
        })
        emitStatus(next)
        return next
      }
      const next = makeStatus({
        helperRunning: true,
        checked: true,
        accessibility: raw.accessibility,
        screenRecording: raw.screenRecording,
        checkedAt: now().toISOString(),
        error: null,
      })
      emitStatus(next)
      return next
    } catch (error) {
      options.logError("Computer Use permission check failed", error)
      const next = makeStatus({
        helperRunning: lastStatus.helperRunning,
        checked: false,
        accessibility: lastStatus.accessibility,
        screenRecording: lastStatus.screenRecording,
        checkedAt: lastStatus.checkedAt,
        error: sanitizeError(error),
      })
      emitStatus(next)
      return next
    }
  }

  ipcMain.handle(
    COMPUTER_PERMISSIONS_CHANNEL,
    async (event, operation: unknown, ...args: unknown[]) => {
      if (closed || !options.trustedSender(event)) {
        return { ok: false, code: "unauthorized" }
      }
      switch (operation) {
        case "set-available": {
          if (typeof args[0] !== "boolean") {
            return { ok: false, code: "invalid-operation" }
          }
          available = args[0]
          if (!available) dismissPanel()
          return { ok: true, value: available }
        }
        case "status": {
          if (!available) return { ok: false, code: "unavailable" }
          if (!supported) return { ok: true, value: lastStatus }
          if (!service) return { ok: true, value: lastStatus }
          return { ok: true, value: await queryHelperStatus(false) }
        }
        case "check": {
          if (!available) return { ok: false, code: "unavailable" }
          if (!supported) return { ok: true, value: lastStatus }
          return { ok: true, value: await queryHelperStatus(true) }
        }
        case "open-settings": {
          if (!available) return { ok: false, code: "unavailable" }
          const pane = args[0]
          if (!isPane(pane)) {
            return { ok: false, code: "invalid-operation" }
          }
          if (!supported) {
            return { ok: false, code: "unsupported" }
          }
          try {
            dismissPanel()
            const request = generation
            const svc = getService()
            let prepared = false
            try {
              await svc.prepare()
              prepared = true
            } catch (prepError) {
              options.logError(
                "Preparing Computer Use helper before opening System Settings failed",
                prepError
              )
            }
            if (request !== generation)
              return { ok: false, code: "unavailable" }
            await openExternal(SYSTEM_SETTINGS_PANES[pane])
            if (
              prepared &&
              request === generation &&
              !(lastStatus.checked && lastStatus[pane])
            ) {
              try {
                const close = options.showPanel?.(
                  event.sender,
                  pane,
                  svc.paths.app
                )
                if (close) panel = { pane, close }
              } catch (error) {
                options.logError("Could not show Computer Use panel", error)
              }
            }
            return { ok: true, value: await queryHelperStatus(false) }
          } catch (error) {
            options.logError("Opening macOS System Settings failed", error)
            return {
              ok: false,
              code: "open-settings-failed",
              message: sanitizeError(error),
            }
          }
        }
        case "restart-helper": {
          if (!available) return { ok: false, code: "unavailable" }
          if (!supported) return { ok: false, code: "unsupported" }
          try {
            if (!restartInFlight) {
              const svc = getService()
              restartInFlight = (async () => {
                try {
                  await svc.restart()
                  return await queryHelperStatus(false)
                } finally {
                  restartInFlight = null
                }
              })()
            }
            const next = await restartInFlight
            return { ok: true, value: next }
          } catch (error) {
            options.logError("Restarting Computer Use helper failed", error)
            return {
              ok: false,
              code: "restart-failed",
              message: sanitizeError(error),
            }
          }
        }
        case "reveal-helper": {
          if (!available) return { ok: false, code: "unavailable" }
          if (!supported) return { ok: false, code: "unsupported" }
          try {
            const svc = getService()
            await svc.prepare()
            showItemInFolder(svc.paths.app)
            return { ok: true, value: true }
          } catch (error) {
            options.logError("Revealing Computer Use helper failed", error)
            return {
              ok: false,
              code: "reveal-failed",
              message: sanitizeError(error),
            }
          }
        }
        default:
          return { ok: false, code: "invalid-operation" }
      }
    }
  )

  const close = () => {
    closed = true
    dismissPanel()
  }
  app.on("before-quit", close)

  return {
    refreshIfRunning: async () => {
      if (closed || !supported || !service) return lastStatus
      return queryHelperStatus(false)
    },
    close,
  }
}
