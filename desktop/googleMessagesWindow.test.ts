// @vitest-environment node
import { EventEmitter } from "node:events"
import { expect, it, vi } from "vitest"
import { GoogleMessagesWindow, messagesOrigin } from "./googleMessagesWindow"

const fake = vi.hoisted(() => ({
  load: vi.fn().mockResolvedValue(undefined),
  clear: vi.fn().mockResolvedValue(undefined),
  partitions: [] as string[],
  windows: [] as any[],
}))

vi.mock("electron", () => ({
  session: {
    fromPartition: (key: string) => {
      fake.partitions.push(key)
      return {
        setPermissionRequestHandler: vi.fn(),
        setPermissionCheckHandler: vi.fn(),
        on: vi.fn(),
        removeListener: vi.fn(),
        clearData: fake.clear,
      }
    },
  },
  BrowserWindow: class extends EventEmitter {
    webContents = Object.assign(new EventEmitter(), {
      loadURL: fake.load,
      setWindowOpenHandler: vi.fn(),
    })
    focus = vi.fn()
    show = vi.fn()
    isMinimized = () => false
    isDestroyed = () => this.destroyed
    destroyed = false
    destroy() {
      this.destroyed = true
      this.emit("closed")
    }
    constructor(readonly options: unknown) {
      super()
      fake.windows.push(this)
    }
  },
}))

it("allows existing Google consent and localized account redirects", () => {
  for (const host of [
    "consent.google.com",
    "accounts.youtube.com",
    "accounts.google.ca",
  ]) {
    expect(messagesOrigin(`https://${host}/next?private=1`)).toBe(
      `https://${host}`
    )
  }
})

it("restricts private navigation to exact HTTPS origins", () => {
  expect(messagesOrigin("https://accounts.google.com/signin?private=1")).toBe(
    "https://accounts.google.com"
  )
  for (const raw of [
    "http://messages.google.com",
    "https://messages.google.com.evil.example",
    "https://accounts.google.com:8443",
    "https://user@accounts.google.com",
    "file:///etc/hosts",
    "blob:https://accounts.google.com/uuid",
    "bad",
  ])
    expect(messagesOrigin(raw)).toBeNull()
})

it("opens only Messages, retains the in-memory session for one user and clears it on switch", async () => {
  const manager = new GoogleMessagesWindow()
  const register = vi.fn()
  expect(await manager.open("a", register)).toBe(true)
  const first = fake.windows.at(-1)
  expect(first.options.webPreferences).toMatchObject({
    sandbox: true,
    contextIsolation: true,
    nodeIntegration: false,
    devTools: false,
    webSecurity: true,
  })
  expect(register).toHaveBeenCalledWith(first.webContents)
  expect(fake.load).toHaveBeenCalledWith("https://messages.google.com/web/")
  const event = { preventDefault: vi.fn() }
  first.webContents.emit("will-redirect", event, "https://example.org/")
  expect(event.preventDefault).toHaveBeenCalled()
  expect(await manager.open("a", register)).toBe(true)
  expect(first.focus).toHaveBeenCalled()
  expect(await manager.open("b", register)).toBe(false)
  first.destroy()
  await manager.open("a", register)
  expect(fake.partitions).toHaveLength(1)
  const second = fake.windows.at(-1)
  await manager.clear()
  expect(second.destroyed).toBe(true)
  expect(fake.clear).toHaveBeenCalled()
  await manager.open("b", register)
  expect(new Set(fake.partitions).size).toBe(2)
  expect(fake.partitions.every((key) => key.startsWith("gm-private-"))).toBe(
    true
  )
  await manager.clear()
})

it("never reports a pending session as opened after sign-out", async () => {
  const manager = new GoogleMessagesWindow()
  const pending = manager.open("a", vi.fn())
  await manager.clear()
  expect(await pending).toBe(false)
})
