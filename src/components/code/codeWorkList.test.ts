import { describe, expect, it } from "vitest"
import type { AgentJob } from "@/api/agentJobs"
import type { PersonalPullRequest } from "@/api/github"
import type { RemoteSessionRow } from "@/hooks/useRemoteSessionsDirectory"
import {
  buildWorkItems,
  EMPTY_WORK_FILTER,
  filterWork,
  moveWorkItem,
  sortWork,
  splitPinned,
} from "./codeWorkList"

const job = (fields: Partial<AgentJob>): AgentJob =>
  ({
    id: "job",
    status: "completed",
    prompt: "",
    title: "Task",
    repoUrl: "https://github.com/acme/app",
    createdAt: "2026-12-01T00:00:00Z",
    updatedAt: "2026-12-01T00:00:00Z",
    ...fields,
  }) as AgentJob
const pr = (fields: Partial<PersonalPullRequest>): PersonalPullRequest =>
  ({
    id: 1,
    repository: "acme/app",
    number: 7,
    title: "Fix it",
    state: "open",
    updatedAt: "2026-12-02T00:00:00Z",
    ...fields,
  }) as PersonalPullRequest
const session = (fields: Partial<RemoteSessionRow>): RemoteSessionRow =>
  ({
    threadId: "remote",
    title: "Live session",
    harness: "claude-code",
    host: "Laptop",
    online: true,
    ...fields,
  }) as RemoteSessionRow
const ids = (rows: readonly { id: string }[]) => rows.map((row) => row.id)

describe("buildWorkItems", () => {
  it("puts every kind in the group for what it needs", () => {
    const items = buildWorkItems({
      jobs: [
        job({ id: "ok", status: "awaiting_approval" }),
        job({ id: "stuck", status: "failed", canResume: true }),
        job({ id: "dead", status: "failed", canResume: false }),
        job({ id: "run", status: "running" }),
        job({ id: "done" }),
      ],
      reviewRequested: [pr({ number: 1 })],
      authored: [pr({ number: 2 }), pr({ number: 3, draft: true })],
      conversations: [pr({ number: 4, state: "merged" })],
      sessions: [session({}), session({ threadId: "off", online: false })],
      routers: [{ id: "r", name: "Ops", threadId: "t" }],
    })
    const group = (state: string) =>
      ids(items.filter((item) => item.state === state)).sort()
    expect(group("needs")).toEqual([
      "pr:acme/app#1",
      "router:r",
      "task:ok",
      "task:stuck",
    ])
    expect(group("working")).toEqual([
      "pr:acme/app#2",
      "pr:acme/app#3",
      "session:remote",
      "task:run",
    ])
    expect(group("finished")).toEqual([
      "pr:acme/app#4",
      "session:off",
      "task:dead",
      "task:done",
    ])
  })

  it("shows a pull request once, keeping its conversation and review request", () => {
    const items = buildWorkItems({
      reviewRequested: [pr({ id: 9 })],
      conversations: [pr({ id: "thread", repository: "Acme/App" })],
    })
    expect(items).toHaveLength(1)
    expect(items[0]).toMatchObject({
      state: "needs",
      source: { pr: { id: "thread" } },
    })
  })

  it("dates a pull request by its newest copy", () => {
    const [item] = buildWorkItems({
      conversations: [pr({ updatedAt: "" })],
      authored: [pr({ updatedAt: "2026-12-05T00:00:00Z" })],
    })
    expect(item.at).toBe(Date.parse("2026-12-05T00:00:00Z"))
  })

  it("does not reopen a merged pull request that still lists a review request", () => {
    const [item] = buildWorkItems({
      reviewRequested: [pr({})],
      conversations: [pr({ state: "merged" })],
    })
    expect(item.state).toBe("finished")
  })

  it("keeps a task's row id across follow-up runs", () => {
    const items = buildWorkItems({
      jobs: [
        job({ id: "b", threadId: "t", createdAt: "2026-12-03T00:00:00Z" }),
        job({ id: "a", threadId: "t" }),
      ],
    })
    expect(ids(items)).toEqual(["task:t"])
  })

  it("folds a workflow's runs, and only the newest run can fail it", () => {
    const source = { recipeId: "audit", recipeName: "Audit", stepId: "s" }
    const run = (id: string, day: string, status: AgentJob["status"]) =>
      job({
        id,
        status,
        canResume: true,
        createdAt: `2026-12-0${day}T00:00:00Z`,
        workflowId: `w-${id}`,
        workflowSource: { ...source, runId: id, stepName: "S" },
      } as Partial<AgentJob>)
    const [passed, ...rest] = buildWorkItems({
      jobs: [run("new", "4", "completed"), run("old", "1", "failed")],
    })
    expect(rest).toEqual([])
    expect(passed).toMatchObject({ title: "Audit", state: "finished" })
    const [waiting] = buildWorkItems({
      jobs: [
        run("new", "4", "completed"),
        run("old", "1", "awaiting_approval"),
      ],
    })
    expect(waiting.state).toBe("needs")
  })
})

describe("filterWork", () => {
  const items = buildWorkItems({
    jobs: [job({ id: "a", title: "Billing", harness: "codex" })],
    authored: [pr({ repository: "acme/web" })],
    sessions: [session({})],
  })
  it.each([
    [{ where: "computer" }, ["session:remote"]],
    [{ where: "cloud", kind: "pr" }, ["pr:acme/web#7"]],
    [{ kind: "task" }, ["task:a"]],
    [{ project: "github.com/acme/web" }, ["pr:acme/web#7"]],
    [{ query: " CODEX " }, ["task:a"]],
    [{ query: "#7" }, ["pr:acme/web#7"]],
    [{ query: "laptop" }, ["session:remote"]],
    [{ query: "completed" }, ["task:a"]],
    [{ query: "nothing" }, []],
  ] as const)("%o keeps %o", (patch, expected) => {
    const project =
      "project" in patch
        ? items.find((item) => item.source.kind === "pr")!.repo.key
        : ""
    expect(
      ids(filterWork(items, { ...EMPTY_WORK_FILTER, ...patch, project }))
    ).toEqual(expected)
  })
})

describe("order", () => {
  const items = buildWorkItems({
    jobs: [1, 2, 3].map((n) =>
      job({ id: `${n}`, updatedAt: `2026-12-0${n}T00:00:00Z` })
    ),
  })
  it("is newest first unless placed by hand, with unplaced rows on top", () => {
    expect(ids(sortWork(items, "needs"))).toEqual([
      "task:3",
      "task:2",
      "task:1",
    ])
    expect(ids(sortWork(items, "manual", ["task:1", "task:2"]))).toEqual([
      "task:3",
      "task:1",
      "task:2",
    ])
  })
  it("lifts pinned rows out in pin order and ignores pins that are gone", () => {
    const { pinned, rest } = splitPinned(sortWork(items, "recent"), [
      "task:1",
      "task:gone",
      "task:2",
    ])
    expect(ids(pinned)).toEqual(["task:1", "task:2"])
    expect(ids(rest)).toEqual(["task:3"])
  })
  it("moves a row to another's place in both directions", () => {
    expect(moveWorkItem(["a", "b", "c"], "a", "c")).toEqual(["b", "c", "a"])
    expect(moveWorkItem(["a", "b", "c"], "c", "a")).toEqual(["c", "a", "b"])
    expect(moveWorkItem(["a", "b"], "a", "x")).toEqual(["a", "b"])
  })
})
