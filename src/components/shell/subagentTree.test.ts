import { describe, expect, it } from "vitest"
import type { AgentJob } from "@/api/agentJobs"
import {
  activeSubagentCount,
  canStopSubagent,
  subagentLabel,
  threadSubagentTree,
} from "./subagentTree"

let seq = 0
function job(overrides: Partial<AgentJob>): AgentJob {
  seq += 1
  return {
    id: `job-${seq}`,
    userId: "u",
    agentId: "main",
    kgId: "",
    workspaceId: "w",
    status: "completed",
    prompt: "do it",
    model: "m",
    billingMode: "ditto_tokens",
    timeoutSeconds: 60,
    tools: [],
    modelCalls: 0,
    inputTokens: 0,
    outputTokens: 0,
    totalTokens: 0,
    estimatedCostMillicents: 0,
    runtimeSeconds: 0,
    attempt: 1,
    maxAttempts: 1,
    createdAt: `2026-12-20T10:${String(seq).padStart(2, "0")}:00Z`,
    updatedAt: "2026-12-20T10:00:00Z",
    ...overrides,
  } as AgentJob
}

const ids = (nodes: ReturnType<typeof threadSubagentTree>): unknown =>
  nodes.map((node) =>
    node.children.length ? [node.job.id, ids(node.children)] : node.job.id
  )

describe("threadSubagentTree", () => {
  it("lists only the jobs this chat started, active ones first", () => {
    const done = job({ id: "done", agentId: "thread-a" })
    const running = job({ id: "run", agentId: "thread-a", status: "running" })
    const other = job({ id: "other", agentId: "thread-b", status: "running" })
    expect(
      ids(threadSubagentTree([done, running, other], { threadId: "thread-a" }))
    ).toEqual(["run", "done"])
  })

  it("nests a job under the job that started it", () => {
    const parent = job({ id: "p", agentId: "thread-a", status: "running" })
    const child = job({
      id: "c",
      agentId: "thread-a",
      parentJobId: "p",
      status: "running",
    })
    const grandchild = job({ id: "g", agentId: "x", parentJobId: "c" })
    const tree = threadSubagentTree([grandchild, child, parent], {
      threadId: "thread-a",
    })
    expect(ids(tree)).toEqual([["p", [["c", ["g"]]]]])
    expect(activeSubagentCount(tree)).toBe(2)
  })

  it("maps personal Main to the main agent id", () => {
    const main = job({ id: "m", agentId: "main" })
    const blank = job({ id: "blank", agentId: "" })
    expect(ids(threadSubagentTree([main, blank], { threadId: null }))).toEqual([
      "blank",
      "m",
    ])
    expect(ids(threadSubagentTree([main], { threadId: "thread-a" }))).toEqual(
      []
    )
  })

  it("matches Ditto Code tasks recorded under the chat's agent", () => {
    const task = job({ id: "t", agentId: "agent-1", threadId: "task-thread" })
    expect(
      ids(
        threadSubagentTree([task], { threadId: "thread-a", agentId: "agent-1" })
      )
    ).toEqual(["t"])
  })

  it("in a job's own thread, lists that job's children", () => {
    const self = job({
      id: "self",
      agentId: "thread-a",
      threadId: "job-thread",
    })
    const child = job({ id: "kid", agentId: "thread-a", parentJobId: "self" })
    const sibling = job({ id: "sib", agentId: "thread-a" })
    expect(
      ids(
        threadSubagentTree([self, child, sibling], { threadId: "job-thread" })
      )
    ).toEqual(["kid"])
  })

  it("never lists the open chat's own job, and survives a parent cycle", () => {
    const a = job({ id: "a", agentId: "t", parentJobId: "b" })
    const b = job({ id: "b", agentId: "t", parentJobId: "a" })
    expect(() => threadSubagentTree([a, b], { threadId: "t" })).not.toThrow()
    const own = job({ id: "own", agentId: "t", threadId: "t" })
    expect(ids(threadSubagentTree([own], { threadId: "t" }))).toEqual([])
  })

  it("caps finished subagents but keeps every active one", () => {
    const jobs = [
      ...Array.from({ length: 4 }, () => job({ agentId: "t" })),
      job({ id: "live", agentId: "t", status: "pending" }),
    ]
    const tree = threadSubagentTree(
      jobs,
      { threadId: "t" },
      { limitFinished: 2 }
    )
    expect(tree).toHaveLength(3)
    expect(tree[0]?.job.id).toBe("live")
  })
})

describe("subagent helpers", () => {
  it("stops only running and pending jobs", () => {
    expect(canStopSubagent({ status: "running" })).toBe(true)
    expect(canStopSubagent({ status: "pending" })).toBe(true)
    expect(canStopSubagent({ status: "awaiting_approval" })).toBe(false)
    expect(canStopSubagent({ status: "completed" })).toBe(false)
  })

  it("labels a job by its title, else its prompt's first line", () => {
    expect(subagentLabel({ title: " Fix CI ", prompt: "x" })).toBe("Fix CI")
    expect(subagentLabel({ title: "", prompt: "Research\nmore" })).toBe(
      "Research"
    )
  })
})
