import { mkdtempSync, rmSync, writeFileSync } from "node:fs"
import { createRequire } from "node:module"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { afterAll, beforeEach, describe, expect, it, vi } from "vitest"

const electron = vi.hoisted(() => {
  const handlers = new Map<string, (...args: unknown[]) => unknown>()
  const invoked: unknown[][] = []
  const rendererListeners = new Map<
    string,
    Set<(...args: unknown[]) => unknown>
  >()
  const appListeners = new Map<string, ((...args: unknown[]) => unknown)[]>()
  return {
    handlers,
    invoked,
    rendererListeners,
    appListeners,
    userData: "/nonexistent",
    quit: vi.fn(),
    ipcMain: {
      handle: (channel: string, fn: (...args: unknown[]) => unknown) =>
        handlers.set(channel, fn),
    },
    ipcRenderer: {
      invoke: async (...args: unknown[]) => {
        invoked.push(args)
        return { ok: true, value: true }
      },
      on: (channel: string, fn: (...args: unknown[]) => unknown) => {
        const set = rendererListeners.get(channel) ?? new Set()
        set.add(fn)
        rendererListeners.set(channel, set)
      },
      removeListener: (channel: string, fn: (...args: unknown[]) => unknown) =>
        rendererListeners.get(channel)?.delete(fn),
    },
  }
})

vi.mock("electron", () => ({
  app: {
    isPackaged: false,
    on: (event: string, fn: (...args: unknown[]) => unknown) =>
      electron.appListeners.set(event, [
        ...(electron.appListeners.get(event) ?? []),
        fn,
      ]),
    quit: electron.quit,
    whenReady: () => Promise.resolve(),
    getPath: () => electron.userData,
    getAppPath: () => "/nonexistent",
    getVersion: () => "3.98.2",
  },
  BrowserWindow: { getAllWindows: () => [] },
  ipcMain: electron.ipcMain,
  ipcRenderer: electron.ipcRenderer,
}))

const runtime = createRequire(import.meta.url)("./runtime/edge-node.cjs") as {
  OPERATIONS: readonly string[]
  SETTINGS_FILE: string
  DEFAULT_API_BASE: string
  createEdgeNodeHost(options: { userDataDir: string }): {
    status(): unknown
    close(): Promise<void>
  }
}

const STATUS = {
  enabled: true,
  state: "waiting_for_lane",
  nodeId: `edn_${"0".repeat(32)}`,
  heldObjects: 0,
  heldBytes: 0,
  quotaBytes: 2 * 1024 ** 3,
  lastPollAt: null,
  nextAttemptAt: 1_763_000_005_000,
}

const settle = () => new Promise((resolve) => setTimeout(resolve, 0))
const scratch = mkdtempSync(join(tmpdir(), "ditto-edge-node-test-"))
afterAll(() => rmSync(scratch, { recursive: true, force: true }))

describe("Ditto Edge preload", () => {
  beforeEach(() => {
    electron.invoked.length = 0
    electron.rendererListeners.clear()
  })

  it("exposes status, setEnabled and onStatus on one channel, and nothing else", async () => {
    const { edgeNodePreload } = await import("./preloadEdgeNode")
    expect(Object.isFrozen(edgeNodePreload)).toBe(true)
    expect(Object.keys(edgeNodePreload).sort()).toEqual([
      "onStatus",
      "setEnabled",
      "status",
    ])
    await edgeNodePreload.status()
    await edgeNodePreload.setEnabled(true)
    await edgeNodePreload.setEnabled("yes" as unknown as boolean)
    expect(electron.invoked).toEqual([
      ["desktop:edge-node", "status"],
      ["desktop:edge-node", "set-enabled", true],
      ["desktop:edge-node", "set-enabled", false],
    ])
    expect(
      [...new Set(electron.invoked.map(([, operation]) => operation))].sort()
    ).toEqual([...runtime.OPERATIONS].sort())
  })

  it("passes on only well-formed status events, until unsubscribed", async () => {
    const { edgeNodePreload } = await import("./preloadEdgeNode")
    const received: unknown[] = []
    const unsubscribe = edgeNodePreload.onStatus((status) =>
      received.push(status)
    )
    const [listener] = electron.rendererListeners.get(
      "desktop:edge-node-event"
    )!
    for (const value of [
      STATUS,
      { ...STATUS, state: "enforce" },
      { ...STATUS, heldBytes: -1 },
      { ...STATUS, enabled: "yes" },
      null,
      "running",
    ])
      listener({}, value)
    expect(received).toEqual([STATUS])
    unsubscribe()
    expect(
      electron.rendererListeners.get("desktop:edge-node-event")?.size
    ).toBe(0)
  })
})

