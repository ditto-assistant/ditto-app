// @vitest-environment node
import { EventEmitter } from "node:events"
import {
  mkdirSync,
  mkdtempSync,
  readdirSync,
  rmSync,
  writeFileSync,
} from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { afterEach, beforeEach, expect, it, vi } from "vitest"
import { GoogleMessagesWeb } from "./googleMessagesWeb"

const fake = vi.hoisted(() => ({
  clear: vi.fn().mockResolvedValue(undefined),
  probe: vi.fn(),
  windows: [] as any[],
  partitions: [] as string[],
  url: "https://messages.google.com/web/conversations",
}))
vi.mock("./identity/browserPasskeys", () => ({
  bindBrowserPasskeys: vi.fn(),
  GOOGLE_PASSKEY_ORIGINS: [],
}))
vi.mock("./googleMessagesWebPage", () => ({ probeMessagesPage: fake.probe }))
vi.mock("electron", () => ({
  session: {
    fromPartition: (key: string) => {
      fake.partitions.push(key)
      return {
        setPermissionRequestHandler: vi.fn(),
        setPermissionCheckHandler: vi.fn(),
        on: vi.fn(),
        clearData: fake.clear,
      }
    },
  },
  BrowserWindow: class extends EventEmitter {
    webContents = Object.assign(new EventEmitter(), {
      loadURL: vi.fn().mockResolvedValue(undefined),
      getURL: () => fake.url,
      setWindowOpenHandler: vi.fn(),
    })
    focus = vi.fn()
    show = vi.fn()
    hide = vi.fn()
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

let dir: string
let owner: string | null
function host() {
  return new GoogleMessagesWeb(
    () => owner,
    () => dir,
    vi.fn()
  )
}
beforeEach(() => {
  vi.clearAllMocks()
  owner = "first"
  dir = mkdtempSync(join(tmpdir(), "gm-test-"))
  fake.url = "https://messages.google.com/web/conversations"
  fake.windows.length = 0
  fake.partitions.length = 0
  fake.probe.mockResolvedValue({ connected: true })
})
afterEach(() => {
  rmSync(dir, { recursive: true, force: true })
})

it("restores a paired session hidden, only for the same owner", async () => {
  const first = host()
  expect(first.active()).toBe(false)
  expect((await first.startLogin()).loginPending).toBe(true)
  expect(fake.windows[0].show).toHaveBeenCalled()
  const paired = await first.status()
  expect(paired).toMatchObject({
    connected: true,
    pairingMethod: "web",
    readOnly: false,
  })
  expect(fake.windows[0].hide).toHaveBeenCalled()
  first.close()
  const restored = host()
  owner = "other"
  expect(restored.active()).toBe(false)
  owner = "first"
  fake.probe.mockResolvedValueOnce({ connected: false })
  expect(await restored.status()).toMatchObject({
    connected: false,
    restoring: true,
  })
  expect(await restored.status()).toEqual(paired)
  expect(fake.partitions[1]).toBe("persist:" + paired.user?.id)
  expect(fake.windows[1].show).not.toHaveBeenCalled()
  await restored.forget(owner)
  expect(restored.active()).toBe(false)
  expect(readdirSync(dir)).toHaveLength(0)
})

it("does not probe authentication pages and revokes a closed pairing", async () => {
  const connector = host()
  fake.url = "https://accounts.google.com/"
  await connector.startLogin()
  expect((await connector.status()).connected).toBe(false)
  expect(fake.probe).not.toHaveBeenCalled()
  const blocked = vi.fn()
  fake.windows[0].webContents.emit(
    "will-redirect",
    { preventDefault: blocked },
    "https://messages.google.com.example.org/web/"
  )
  expect(blocked).toHaveBeenCalled()
  fake.clear.mockRejectedValueOnce(new Error("temporary"))
  fake.windows[0].destroy()
  expect(connector.active()).toBe(false)
  await vi.waitFor(() => expect(readdirSync(dir)).toHaveLength(0))
  expect(fake.clear).toHaveBeenCalledTimes(2)
})

it("rotates the account after unpair and drops stale reads during a switch", async () => {
  const connector = host()
  await connector.startLogin()
  const previous = (await connector.status()).user!.id
  fake.probe.mockResolvedValueOnce({ connected: false })
  await connector.status()
  await connector.startLogin()
  const current = (await connector.status()).user!.id
  expect(current).not.toBe(previous)
  expect(() => connector.conversations(previous)).toThrow()
  fake.probe.mockResolvedValueOnce([{ id: "123" }])
  expect(await connector.messages("42", 900, "", current)).toEqual([
    { id: "123", accountId: current },
  ])
  expect(fake.probe).toHaveBeenLastCalledWith(expect.anything(), {
    op: "messages",
    id: "42",
    limit: 100,
  })
  fake.probe.mockImplementationOnce(async () => {
    owner = "other"
    connector.detach()
    return [{ id: "old" }]
  })
  await expect(connector.conversations(current)).rejects.toThrow()
})
it("recovers a partial pairing marker", async () => {
  const first = host()
  await first.startLogin()
  const marker = join(dir, readdirSync(dir)[0])
  await first.status()
  first.close()
  writeFileSync(marker, "gm-web-")
  const next = host()
  expect(next.active()).toBe(false)
  await next.startLogin()
  expect(next.activeAccountId()).toMatch(/^gm-web-[a-f0-9]{32}$/)
})
it("retries failed purges after restart for only the original owner", async () => {
  const first = host()
  await first.startLogin()
  await first.status()
  fake.clear
    .mockRejectedValueOnce(new Error("temporary"))
    .mockRejectedValueOnce(new Error("again"))
  await expect(first.forget("first")).rejects.toThrow("again")
  const next = host()
  expect(next.active()).toBe(false)
  await next.forget("second")
  expect(fake.clear).toHaveBeenCalledTimes(2)
  await next.forget("first")
  expect(fake.clear).toHaveBeenCalledTimes(3)
  expect(readdirSync(dir)).toHaveLength(0)
})
it("retains an established connection on transient errors only on Messages", async () => {
  const connector = host()
  await connector.startLogin()
  expect((await connector.status()).connected).toBe(true)
  fake.probe.mockRejectedValueOnce(new Error("temporary"))
  expect((await connector.status()).connected).toBe(true)
  fake.probe.mockImplementationOnce(async () => {
    fake.url = "https://accounts.google.com/"
    throw new Error("redirect")
  })
  expect((await connector.status()).connected).toBe(false)
})

it("keeps send consent scoped to the paired account and revokes on disconnect", async () => {
  const first = host()
  await first.startLogin()
  const paired = await first.status()
  const id = paired.user!.id
  expect(paired.sendInDitto).toBe(false)
  expect(() => first.setSending("other", true)).toThrow()
  first.setSending(id, true)
  first.close()
  const restored = host()
  expect((await restored.status()).sendInDitto).toBe(true)
  restored.setSending(id, false)
  expect((await restored.status()).sendInDitto).toBe(false)
  restored.setSending(id, true)
  await restored.forget(owner!)
  await restored.startLogin()
  expect((await restored.status()).sendInDitto).toBe(false)
})

it("revokes and purges the pairing even if permission removal fails", async () => {
  const connector = host()
  await connector.startLogin()
  await connector.status()
  mkdirSync(join(dir, readdirSync(dir)[0] + ".send"))
  await connector.forget("first")
  expect(host().active()).toBe(false)
  expect(fake.clear).toHaveBeenCalled()
})
