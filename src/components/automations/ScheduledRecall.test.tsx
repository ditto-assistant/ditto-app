import { cleanup, fireEvent, render, screen } from "@solidjs/testing-library"
import { flush } from "solid-js"
import { afterEach, expect, it, vi } from "vitest"
import { ScheduledRecall } from "./ScheduledRecall"
import type { ProposedAction } from "@/api/automations"
const state = vi.hoisted(() => ({
  runs: vi.fn(),
  detail: vi.fn(),
  execute: vi.fn(),
  uid: "owner",
}))
vi.mock("@/hooks/useAuth", () => ({
  useAuth: () => ({ user: () => ({ uid: state.uid }) }),
}))
vi.mock("@/hooks/useSovereignMemory", () => ({
  useSovereignMemoryEnabled: () => () => true,
  sovereignPlatform: () => "web",
}))
vi.mock("@heyditto/sovereign-memory/opfsStore", () => ({
  createBrowserDeviceStore: () => ({
    loadDevice: async () => ({ deviceId: "test" }),
  }),
}))
vi.mock("@/lib/sovereign/facts", () => ({
  openFactSession: async () => ({ sync: vi.fn() }),
}))
vi.mock("@/api/sovereignMemory", () => ({ sovereignHttpTransport: {} }))
vi.mock("@/api/automations", () => ({
  listAutomationRuns: state.runs,
  getAutomationRun: state.detail,
}))
vi.mock("@/lib/sovereign/deviceRecall", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/sovereign/deviceRecall")>()),
  runRecall: state.execute,
}))
vi.mock("@/components/memories/SovereignFactsUnlock", () => ({
  SovereignFactsUnlock: (p: { unlock: (r: unknown) => Promise<void> }) => (
    <button onClick={() => void p.unlock({ kind: "passkey" })}>
      Confirm test unlock
    </button>
  ),
}))
const tick = async (ms: number) => {
  await vi.advanceTimersByTimeAsync(ms)
  flush()
}
const start = async () => {
  vi.useFakeTimers()
  const stamp = new Date(Date.now() + 1000).toISOString()
  const template: ProposedAction = {
    id: "prior",
    runId: "old",
    automationId: "workflow",
    userId: "owner",
    status: "applied",
    summary: "Waiting for a trusted device · search_memories",
    toolName: "search_memories",
    args: { queries: ["house"] },
    createdAt: stamp,
  }
  const run = {
    id: "new",
    automationId: "workflow",
    userId: "owner",
    trigger: "scheduled",
    status: "awaiting_approval",
    startedAt: stamp,
  }
  state.runs.mockResolvedValue({ ok: { runs: [run] } })
  state.detail.mockResolvedValue({
    ok: {
      run,
      actions: [{ ...template, id: "action", runId: "new", status: "pending" }],
    },
  })
  state.execute.mockResolvedValue(["private match"])
  render(() => <ScheduledRecall action={template} />)
  fireEvent.click(screen.getByText("Allow the next scheduled search"))
  flush()
  expect(screen.getByText("house")).toBeTruthy()
  fireEvent.click(screen.getByText("Confirm test unlock"))
  await tick(0)
}
afterEach(() => {
  cleanup()
  vi.useRealTimers()
  vi.clearAllMocks()
  state.uid = "owner"
})
it("waits for unlock, processes one search and clears local results", async () => {
  await start()
  expect(state.runs).not.toHaveBeenCalled()
  await tick(30000)
  expect(state.execute).toHaveBeenCalledOnce()
  expect(screen.queryByText("private match")).toBeNull()
  fireEvent.click(screen.getByText("View local results"))
  flush()
  expect(screen.getByText("private match")).toBeTruthy()
  await tick(61000)
  expect(screen.queryByText("private match")).toBeNull()
  expect(state.runs).toHaveBeenCalledOnce()
})
it.each(["leave", "switch", "stop"])(
  "cancels before polling on %s",
  async (kind) => {
    await start()
    if (kind === "leave") window.dispatchEvent(new Event("pagehide"))
    if (kind === "switch") state.uid = "other"
    if (kind === "stop") fireEvent.click(screen.getByText("Stop and clear"))
    await tick(31000)
    expect(state.runs).not.toHaveBeenCalled()
  }
)
