import { expect, it, vi } from "vitest"
import { AutomationRunSchema, ProposedActionSchema } from "@/api/automations"
import { waitForRecall } from "./scheduledRecall"
const start = Date.parse("2026-12-20T10:00:00Z")
const at = new Date(start + 1000).toISOString()
const template = ProposedActionSchema.parse({
  id: "previous",
  userId: "owner",
  automationId: "job",
  runId: "previousRun",
  toolName: "search_memories",
  summary: "Waiting for a trusted device · search_memories",
  status: "applied",
  args: { queries: ["house"] },
  createdAt: at,
})
const run = AutomationRunSchema.parse({
  id: "run",
  automationId: "job",
  userId: "owner",
  status: "awaiting_approval",
  trigger: "scheduled",
  startedAt: at,
  createdAt: at,
  pendingActionsCount: 1,
})
const action = {
  ...template,
  status: "pending" as const,
  id: "next",
  runId: run.id,
}
const fixture = () => {
  let now = start
  const execute = vi.fn(async () => ["local"])
  const detail = vi.fn(async () => ({
    ok: { run, actions: [action], events: [] },
  }))
  const runs = vi.fn(async () => ({ ok: { runs: [run] } }))
  const gate = { current: () => true, now: () => now, runs, detail, execute }
  return {
    gate,
    advance: () => {
      now += 900001
    },
    execute,
    detail,
    runs,
  }
}
it("runs exactly one matching scheduled action and never overlaps polls", async () => {
  const { gate, execute, runs } = fixture()
  const poll = waitForRecall(template, gate)
  const first = poll()
  await expect(poll()).resolves.toBeUndefined()
  await expect(first).resolves.toEqual(["local"])
  await expect(poll()).resolves.toBeUndefined()
  expect(execute).toHaveBeenCalledOnce()
  expect(runs).toHaveBeenCalledOnce()
})
it.each([
  { userId: "other" },
  { automationId: "other" },
  { runId: "other" },
  { args: { queries: ["different"] } },
  { toolName: "discord" },
  { status: "rejected" as const },
  { createdAt: new Date(start - 1).toISOString() },
])("holds changed actions %j", async (patch) => {
  const { gate, execute, detail } = fixture()
  detail.mockResolvedValue({
    ok: {
      run,
      actions: [{ ...action, ...patch } as typeof action],
      events: [],
    },
  })
  await expect(waitForRecall(template, gate)()).resolves.toBeUndefined()
  expect(execute).not.toHaveBeenCalled()
})
it("expires during an in-flight read", async () => {
  const { gate, advance, execute, detail } = fixture()
  detail.mockImplementation(async () => {
    advance()
    return { ok: { run, actions: [action], events: [] } }
  })
  await waitForRecall(template, gate)()
  expect(execute).not.toHaveBeenCalled()
})
it("cancels on account change before processing the response", async () => {
  const { gate, runs, execute, detail } = fixture()
  runs.mockImplementation(async () => {
    gate.current = () => false
    return { ok: { runs: [run] } }
  })
  await waitForRecall(template, gate)()
  expect(detail).not.toHaveBeenCalled()
  expect(execute).not.toHaveBeenCalled()
})

it("does not retry after an ambiguous completion", async () => {
  const { gate, execute } = fixture()
  execute.mockRejectedValueOnce(new Error("receipt interrupted"))
  const poll = waitForRecall(template, gate)
  await expect(poll()).rejects.toThrow("receipt interrupted")
  await expect(poll()).resolves.toBeUndefined()
  expect(execute).toHaveBeenCalledOnce()
})
it("drops results if permission expires while completing", async () => {
  const { gate, advance, execute } = fixture()
  execute.mockImplementation(async () => {
    advance()
    return ["local"]
  })
  await expect(waitForRecall(template, gate)()).resolves.toBeUndefined()
  expect(execute).toHaveBeenCalledOnce()
})
it("survives transient listing errors but fails closed on permission loss", async () => {
  const { gate, execute } = fixture()
  const runs = gate.runs
  const poll = waitForRecall(template, {
    ...gate,
    runs: vi
      .fn()
      .mockResolvedValueOnce({ err: new Error("HTTP 503") })
      .mockImplementation(runs),
  })
  await expect(poll()).resolves.toBeUndefined()
  await expect(poll()).resolves.toEqual(["local"])
  expect(execute).toHaveBeenCalledOnce()
  const denied = waitForRecall(template, {
    ...gate,
    detail: async () => ({ err: new Error("HTTP 403") }),
  })
  await expect(denied()).rejects.toThrow("403")
})