describe("Ditto Edge main registration", () => {
  beforeEach(() => {
    electron.handlers.clear()
    electron.appListeners.clear()
    electron.quit.mockClear()
  })

  it("refuses untrusted senders and loads nothing for people who never opted in", async () => {
    electron.userData = join(scratch, "never")
    const { registerEdgeNode, EDGE_NODE_CHANNEL } = await import("./edgeNode")
    const nativeRequire = vi.fn()
    let trusted = false
    registerEdgeNode({
      desktopMainDir: "/nonexistent",
      nativeRequire,
      trustedSender: () => trusted,
      isAppContents: () => true,
      logError: () => {},
    })
    await settle()
    expect(nativeRequire).not.toHaveBeenCalled()
    const handler = electron.handlers.get(EDGE_NODE_CHANNEL)!
    for (const operation of [...runtime.OPERATIONS, "leave"])
      expect(await handler({}, operation, true)).toEqual({
        ok: false,
        code: "unauthorized",
      })
    expect(nativeRequire).not.toHaveBeenCalled()

    // Settings can read the status of a node nobody turned on without
    // loading the runtime.
    trusted = true
    const { EDGE_NODE_OFF_STATUS } = await import("./edgeNode")
    expect(await handler({}, "status")).toEqual({
      ok: true,
      value: EDGE_NODE_OFF_STATUS,
    })
    expect(nativeRequire).not.toHaveBeenCalled()

    const host = {
      handle: vi.fn(async () => ({ ok: true, value: STATUS })),
      start: vi.fn(),
      close: vi.fn(async () => {}),
    }
    const createEdgeNodeHost = vi.fn(() => host)
    nativeRequire.mockReturnValue({ createEdgeNodeHost })
    expect(await handler({}, "set-enabled", true)).toEqual({
      ok: true,
      value: STATUS,
    })
    expect(host.handle).toHaveBeenCalledWith("set-enabled", true)
    expect(createEdgeNodeHost).toHaveBeenCalledWith(
      expect.objectContaining({
        userDataDir: join(scratch, "never"),
        apiBase: "https://platform-api.heyditto.ai",
        version: "3.98.2",
      })
    )
    host.handle.mockRejectedValueOnce(new Error("disk full"))
    expect(await handler({}, "status")).toEqual({
      ok: false,
      code: "edge-node-failed",
    })
  })

  it("resumes an opted-in node on launch and drains it before quitting", async () => {
    electron.userData = join(scratch, "opted-in")
    rmSync(electron.userData, { recursive: true, force: true })
    const { mkdirSync } = await import("node:fs")
    mkdirSync(electron.userData, { recursive: true })
    writeFileSync(
      join(electron.userData, runtime.SETTINGS_FILE),
      JSON.stringify({ enabled: true })
    )
    const { registerEdgeNode, EDGE_NODE_CHANNEL } = await import("./edgeNode")
    let finishClose: () => void = () => {}
    const host = {
      handle: vi.fn(async () => ({ ok: true, value: STATUS })),
      start: vi.fn(async () => STATUS),
      close: vi.fn(
        () => new Promise<void>((resolve) => (finishClose = resolve))
      ),
    }
    registerEdgeNode({
      desktopMainDir: "/nonexistent",
      nativeRequire: () => ({ createEdgeNodeHost: () => host }),
      trustedSender: () => true,
      isAppContents: () => true,
      logError: () => {},
    })
    await settle()
    expect(host.start).toHaveBeenCalledTimes(1)

    expect(electron.appListeners.has("before-quit")).toBe(false)
    const [willQuit] = electron.appListeners.get("will-quit")!
    const event = { preventDefault: vi.fn() }
    willQuit(event)
    expect(event.preventDefault).toHaveBeenCalled()
    expect(host.close).toHaveBeenCalledTimes(1)
    expect(
      await electron.handlers.get(EDGE_NODE_CHANNEL)!({}, "status")
    ).toEqual({ ok: false, code: "unauthorized" })
    // Another module finishes its own drain first and asks to quit again:
    // that quit must wait for this drain too.
    const early = { preventDefault: vi.fn() }
    willQuit(early)
    expect(early.preventDefault).toHaveBeenCalled()
    expect(host.close).toHaveBeenCalledTimes(1)
    finishClose()
    await settle()
    await settle()
    expect(electron.quit).toHaveBeenCalledTimes(1)
    const second = { preventDefault: vi.fn() }
    willQuit(second)
    expect(second.preventDefault).not.toHaveBeenCalled()
  })

  it("keeps the settings file, default origin and off status in step with the runtime", async () => {
    const {
      EDGE_NODE_SETTINGS_FILE,
      DEFAULT_EDGE_API_BASE,
      EDGE_NODE_OFF_STATUS,
    } = await import("./edgeNode")
    expect(EDGE_NODE_SETTINGS_FILE).toBe(runtime.SETTINGS_FILE)
    expect(DEFAULT_EDGE_API_BASE).toBe(runtime.DEFAULT_API_BASE)
    const host = runtime.createEdgeNodeHost({
      userDataDir: join(scratch, "fresh"),
    })
    expect(host.status()).toEqual(EDGE_NODE_OFF_STATUS)
    await host.close()
  })

  it("accepts an API override only for Ditto hosts, or loopback in development", async () => {
    const { resolveEdgeApiBase, DEFAULT_EDGE_API_BASE } =
      await import("./edgeNode")
    expect(resolveEdgeApiBase(undefined, true)).toBe(DEFAULT_EDGE_API_BASE)
    expect(
      resolveEdgeApiBase("https://staging-platform-api.heyditto.ai/x", false)
    ).toBe("https://staging-platform-api.heyditto.ai")
    expect(resolveEdgeApiBase("http://127.0.0.1:8000", true)).toBe(
      "http://127.0.0.1:8000"
    )
    expect(resolveEdgeApiBase("http://[::1]:8000", true)).toBe(
      "http://[::1]:8000"
    )
    for (const [override, loopback] of [
      ["http://127.0.0.1:8000", false],
      ["http://[::1]:8000", false],
      ["https://platform.example.com", true],
      ["https://heyditto.ai.example.com", true],
      ["https://user:pass@platform-api.heyditto.ai", true],
      ["not a url", true],
    ] as const)
      expect(resolveEdgeApiBase(override, loopback)).toBe(DEFAULT_EDGE_API_BASE)
  })
})
