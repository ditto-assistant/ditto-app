import { fireEvent, render, screen, within } from "@solidjs/testing-library"
import { createSignal, flush } from "solid-js"
import { describe, expect, it, vi } from "vitest"
import type { AgentWorkflow, AgentWorkflowJob } from "@/api/agentWorkflows"
import { AgentWorkflowDetail } from "./AgentWorkflowDetail"
import { workflowParts } from "./workflowParts"

vi.mock("@/hooks/usePlanCost")

const task = (label: string) => ({
  label,
  prompt: `Do ${label}`,
  estimate: { costMillicents: 2_020 },
})
const job = (
  label: string,
  status: AgentWorkflowJob["status"],
  actualMillicents = 0
): AgentWorkflowJob => ({ id: `job-${label}`, label, status, actualMillicents })

const workflow = (fields: Partial<AgentWorkflow>): AgentWorkflow => ({
  id: "workflow-a",
  userId: "user",
  kgId: "",
  goal: "QA",
  status: "running",
  plan: { subTasks: [task("apple"), task("pear"), task("plum")] },
  jobIds: fields.jobs?.map(({ id }) => id) ?? [],
  estimatedMillicents: 0,
  actualMillicents: 0,
  actualInputTokens: 0,
  actualOutputTokens: 0,
  billingMode: "ditto_tokens",
  createdAt: "2027-01-01T05:00:00Z",
  updatedAt: "2027-01-01T05:00:00Z",
  ...fields,
})

const summary = (fields: Partial<AgentWorkflow>) =>
  workflowParts(workflow(fields)).map((part) => [
    part.jobId,
    part.status,
    part.spentMillicents,
  ])

describe("workflowParts", () => {
  it("matches jobs by label when an earlier part couldn't start", () => {
    expect(
      summary({
        status: "completed",
        jobs: [job("pear", "completed", 900), job("plum", "cancelled")],
      })
    ).toEqual([
      [undefined, "not_started", undefined],
      ["job-pear", "completed", 900],
      ["job-plum", "cancelled", 0],
    ])
  })

  it("shows a part that is next in line as pending while the task runs", () => {
    expect(
      summary({ jobs: [job("apple", "running"), job("pear", "running", 40)] })
    ).toEqual([
      ["job-apple", "running", undefined],
      ["job-pear", "running", 40],
      [undefined, "pending", undefined],
    ])
  })

  it("gives two parts of the same name a job each", () => {
    const first = { ...job("apple", "completed", 1), id: "first" }
    const second = { ...job("apple", "failed", 2), id: "second" }
    expect(
      summary({
        plan: { subTasks: [task("apple"), task("apple")] },
        jobs: [first, second],
      })
    ).toEqual([
      ["first", "completed", 1],
      ["second", "failed", 2],
    ])
  })

  it("claims nothing before approval, about a job out of sight, or without job states", () => {
    const unknown = [undefined, undefined, undefined]
    expect(summary({ status: "awaiting_approval" })).toEqual([
      unknown,
      unknown,
      unknown,
    ])
    expect(
      summary({
        status: "completed",
        jobIds: ["deleted", "job-pear", "job-plum"],
        jobs: [job("pear", "completed"), job("plum", "completed")],
      })[0]
    ).toEqual(unknown)
    expect(
      summary({ status: "running", jobIds: ["hidden"], jobs: [] })
    ).toEqual([unknown, unknown, unknown])
    expect(summary({ jobIds: ["a", "b"] })).toEqual([
      ["a", undefined, undefined],
      ["b", undefined, undefined],
      unknown,
    ])
  })
})

describe("the Parts of a task", () => {
  it("shows each part's status and real cost, and keeps focus as they change", async () => {
    const [current, setCurrent] = createSignal(
      workflow({ jobs: [job("apple", "running"), job("pear", "running")] })
    )
    const onSelectJob = vi.fn()
    const noop = async () => {}
    render(() => (
      <AgentWorkflowDetail
        workflow={current()}
        canMutate
        onBack={() => {}}
        onApprove={noop}
        onCancel={noop}
        onSelectJob={onSelectJob}
      />
    ))
    flush()
    const apple = screen.getByRole("button", { name: /apple/ })
    expect(within(apple).getByText("Running")).toBeVisible()
    expect(apple).toHaveTextContent("est. $0.0202")
    expect(screen.getByText("Pending")).toBeVisible()
    expect(screen.queryByRole("button", { name: /plum/ })).toBeNull()

    apple.focus()
    setCurrent(
      workflow({
        status: "failed",
        jobs: [job("apple", "cancelled", 310), job("pear", "failed")],
      })
    )
    flush()
    expect(screen.getByRole("button", { name: /apple/ })).toBe(apple)
    expect(apple).toHaveFocus()
    expect(within(apple).getByText("Cancelled")).toBeVisible()
    expect(apple).toHaveTextContent("$0.0031 spent")
    expect(apple).not.toHaveTextContent("est.")
    expect(screen.getByRole("button", { name: /pear/ })).toHaveTextContent(
      "$0.00 spent"
    )
    expect(screen.getByText("Not started")).toBeVisible()

    await fireEvent.keyDown(apple, { key: "Enter" })
    expect(onSelectJob).toHaveBeenCalledWith("job-apple")
  })
})
