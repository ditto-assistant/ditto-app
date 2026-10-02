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
import {
  agentChatActions,
  agentChatStreamsFor,
  agentChatVariants,
} from "../scenarios/agentChat"
import {
  addSimulatorAgentJob,
  makeSimulatorAgentJob,
  simulatorAgentJobById,
  simulatorAgentJobList,
  runSimulatorAgentJob,
} from "../simulatorAgentData"
import {
  addSimulatorPartsConversation,
  createSimulatorSession,
  deleteSimulatorSession,
  deleteSimulatorConversation,
  listSimulatorConversations,
} from "../mockChatState"

const dispatch = createRouter(agentJobRoutes)
describe("Router Code Resume simulator", () => {
  it("rejects pausing a Router task without changing its running lifecycle", () => {
    const id = `pause-router-${crypto.randomUUID()}`
    addSimulatorAgentJob(
      makeSimulatorAgentJob({
        id,
        prompt: "Router pause control",
        threadId: `${id}-thread`,
        status: "running",
      })
    )
    expect(
      dispatch(`/api/v2/users/qa/agent/jobs/${id}/pause`, "POST", {})!.status
    ).toBe(409)
    expect(simulatorAgentJobById(id)!.status).toBe("running")
  })
  it("still pauses and resumes an ordinary simulator task with a planned timer", () => {
    const id = `pause-legacy-${crypto.randomUUID()}`
    addSimulatorAgentJob(
      makeSimulatorAgentJob({
        id,
        prompt: "Legacy pause control",
        status: "running",
      })
    )
    runSimulatorAgentJob(id, {
      durationMs: 60_000,
      output: "Done",
      firstStep: { label: "Work", content: "Starting" },
      steps: [],
    })
    expect(
      dispatch(`/api/v2/users/qa/agent/jobs/${id}/pause`, "POST", {})!.status
    ).toBe(200)
    expect(
      dispatch(`/api/v2/users/qa/agent/jobs/${id}/resume`, "POST", {})!.status
    ).toBe(200)
  })
  it("starts a fresh continuation without inheriting its failed parent's resumability", () => {
    const id = `continuation-${crypto.randomUUID()}`
    const thread = createSimulatorSession({
      metadata: {
        codeTask: { jobId: id },
        inference: { systemKind: "ditto-code" },
      },
    }).id
    addSimulatorAgentJob(
      makeSimulatorAgentJob({
        id,
        prompt: "Failed parent control",
        threadId: thread,
        status: "failed",
        canResume: true,
      })
    )
    addSimulatorAgentJob(
      makeSimulatorAgentJob({
        id: `${id}-pending`,
        prompt: "Pending work",
        threadId: thread,
        status: "pending",
      })
    )
    addSimulatorAgentJob(
      makeSimulatorAgentJob({
        id: `${id}-running`,
        prompt: "Previous active work",
        threadId: thread,
        status: "running",
      })
    )
    const tasks: Array<() => void> = []
    let counter = 0
    const ctx = {
      args: { threadID: thread, prompt: "Continue after failure", tools: 0 },
      rng: { id: (prefix: string) => `${id}-${prefix}-${++counter}` },
      clock: {
        iso: () => "2030-01-01T00:00:00Z",
        after: (_ms: number, fn: () => void) => tasks.push(fn),
      },
      streams: { publish: vi.fn(() => ({ eventID: "continuation-event" })) },
    }
    const handler = agentChatStreamsFor(agentChatVariants[0])[0].onMessage!
    handler(
      ctx as unknown as Parameters<typeof handler>[0],
      {
        subscriptions: new Set(),
        send: vi.fn(),
        subscribe: vi.fn(),
      } as unknown as Parameters<typeof handler>[1],
      JSON.stringify({
        type: "command",
        commandID: id,
        name: "turn.submit",
        target: { threadID: thread },
        payload: { content: "Continue after failure" },
      })
    )
    const job = simulatorAgentJobList().jobs.find(
      (row) => row.threadId === thread && row.id !== id
    )!
    expect(job.status).toBe("running")
    expect(job.canResume).toBe(false)
    expect(simulatorAgentJobById(`${id}-pending`)!.status).toBe("cancelled")
    expect(simulatorAgentJobById(`${id}-running`)!.status).toBe("completed")
    expect(simulatorAgentJobById(id)!.status).toBe("failed")
    while (tasks.length) tasks.shift()!()
    deleteSimulatorSession(thread)
    deleteSimulatorConversation(thread)
  })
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
  it.each(["unavailable", "rejected"])(
    "keeps a failed Resume child recoverable after the engine is %s",
    async (mode) => {
      const id = `resume-failure-${crypto.randomUUID()}`
      const old = addSimulatorAgentJob(
        makeSimulatorAgentJob({
          id,
          threadId: `${id}-thread`,
          status: "failed",
          canResume: true,
          prompt: "Retry the saved work",
        })
      )
      const action = vi.fn().mockRejectedValue(new Error("fixture rejection"))
      if (mode === "rejected")
        engine.installed = { runId: "qa", sim: { getRun: () => ({ action }) } }
      dispatch(`/api/v2/users/qa/agent/jobs/${id}/resume`, "POST", {})
      await Promise.resolve()
      const child = simulatorAgentJobById(`${id}-resume`)!
      expect(child.status).toBe("failed")
      expect(child.canResume).toBe(true)
      expect(child.errorCode).toBe(
        mode === "unavailable" ? "SCENARIO_UNAVAILABLE" : "ROUTER_TURN_FAILED"
      )
      expect(child.errorMessage).toBeTruthy()
      action.mockResolvedValue({})
      engine.installed = { runId: "qa", sim: { getRun: () => ({ action }) } }
      expect(
        (
          dispatch(`/api/v2/users/qa/agent/jobs/${old.id}/resume`, "POST", {})!
            .body as typeof old
        ).id
      ).toBe(child.id)
      const retry = dispatch(
        `/api/v2/users/qa/agent/jobs/${child.id}/resume`,
        "POST",
        {}
      )!.body as typeof old
      expect(retry.parentJobId).toBe(child.id)
      expect(retry.status).toBe("pending")
      expect(action).toHaveBeenCalledTimes(mode === "unavailable" ? 1 : 2)
    }
  )
  it("preserves the queued follow-up prompt in its cancellation event and command acknowledgement", () => {
    const id = `queued-prompt-${crypto.randomUUID()}`
    const thread = createSimulatorSession({
      metadata: {
        codeTask: { jobId: id },
        inference: { systemKind: "ditto-code" },
      },
    }).id
    addSimulatorAgentJob(
      makeSimulatorAgentJob({
        id,
        threadId: thread,
        status: "running",
        prompt: "Active work",
      })
    )
    const pending: Array<() => void> = []
    const publish = vi.fn(
      (_topic: string, _event: Record<string, unknown>) => ({
        eventID: "qa-event",
      })
    )
    let counter = 0
    const ctx = {
      args: { threadID: thread, jobID: id, prompt: "Active work", tools: 0 },
      rng: { id: (prefix: string) => `${id}-${prefix}-${++counter}` },
      clock: {
        iso: () => "2030-01-01T00:00:00Z",
        after: (_ms: number, fn: () => void) => pending.push(fn),
      },
      streams: { publish },
    }
    ;(agentChatActions.routerTurn as (ctx: unknown) => unknown)(ctx)
    const route = agentChatStreamsFor(agentChatVariants[0])[0]
    const handler = route.onMessage!
    const send = vi.fn()
    const socket = { subscriptions: new Set(), send, subscribe: vi.fn() }
    const dispatchCommand = (name: string, payload: unknown) =>
      handler(
        ctx as unknown as Parameters<typeof handler>[0],
        socket as unknown as Parameters<typeof handler>[1],
        JSON.stringify({
          type: "command",
          commandID: name,
          name,
          target: { threadID: thread },
          payload,
        })
      )
    dispatchCommand("turn.submit", { content: "Keep this exact queued prompt" })
    const ack = send.mock.calls.at(-1)![0]
    dispatchCommand("turn.cancel", { turnID: ack.data.turnID })
    const canceled = publish.mock.calls
      .map((call) => call[1])
      .find((event) => event.status === "canceled") as { content: string }
    expect(canceled.content).toBe("Keep this exact queued prompt")
    expect(send.mock.calls.at(-1)![0].data.message.content).toBe(
      canceled.content
    )
    while (pending.length) pending.shift()!()
    deleteSimulatorSession(thread)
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
