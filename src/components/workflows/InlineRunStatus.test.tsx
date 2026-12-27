import { createSignal, flush } from "solid-js"
/// <reference lib="dom" />
import { cleanup, fireEvent, render, screen } from "@solidjs/testing-library"

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

const mocks = vi.hoisted(() => ({
  plan: undefined as Record<string, unknown> | undefined,
  run: undefined as Record<string, unknown> | undefined,
  runError: undefined as unknown,
  refetchFailed: undefined as (() => boolean) | undefined,
  refetch: vi.fn(),
  history: [] as Record<string, unknown>[],
  historyFor: [] as (string | undefined)[],
  open: vi.fn(),
  answer: vi.fn(),
}))

vi.mock("@/hooks/useRecipes", () => ({
  useRecipe: () => ({
    isSuccess: !!mocks.plan,
    data: mocks.plan,
    dataUpdatedAt: 1,
  }),
  useAnswerRecipeRun: () => ({ isPending: false, mutate: mocks.answer }),
  useRecipeRuns: (recipeId: () => string | undefined) => ({
    get isSuccess() {
      mocks.historyFor.push(recipeId())
      return recipeId() !== undefined
    },
    get data() {
      return { runs: mocks.history }
    },
  }),
  useRecipeRunDetail: () => ({
    get status() {
      if (mocks.refetchFailed?.() || mocks.runError) return "error"
      return mocks.run ? "success" : "pending"
    },
    get isSuccess() {
      return this.status === "success"
    },
    fetchStatus: "idle",
    get dataUpdatedAt() {
      return mocks.run ? 1 : 0
    },
    get isError() {
      return !!mocks.refetchFailed?.() || !!mocks.runError
    },
    get error() {
      return mocks.runError
    },
    get data() {
      return mocks.run
    },
    refetch: mocks.refetch,
  }),
}))
vi.mock("@/hooks/useArtifactViewer", () => ({
  useArtifactViewer: () => ({ viewArtifact: vi.fn() }),
}))
vi.mock("./workflowNavigation", () => ({ openWorkflowTarget: mocks.open }))
vi.mock("@/components/MarkdownRenderer", () => ({
  default: (props: { children: string }) => <div>{props.children}</div>,
}))
vi.mock("@/i18n", () => ({
  msg: (text: string) => text,
  useT: () => (text: string, vars?: Record<string, unknown>) =>
    text.replace(/\{\{(\w+)\}\}/g, (_, k: string) => String(vars?.[k] ?? "")),
  T: (props: { children: JSX.Element }) => props.children,
  Var: (props: { children: JSX.Element }) => props.children,
}))

import { InlineRunStatus } from "./InlineRunStatus"
import { DittoHTTPError } from "@/types/errors"
import type { JSX } from "@solidjs/web"

const step = (output: unknown, status = "completed") => ({
  id: "s1",
  recipeRunId: "run-1",
  stepId: "st1",
  position: 0,
  name: "Find news",
  kind: "agentic",
  status,
  output,
  inputTokens: 0,
  outputTokens: 0,
  costMillicents: 0,
  toolCalls: 0,
  iteration: 0,
  edgeTaken: "",
  errorMessage: "",
  createdAt: "",
})

beforeEach(() => {
  mocks.open.mockReset()
  mocks.refetch.mockReset()
  mocks.plan = undefined
  mocks.run = undefined
  mocks.runError = undefined
  mocks.refetchFailed = undefined
  mocks.history = []
  mocks.historyFor = []
})
afterEach(cleanup)

