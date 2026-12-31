import { describe, expect, it, vi } from "vitest"
import type { ComputerLocalPolicyLike } from "./computerKillSwitch"

const ipcHandlers = new Map<string, (...args: unknown[]) => unknown>()

vi.mock("electron", () => ({
  app: {
    isReady: () => true,
    whenReady: () => Promise.resolve(),
    on: vi.fn(),
  },
  BrowserWindow: {
    getAllWindows: () => [],
  },
  globalShortcut: {
    register: vi.fn(() => true),
    unregister: vi.fn(),
  },
  ipcMain: {
    handle: vi.fn(
      (channel: string, handler: (...args: unknown[]) => unknown) => {
        ipcHandlers.set(channel, handler)
      }
    ),
  },
  Menu: {
    buildFromTemplate: vi.fn((tpl: unknown) => tpl),
  },
  nativeImage: {
    createEmpty: vi.fn(() => ({})),
  },
  Notification: vi.fn().mockImplementation(() => ({ show: vi.fn() })),
  Tray: vi.fn().mockImplementation(() => ({
    setTitle: vi.fn(),
    setToolTip: vi.fn(),
    setContextMenu: vi.fn(),
    isDestroyed: () => false,
    destroy: vi.fn(),
  })),
}))

import {
  COMPUTER_LOCAL_POLICY_CHANNEL,
  LOCAL_COMPUTER_STOP_HOTKEY,
  registerComputerKillSwitch,
} from "./computerKillSwitch"

function fakePolicy(): ComputerLocalPolicyLike {
  let state = {
    localStopped: false,
    localStoppedAt: null as string | null,
    localStoppedReason: null as string | null,
    deniedApps: [] as string[],
    builtinDeniedApps: [
      { id: "com.apple.keychainaccess", label: "Keychain Access" },
    ],
    logPath: "/tmp/computer-actions.jsonl",
  }
  return {
    status: () => ({ ...state, deniedApps: [...state.deniedApps] }),
    stop: (reason = "manual") => {
      state = {
        ...state,
        localStopped: true,
        localStoppedAt: "2026-12-03T11:00:00.000Z",
        localStoppedReason: reason,
      }
      return { ...state }
    },
    resume: () => {
      state = {
        ...state,
        localStopped: false,
        localStoppedAt: null,
        localStoppedReason: null,
      }
      return { ...state }
    },
    setComputerUseOn: () => {},
    addDeniedApp: (app: string) => {
      state = { ...state, deniedApps: [...state.deniedApps, app] }
      return { ...state }
    },
    removeDeniedApp: (app: string) => {
      state = {
        ...state,
        deniedApps: state.deniedApps.filter((x) => x !== app),
      }
      return { ...state }
    },
    setDeniedApps: (apps: string[]) => {
      state = { ...state, deniedApps: [...apps] }
      return { ...state }
    },
    readLog: () => [],
  }
}

describe("registerComputerKillSwitch", () => {
  it("registers the macOS STOP hotkey and kills the computer runtime on trigger", async () => {
    ipcHandlers.clear()
    const policy = fakePolicy()
    let registeredCallback: (() => void) | undefined
    const stopRuntime = vi.fn(async () => undefined)
    const notify = vi.fn()

    const handle = registerComputerKillSwitch({
      getLocalPolicy: () => policy,
      stopComputerRuntime: stopRuntime,
      trustedSender: () => true,
      isAppContents: () => true,
      logError: vi.fn(),
      platform: "darwin",
      registerShortcut: (accel, cb) => {
        expect(accel).toBe(LOCAL_COMPUTER_STOP_HOTKEY)
        registeredCallback = cb
        return true
      },
      unregisterShortcut: vi.fn(),
      createTray: () => null,
      notify,
    })

    expect(registeredCallback).toBeDefined()
    expect(handle.getStatus().localStopped).toBe(false)

    // Trigger STOP via hotkey.
    await handle.triggerLocalStop("hotkey")
    expect(stopRuntime).toHaveBeenCalledWith("hotkey")
    expect(handle.getStatus().localStopped).toBe(true)
    expect(handle.getStatus().localStoppedReason).toBe("hotkey")
    expect(notify).toHaveBeenCalledTimes(1)

    // IPC handler allows local resume and denied-apps editing for trusted sender.
    const ipc = ipcHandlers.get(COMPUTER_LOCAL_POLICY_CHANNEL)
    expect(ipc).toBeDefined()
    const added = (await ipc!({}, "add-denied-app", "Signal")) as {
      ok: boolean
      value: { deniedApps: string[] }
    }
    expect(added.ok).toBe(true)
    expect(added.value.deniedApps).toContain("Signal")

    const resumed = (await ipc!({}, "resume")) as {
      ok: boolean
      value: { localStopped: boolean }
    }
    expect(resumed.ok).toBe(true)
    expect(resumed.value.localStopped).toBe(false)

    handle.close()
  })

  it("rejects and shows an incomplete-stop notice when stopComputerRuntime fails", async () => {
    ipcHandlers.clear()
    const policy = fakePolicy()
    const runtimeErr = new Error("helper stop timed out")
    const stopRuntime = vi.fn(async () => {
      throw runtimeErr
    })
    const notify = vi.fn()
    const logError = vi.fn()

    const handle = registerComputerKillSwitch({
      getLocalPolicy: () => policy,
      stopComputerRuntime: stopRuntime,
      trustedSender: () => true,
      isAppContents: () => true,
      logError,
      platform: "darwin",
      registerShortcut: () => true,
      unregisterShortcut: vi.fn(),
      createTray: () => null,
      notify,
    })

    await expect(handle.triggerLocalStop("hotkey")).rejects.toThrow(
      "helper stop timed out"
    )
    expect(handle.getStatus().localStopped).toBe(true)
    expect(logError).toHaveBeenCalled()
    expect(notify).toHaveBeenCalledTimes(1)
    expect(notify.mock.calls[0]?.[0]).toBe("Local computer STOP incomplete")
    expect(notify.mock.calls[0]?.[1]).toContain("may still be running")

    handle.close()
  })
})
