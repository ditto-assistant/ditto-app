import { beforeEach, describe, expect, it, vi } from "vitest"
const engine = vi.hoisted(() => ({ installed: null as unknown }))
vi.mock("../scenarioSim", () => ({
  getDittoScenarioSim: () => engine.installed,
}))
vi.mock("../mockFetchDittoAPI", () => ({
  simulatorArtifactsSnapshot: () => [],
  updateSimulatorArtifacts: vi.fn(),
}))
import { agentJobRoutes } from "./agentsJobs"
import { createRouter } from "./router"
import { agentChatActions } from "../scenarios/agentChat"
import {
  addSimulatorAgentJob,
  makeSimulatorAgentJob,
  simulatorAgentJobById,
} from "../simulatorAgentData"
import {
  addSimulatorPartsConversation,
  deleteSimulatorConversation,
  listSimulatorConversations,
} from "../mockChatState"

const dispatch = createRouter(agentJobRoutes)
describe("Router Code Resume simulator", () => {
  beforeEach(() => {
    engine.installed = null
  })
  it("claims one new run, clears old errors, streams on the same thread and completes that run", async () => {
    const id = `resume-${crypto.randomUUID()}`
    const thread = `${id}-thread`
    const old = addSimulatorAgentJob(
      makeSimulatorAgentJob({
        id,
        threadId: thread,
        status: "failed",
        canResume: true,
        prompt: "Continue the saved edits",
        firstEventAt: "2020-01-01T00:00:00Z",
        output: "old output",
        errorCode: "TIMEOUT",
        errorMessage: "old error",
        modelCalls: 7,
        runtimeSeconds: 99,
        taskUsage: {
          modelCalls: 7,
          inputTokens: 12,
          outputTokens: 3,
          billedDittoTokens: 15,
          runtimeSeconds: 99,
          usageUnknown: false,
        },
      })
    )
    let time = 0,
      counter = 0
    const tasks: Array<{ time: number; fn: () => void }> = []
    const publish = vi.fn()
    const action = vi.fn(
      async (_name: string, args: Record<string, unknown>) => {
        const ctx = {
          args,
          rng: { id: (prefix: string) => `${id}-${prefix}-${++counter}` },
          clock: {
            iso: () => new Date(1_800_000_000_000 + time).toISOString(),
            after: (ms: number, fn: () => void) =>
              tasks.push({ time: time + ms, fn }),
          },
          streams: { publish },
        }
        return (agentChatActions.routerTurn as (ctx: unknown) => unknown)(ctx)
      }
    )
    engine.installed = { runId: "qa", sim: { getRun: () => ({ action }) } }
    const first = dispatch(
      `/api/v2/users/qa/agent/jobs/${id}/resume`,
      "POST",
      {}
    )!.body as typeof old
    const second = dispatch(
      `/api/v2/users/qa/agent/jobs/${id}/resume`,
      "POST",
      {}
    )!.body as typeof old
    expect(first.id).toBe(`${id}-resume`)
    expect(second.id).toBe(first.id)
    expect(action).toHaveBeenCalledTimes(1)
    const next = simulatorAgentJobById(first.id)!
    expect(next.status).toBe("running")
    expect(next.firstEventAt).toBeNull()
    expect(next.errorCode).toBeNull()
    expect(next.errorMessage).toBeNull()
    expect(next.output).toBeNull()
    expect(next.modelCalls).toBe(0)
    expect(next.runtimeSeconds).toBe(0)
    expect(next.taskUsage).toEqual(old.taskUsage)
    while (tasks.length) {
      tasks.sort((a, b) => a.time - b.time)
      const task = tasks.shift()!
      time = task.time
      task.fn()
    }
    expect(simulatorAgentJobById(first.id)!.status).toBe("completed")
    expect(simulatorAgentJobById(first.id)!.firstEventAt).not.toBeNull()
    expect(
      Date.parse(simulatorAgentJobById(first.id)!.completedAt!)
    ).toBeGreaterThanOrEqual(
      Date.parse(simulatorAgentJobById(first.id)!.firstEventAt!)
    )
    const frames = publish.mock.calls.map((call) => call[1])
    expect(frames.map((frame) => frame.type)).toEqual(
      expect.arrayContaining(["stream.start", "pair.created", "stream.done"])
    )
    expect(frames.every((frame) => frame.threadID === thread)).toBe(true)
    expect(frames.map((frame) => frame.seq)).toEqual(
      frames.map((_, index) => index + 1)
    )
    const saved = frames.find((frame) => frame.type === "pair.created")!.data
      .pairID
    expect(
      listSimulatorConversations(
        thread,
        new URLSearchParams({ limit: "100" })
      ).items.some((pair) => pair.id === saved)
    ).toBe(true)
  })
  it("canceling a queued explicit job preserves the active run and never starts the canceled job", () => {
    const id = `queued-cancel-${crypto.randomUUID()}`
    const thread = `${id}-thread`
    const pending: Array<() => void> = []
    const publish = vi.fn()
    let counter = 0
    const action = (jobID: string) =>
      (agentChatActions.routerTurn as (ctx: unknown) => unknown)({
        args: { threadID: thread, jobID, prompt: jobID, tools: 0 },
        rng: { id: (prefix: string) => `${id}-${prefix}-${++counter}` },
        clock: {
          iso: () => "2030-01-01T00:00:00Z",
          after: (_ms: number, fn: () => void) => pending.push(fn),
        },
        streams: { publish },
      })
    addSimulatorAgentJob(
      makeSimulatorAgentJob({
        id: `${id}-active`,
        threadId: thread,
        prompt: "active run",
        status: "running",
      })
    )
    addSimulatorAgentJob(
      makeSimulatorAgentJob({
        id: `${id}-queued`,
        threadId: thread,
        prompt: "queued run",
        status: "pending",
      })
    )
    action(`${id}-active`)
    action(`${id}-queued`)
    dispatch(`/api/v2/users/qa/agent/jobs/${id}-queued/cancel`, "POST", {})
    while (pending.length) pending.shift()!()
    expect(simulatorAgentJobById(`${id}-queued`)!.status).toBe("cancelled")
    expect(simulatorAgentJobById(`${id}-active`)!.status).toBe("completed")
    expect(
      publish.mock.calls.filter((call) => call[1].type === "stream.start")
    ).toHaveLength(1)
    expect(
      listSimulatorConversations(thread, new URLSearchParams({ limit: "100" }))
        .items
    ).toHaveLength(1)
  })
  it("gives same-clock structured pairs distinct IDs so deleting one retains the other", () => {
    vi.useFakeTimers({ toFake: ["Date"] })
    try {
      const thread = `pair-${crypto.randomUUID()}`
      const a = addSimulatorPartsConversation(thread, [], [])
      const b = addSimulatorPartsConversation(thread, [], [])
      expect(a.id).not.toBe(b.id)
      expect(deleteSimulatorConversation(a.id)).toBe(true)
      expect(
        listSimulatorConversations(
          thread,
          new URLSearchParams({ limit: "100" })
        ).items.map((pair) => pair.id)
      ).toEqual([b.id])
    } finally {
      vi.useRealTimers()
    }
  })
})
