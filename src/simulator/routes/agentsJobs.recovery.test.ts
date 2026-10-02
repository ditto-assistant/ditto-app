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