describe("InlineRunStatus", () => {
  it("shows the live workflow step in the chat progress card", () => {
    mocks.plan = {
      id: "r1",
      steps: [
        { id: "st3", position: 100 },
        { id: "st1", position: 10 },
        { id: "st2", position: 50 },
      ],
    }
    mocks.run = {
      id: "run-1",
      recipeId: "r1",
      status: "running",
      stepRuns: [
        step(null),
        {
          ...step(null, "running"),
          id: "s2",
          name: "Check updates",
          stepId: "st2",
          position: 50,
        },
      ],
    }
    render(() => <InlineRunStatus recipeId="r1" runId="run-1" />)
    const bar = screen.getByRole("progressbar", { name: "Check updates" })
    expect(bar).toHaveAttribute("aria-valuenow", "2")
    expect(bar).toHaveAttribute("aria-valuemax", "3")
    expect(screen.getByRole("button", { name: "Open run" })).toBeVisible()
  })

  it("does not guess a step count when the outline is missing", () => {
    mocks.run = {
      id: "run-1",
      recipeId: "r1",
      status: "running",
      stepRuns: [step(null, "running")],
    }
    render(() => <InlineRunStatus recipeId="r1" runId="run-1" />)
    expect(screen.getByRole("progressbar")).not.toHaveAttribute("aria-valuenow")
  })
  it("never shows a sibling run from another workflow", () => {
    mocks.run = {
      id: "run-1",
      recipeId: "other",
      status: "completed",
      stepRuns: [step("Another workflow's result")],
    }
    render(() => <InlineRunStatus recipeId="r1" runId="run-1" />)
    expect(
      screen.getByText("This question is no longer available.")
    ).toBeVisible()
    expect(screen.queryByText("Another workflow's result")).toBeNull()
    expect(screen.queryByRole("button", { name: "Open run" })).toBeNull()
  })

  it("says Done for a run that found something", () => {
    mocks.run = {
      status: "completed",
      outcome: "ok",
      stepRuns: [step("Three stories this week.")],
      actions: [],
      events: [],
    }
    render(() => <InlineRunStatus recipeId="r1" runId="run-1" />)
    expect(screen.getByText("Done")).toBeVisible()
    expect(screen.queryByText("Finished, but found nothing")).toBeNull()
    expect(screen.queryByRole("button", { name: "Fix it" })).toBeNull()
    // The history is only asked for when a run comes back empty.
    expect(mocks.historyFor.every((id) => id === undefined)).toBe(true)
  })

  it("never says Done when the run found nothing, and offers to fix it", () => {
    mocks.run = {
      id: "run-1",
      createdAt: "2026-09-30T00:00:00Z",
      status: "completed",
      outcome: "empty",
      stepRuns: [
        step(JSON.stringify({ reasoning: "", results: [], count: 0 })),
        step(null, "skipped"),
      ],
      actions: [],
      events: [],
    }
    // The workflow's first run.
    mocks.history = [
      { id: "run-1", status: "completed", createdAt: "2026-09-30T00:00:00Z" },
    ]
    render(() => <InlineRunStatus recipeId="r1" runId="run-1" />)
    expect(screen.getByText("Finished, but found nothing")).toBeVisible()
    expect(screen.queryByText("Done")).toBeNull()
    fireEvent.click(screen.getByRole("button", { name: "Fix it" }))
    flush()
    expect(mocks.open).toHaveBeenCalledWith({ fixRecipeId: "r1" })
    // The run is still one click away.
    fireEvent.click(screen.getByRole("button", { name: /Open run/ }))
    flush()
    expect(mocks.open).toHaveBeenLastCalledWith({
      recipeId: "r1",
      runId: "run-1",
    })
  })

  it("only attributes a skipped ask to a recorded automatic continuation", () => {
    mocks.run = {
      id: "run-1",
      status: "completed",
      stepRuns: [
        {
          ...step({ note: "", tags: [] }, "skipped"),
          id: "a",
          kind: "ask",
          input: {
            questions: [{ name: "note" }, { name: "tags" }, { name: "absent" }],
          },
        },
        {
          ...step({ other: "unvisited" }, "skipped"),
          id: "b",
          kind: "ask",
          input: { questions: [{ name: "other" }] },
        },
        { ...step("Plan complete"), id: "c" },
      ],
      events: [{ stepRunId: "a", type: "question_unanswered" }],
    }
    render(() => <InlineRunStatus recipeId="r1" runId="run-1" />)
    expect(screen.getByText("Continued without your answer")).toBeVisible()
    expect(screen.queryByText("Answer received")).toBeNull()
    expect(screen.getAllByText("Left blank")).toHaveLength(2)
    expect(screen.queryByText("unvisited")).toBeNull()
  })

  it("shows a declined plan as finished when the last step was skipped", () => {
    mocks.run = {
      id: "run-1",
      status: "completed",
      outcome: "empty",
      stepRuns: [
        {
          ...step({ keep: false }),
          kind: "ask",
          input: { questions: [{ name: "keep", label: "Keep this plan?" }] },
        },
        { ...step(undefined, "skipped"), id: "s2" },
      ],
    }
    render(() => <InlineRunStatus recipeId="r1" runId="run-1" />)
    expect(screen.getByText("Finished")).toBeVisible()
    expect(screen.getByText("No")).toBeVisible()
    expect(screen.queryByRole("button", { name: "Fix it" })).toBeNull()
  })

  it("says nothing new, with no Fix it, when a later run finds nothing", () => {
    mocks.run = {
      id: "run-2",
      createdAt: "2026-10-07T00:00:00Z",
      status: "completed",
      outcome: "empty",
      stepRuns: [step("")],
      actions: [],
      events: [],
    }
    mocks.history = [
      { id: "run-2", status: "completed", createdAt: "2026-10-07T00:00:00Z" },
      { id: "run-1", status: "completed", createdAt: "2026-09-30T00:00:00Z" },
    ]
    render(() => <InlineRunStatus recipeId="r1" runId="run-2" />)
    expect(screen.getByText("Finished. Nothing new this time.")).toBeVisible()
    expect(screen.queryByText("Finished, but found nothing")).toBeNull()
    expect(screen.queryByText("Done")).toBeNull()
    expect(screen.queryByRole("button", { name: "Fix it" })).toBeNull()
    expect(screen.getByRole("button", { name: /Open run/ })).toBeVisible()
  })

  describe("a run that failed", () => {
    const RAW =
      "step 0 (Find news) failed: output_format: the step's answer did not match its declared output: the answer was not JSON"
    const REASON =
      "Ditto finished the work but couldn't format the result. Run it again."
    const failed = (over: Record<string, unknown>) => ({
      id: "run-1",
      createdAt: "2026-09-30T00:00:00Z",
      status: "failed",
      outcome: null,
      errorMessage: RAW,
      stepRuns: [
        { ...step(null, "failed"), errorMessage: "the answer was not JSON" },
      ],
      actions: [],
      events: [],
      ...over,
    })
    const line = () =>
      document.querySelector('[data-run-outcome="failed"]')?.textContent

    it("says why in the backend's plain words, never the raw error", () => {
      mocks.run = failed({
        failureCode: "output_format",
        failureReason: REASON,
      })
      const { container } = render(() => (
        <InlineRunStatus recipeId="r1" runId="run-1" />
      ))
      expect(line()).toBe(REASON)
      expect(container.textContent).not.toMatch(
        /step 0|output_format|not JSON|declared output/
      )
      // The run page is still one click away.
      fireEvent.click(screen.getByRole("button", { name: /Open run/ }))
      flush()
      expect(mocks.open).toHaveBeenLastCalledWith({
        recipeId: "r1",
        runId: "run-1",
      })
    })

    it("reads the reason off the failed step when the run has none", () => {
      mocks.run = failed({
        stepRuns: [{ ...step(null, "failed"), failureReason: REASON }],
      })
      render(() => <InlineRunStatus recipeId="r1" runId="run-1" />)
      expect(line()).toBe(REASON)
    })

    it("says where it stopped when there is no plain reason", () => {
      mocks.run = failed({
        errorMessage: "step 1 (Write the briefing) failed: boom",
        stepRuns: [
          step("Three stories this week."),
          {
            ...step(null, "failed"),
            id: "s2",
            stepId: "st2",
            position: 1,
            name: "Write the briefing",
            errorMessage: "boom",
          },
        ],
      })
      const { container } = render(() => (
        <InlineRunStatus recipeId="r1" runId="run-1" />
      ))
      // Numbered from one, as the editor numbers its steps.
      expect(line()).toBe("Stopped at step 2: Write the briefing.")
      expect(container.textContent).not.toMatch(/step 1 \(|boom/)
      // A failed run shows no result preview from the steps before it.
      expect(container.textContent).not.toContain("Three stories this week.")
      expect(screen.getByRole("button", { name: /Open run/ })).toBeVisible()
    })

    it("names the step from the error when no step run is there to read", () => {
      mocks.run = failed({ stepRuns: [] })
      const { container } = render(() => (
        <InlineRunStatus recipeId="r1" runId="run-1" />
      ))
      expect(line()).toBe("Stopped at step 1: Find news.")
      expect(container.textContent).not.toContain("not JSON")
    })

    it("offers to reconnect the app that refused for a missing permission", () => {
      const reason =
        "Gmail didn't allow this: your Gmail connection doesn't include permission to send email. Reconnect it in Apps & services and allow sending email, then try again. Reference: req_abc."
      mocks.run = failed({
        errorMessage:
          "step 0 (Find news) failed: app_reconnect_required[composio:gmail:send]: x (reference req_abc)",
        failureCode: "app_reconnect_required",
        failureReason: reason,
      })
      render(() => <InlineRunStatus recipeId="r1" runId="run-1" />)
      expect(line()).toBe(reason)
      const reconnect = screen.getByRole("link", { name: "Reconnect Gmail" })
      expect(reconnect).toHaveAttribute(
        "href",
        "/settings/apps?connect=gmail&connectSource=composio"
      )
      expect(screen.getByRole("button", { name: /Open run/ })).toBeVisible()
    })

    it("offers Add credits when the account can't pay for the run", () => {
      const reason =
        "You're out of credits. Add credits, then run the workflow again."
      mocks.run = failed({
        errorMessage: "insufficient_balance: insufficient balance: empty",
        failureCode: "insufficient_balance",
        failureReason: reason,
        stepRuns: [],
      })
      const { container } = render(() => (
        <InlineRunStatus recipeId="r1" runId="run-1" />
      ))
      expect(line()).toBe(reason)
      expect(screen.getByRole("link", { name: "Add credits" })).toHaveAttribute(
        "href",
        "/settings/usage"
      )
      expect(container.textContent).not.toContain("insufficient")
    })

    it("offers no reconnect for any other failure", () => {
      mocks.run = failed({
        failureCode: "output_format",
        failureReason: REASON,
      })
      render(() => <InlineRunStatus recipeId="r1" runId="run-1" />)
      expect(
        screen.queryByRole("link", { name: /Reconnect|Add credits/ })
      ).toBeNull()
    })

    it("says only that it didn't finish when nothing else is known", () => {
      mocks.run = failed({
        errorMessage: "context deadline exceeded",
        stepRuns: [],
      })
      const { container } = render(() => (
        <InlineRunStatus recipeId="r1" runId="run-1" />
      ))
      expect(line()).toBe("The run didn't finish")
      expect(container.textContent).not.toContain("deadline")
    })
  })

  it("awaits the inline answer and keeps the selection after a refusal", async () => {
    let refuse!: (error: Error) => void
    mocks.answer.mockReset().mockReturnValueOnce(
      new Promise((_, reject) => {
        refuse = reject
      })
    )
    mocks.run = {
      id: "run-1",
      recipeId: "r1",
      status: "awaiting_input",
      stepRuns: [
        {
          ...step(undefined, "awaiting_input"),
          id: "s2",
          kind: "ask",
          name: "Check the plan with you",
          input: {
            prompt: "Here is a plan for today.",
            show: "1. Ship the report",
            questions: [
              { name: "keep", label: "Keep this plan?", type: "boolean" },
            ],
          },
        },
      ],
      actions: [],
      events: [],
    }
    render(() => <InlineRunStatus recipeId="r1" runId="run-1" />)
    expect(screen.getByText("Waiting for your answer")).toBeTruthy()
    expect(screen.getByText("Here is a plan for today.")).toBeTruthy()
    expect(screen.getByText("1. Ship the report")).toBeTruthy()
    // The form is the way to answer; the button still opens the run.
    expect(screen.queryByRole("button", { name: "Answer" })).toBeNull()
    fireEvent.click(screen.getByRole("radio", { name: "Yes" }))
    flush()
    const send = screen.getByRole("button", { name: "Send answer" })
    fireEvent.click(send)
    await Promise.resolve()
    fireEvent.click(send)
    expect(mocks.answer).toHaveBeenCalledTimes(1)
    refuse(new Error("Question is still open"))
    await Promise.resolve()
    flush()
    expect(screen.queryByText("Answer received")).toBeNull()
    fireEvent.click(send)
    expect(mocks.answer).toHaveBeenCalledTimes(2)
    expect(mocks.answer).toHaveBeenLastCalledWith({
      stepRunId: "s2",
      runId: "run-1",
      recipeId: "r1",
      answers: { keep: true },
    })
    expect(mocks.open).not.toHaveBeenCalled()
  })
})

// DITTO-1227: a run the card can't read had no status, so it read "Running…"
// for good with an Open run that went nowhere.
describe("InlineRunStatus for a run that can't be opened", () => {
  it("retains the last run status after a background fetch fails", () => {
    const [failed, setFailed] = createSignal(false)
    mocks.refetchFailed = failed
    mocks.run = {
      status: "completed",
      outcome: "ok",
      stepRuns: [step("The last good result.")],
    }
    render(() => <InlineRunStatus recipeId="recipe-1" runId="run-1" />)
    expect(screen.getByText("The last good result.")).toBeInTheDocument()

    setFailed(true)
    flush()

    expect(screen.getByText("The last good result.")).toBeInTheDocument()
    expect(screen.getByRole("button", { name: "Open run" })).toBeInTheDocument()
    expect(screen.queryByRole("alert")).toBeNull()
  })

  it("says the run is gone, with its reference, and offers the workflow", async () => {
    mocks.runError = new DittoHTTPError(404, "Workflow not found", {
      referenceId: "dbcg9j7rfp5mkh68b6u0",
    })
    render(() => <InlineRunStatus recipeId="recipe-1" runId="run-gone" />)

    expect(screen.getByRole("alert")).toHaveTextContent(
      "This run was deleted, or it isn't in this account."
    )
    expect(screen.getByText(/dbcg9j7rfp5mkh68b6u0/)).toBeInTheDocument()
    expect(screen.queryByText("Running…")).toBeNull()
    expect(screen.queryByRole("button", { name: "Open run" })).toBeNull()
    expect(screen.queryByRole("button", { name: "Retry" })).toBeNull()

    await fireEvent.click(screen.getByRole("button", { name: "Open workflow" }))
    expect(mocks.open).toHaveBeenCalledWith({ recipeId: "recipe-1" })
  })

  it("treats a lapsed sign-in as a failed load, not a refusal", () => {
    mocks.runError = new DittoHTTPError(401, "unauthorized", {
      referenceId: "ref-401",
    })
    render(() => <InlineRunStatus recipeId="recipe-1" runId="run-1" />)

    expect(screen.getByRole("alert")).not.toHaveTextContent(
      "You don't have access"
    )
    expect(screen.getByRole("button", { name: "Retry" })).toBeInTheDocument()
    expect(screen.getByText(/ref-401/)).toBeInTheDocument()
  })

  it("offers Retry when loading failed for another reason", async () => {
    mocks.runError = new DittoHTTPError(503, "unavailable", {
      referenceId: "ref-503",
    })
    render(() => <InlineRunStatus recipeId="recipe-1" runId="run-1" />)

    expect(screen.getByText(/ref-503/)).toBeInTheDocument()
    await fireEvent.click(screen.getByRole("button", { name: "Retry" }))
    expect(mocks.refetch).toHaveBeenCalled()
  })
})
