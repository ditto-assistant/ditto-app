import { EventEmitter } from "node:events"
import { expect, it, vi } from "vitest"
import type { BrowserWindow } from "electron"
import { openPasskeyWindow } from "./passkeyWindow"

const capture = vi.hoisted(() => ({
  window: vi.fn(),
  clear: vi.fn(async () => {}),
  load: vi.fn(),
  focus: vi.fn(),
}))
vi.mock("./browserPasskeys", () => ({
  installInteractivePicker: () => vi.fn(),
}))
vi.mock("electron", () => ({
  BrowserWindow: class extends EventEmitter {
    webContents = Object.assign(new EventEmitter(), {
      session: Object.assign(new EventEmitter(), {
        setPermissionRequestHandler: vi.fn(),
        setPermissionCheckHandler: vi.fn(),
        clearStorageData: capture.clear,
      }),
      setWindowOpenHandler: vi.fn(),
      getURL: () => "https://app.heyditto.ai/settings/security-keys",
    })
    constructor(options: unknown) {
      super()
      capture.window(options, this)
    }
    isDestroyed = () => false
    destroy = vi.fn()
    show = vi.fn()
    focus = capture.focus
    loadURL = capture.load
  },
}))
it("isolates the passkey window, blocks other origins and discards storage on close", async () => {
  const parent = Object.assign(new EventEmitter(), {
    isDestroyed: () => false,
  }) as BrowserWindow
  expect(await openPasskeyWindow(parent, "dev")).toBe(false)
  expect(await openPasskeyWindow(parent, "production")).toBe(true)
  expect(await openPasskeyWindow(parent, "production")).toBe(true)
  expect(capture.focus).toHaveBeenCalledOnce()
  expect(capture.window).toHaveBeenCalledOnce()
  const [options, win] = capture.window.mock.calls[0]
  expect(options.webPreferences).toMatchObject({
    partition: expect.stringMatching(/^passkeys-/),
    sandbox: true,
    nodeIntegration: false,
    webSecurity: true,
    contextIsolation: true,
  })
  expect(options.webPreferences.preload).toBeUndefined()
  expect(capture.load).toHaveBeenCalledWith(
    "https://app.heyditto.ai/settings/security-keys"
  )
  const event = { preventDefault: vi.fn() }
  win.webContents.emit(
    "will-navigate",
    event,
    "https://app.heyditto.ai.example.org/"
  )
  win.webContents.emit("will-redirect", event, "https://outside.example/")
  expect(event.preventDefault).toHaveBeenCalledTimes(2)
  parent.emit("closed")
  expect(capture.clear).toHaveBeenCalledOnce()
})

it("shares a pending failure and refreshes the timeout on activity", async () => {
  const parent = Object.assign(new EventEmitter(), {
    isDestroyed: () => false,
  }) as BrowserWindow
  let fail!: () => void
  capture.load.mockImplementationOnce(
    () =>
      new Promise((_, reject) => {
        fail = () => reject(new Error("offline"))
      })
  )
  const first = openPasskeyWindow(parent, "production")
  const second = openPasskeyWindow(parent, "production")
  fail()
  expect(await Promise.all([first, second])).toEqual([false, false])
  vi.useFakeTimers()
  try {
    expect(await openPasskeyWindow(parent, "production")).toBe(true)
    const win = capture.window.mock.calls.at(-1)![1]
    vi.advanceTimersByTime(240000)
    win.webContents.emit("before-input-event")
    vi.advanceTimersByTime(240000)
    expect(win.destroy).not.toHaveBeenCalled()
    vi.advanceTimersByTime(60000)
    expect(win.destroy).toHaveBeenCalledOnce()
  } finally {
    vi.useRealTimers()
  }
})

it("cleans failed loads and bounds session creation", async () => {
  const parent = Object.assign(new EventEmitter(), {
    isDestroyed: () => false,
  }) as BrowserWindow
  capture.window.mockClear()
  capture.clear.mockClear()
  capture.load.mockRejectedValue(new Error("offline"))
  for (let i = 0; i < 10; i++)
    expect(await openPasskeyWindow(parent, "production")).toBe(false)
  expect(parent.listenerCount("closed")).toBe(0)
  expect(capture.window.mock.calls.length).toBeGreaterThan(0)
  expect(capture.window.mock.calls.length).toBeLessThanOrEqual(8)
  expect(capture.clear.mock.calls.length).toBe(capture.window.mock.calls.length)
})
