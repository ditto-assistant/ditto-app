import { expect, it, vi } from "vitest"
import { desktopJob, desktopOwner } from "./desktopOwner"
import { startDesktop } from "./desktopRuns"

const mocks = vi.hoisted(() => ({
  runs: vi.fn(),
  detail: vi.fn(),
  receipt: vi.fn(),
  sync: vi.fn(),
  keep: vi.fn(async () => true),
}))
vi.mock("@/api/automations", () => ({
  listAutomationRuns: mocks.runs,
  getAutomationRun: mocks.detail,
}))
vi.mock("@/api/sovereignMemory", () => ({
  recordDeviceRecall: mocks.receipt,
  sovereignHttpTransport: {},
}))
vi.mock("./crypto", () => ({ sign: async () => new Uint8Array([1]) }))
vi.mock("./facts", () => ({
  openFactSession: async () => ({ sync: mocks.sync }),
}))
vi.mock("./opfsStore", () => ({
  createBrowserDeviceStore: () => ({
    loadDevice: async () => ({
      deviceId: "device",
      signing: { privateKey: {} },
    }),
  }),
}))
it("continues after the authorizing view leaves, sends only a receipt and stops on shell disposal", async () => {
  vi.useFakeTimers()
  const leave = desktopOwner(() => "owner")
  const accountId = "111111111111111111",
    channelId = "222222222222222222"
  const old = window.dittoDesktop
  const messages = vi.fn(async () => [
    { accountId, channelId, content: "synthetic private text" },
  ])
  Object.defineProperty(window, "dittoDesktop", {
    configurable: true,
    value: {
      channels: {
        channelAccounts: async () => [{ accountId, connected: true }],
        channelMessages: messages,
      },
      setBackgroundReads: mocks.keep,
    },
  })
  try {
    const date = new Date(Date.now() + 1000).toISOString()
    const action = {
      id: "old",
      userId: "owner",
      runId: "previous",
      automationId: "workflow",
      createdAt: date,
      status: "applied" as const,
      summary: "Waiting for a trusted device · discord_read_messages",
      toolName: "discord_read_messages",
      args: {
        account_id: accountId,
        channel_id: channelId,
        source: "live",
        limit: 4,
      },
    }
    const run = {
      id: "next",
      startedAt: date,
      userId: "owner",
      automationId: "workflow",
      trigger: "scheduled",
      status: "awaiting_approval",
    }
    mocks.runs
      .mockResolvedValueOnce({ ok: { runs: [] } })
      .mockResolvedValue({ ok: { runs: [run] } })
    mocks.detail.mockResolvedValue({
      ok: {
        run,
        actions: [{ ...action, id: "new", runId: run.id, status: "pending" }],
      },
    })
    let visible = true
    await startDesktop(action, { kind: "passkey" }, () => visible)
    visible = false
    document.dispatchEvent(new Event("visibilitychange"))
    await vi.advanceTimersByTimeAsync(31000)
    expect(messages).toHaveBeenCalledOnce()
    expect(mocks.keep).toHaveBeenCalledWith(true)
    expect(mocks.receipt).toHaveBeenCalledWith(
      "device",
      "new",
      expect.any(Number),
      "AQ==",
      "owner"
    )
    expect(desktopJob("workflow")?.result).toEqual(["synthetic private text"])
    await vi.advanceTimersByTimeAsync(60000)
    expect(desktopJob("workflow")?.result).toBeUndefined()
    leave()
    expect(mocks.keep).toHaveBeenLastCalledWith(false)
    const count = mocks.runs.mock.calls.length
    await vi.advanceTimersByTimeAsync(60000)
    expect(mocks.runs).toHaveBeenCalledTimes(count)
    expect(messages).toHaveBeenCalledOnce()
  } finally {
    leave()
    Object.defineProperty(window, "dittoDesktop", {
      configurable: true,
      value: old,
    })
    vi.useRealTimers()
  }
})
