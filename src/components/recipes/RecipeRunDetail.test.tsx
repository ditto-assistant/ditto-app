/// <reference lib="dom" />
import { flush } from "solid-js"
import { cleanup, fireEvent, render, screen } from "@solidjs/testing-library"

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

const mocks = vi.hoisted(() => ({
  run: undefined as Record<string, unknown> | undefined,
  // The workflow's run history; undefined while it hasn't loaded.
  history: undefined as Record<string, unknown>[] | undefined,
  // The workflow's steps, as the editor lists them.
  recipeSteps: [] as Record<string, unknown>[],
  // "Run again": what it was asked to start, and the run it answers with.
  rerun: vi.fn(),
  rerunPending: false,
  // What an answered question was sent with.
  answer: vi.fn(),
  // What a resolved approval was sent with.
  resolveAction: vi.fn(),
}))

vi.mock("@/components/apps/ConnectionReach", () => ({
  AccountReach: (props: { mcp?: boolean }) => (
    <p data-testid={props.mcp ? "mcp-reach" : "account-reach"} />
  ),
  HistoryReach: (props: { app: string }) => (
    <p data-testid="history-reach">{props.app}</p>
  ),
}))
vi.mock("@/hooks/useRecipes", () => ({
  useRecipeRunDetail: () => ({
    isPending: false,
    isSuccess: true,
    isError: false,
    isLoading: false,
    get data() {
      return mocks.run
    },
  }),
  useRecipe: () => ({
    isSuccess: true,
    isLoading: false,
    get data() {
      return {
        id: "r1",
        name: "Weekly AI news",
        steps: mocks.recipeSteps,
        edges: [],
      }
    },
  }),
  useRunRecipeNow: () => ({
    get isPending() {
      return mocks.rerunPending
    },
    mutate: mocks.rerun,
  }),
  useRecipeRuns: () => ({
    get isSuccess() {
      return !!mocks.history
    },
    get data() {
      return mocks.history ? { runs: mocks.history } : undefined
    },
  }),
  useResolveRecipeAction: () => ({ mutate: mocks.resolveAction }),
  useAnswerRecipeRun: () => ({ isPending: false, mutate: mocks.answer }),
}))
vi.mock("@/hooks/useArtifactViewer", () => ({
  useArtifactViewer: () => ({ viewArtifact: vi.fn() }),
}))
vi.mock("@/components/MarkdownRenderer", () => ({
  default: (props: { children: string }) => (
    <div data-testid="markdown">{props.children}</div>
  ),
}))
vi.mock("./RecipeCanvas", () => ({
  RecipeCanvas: () => null,
  recipeToCanvasNodes: () => [],
  recipeToCanvasEdges: () => [],
}))
vi.mock("@/components/automations/AgentTurnEvent", () => ({
  AgentTurnEvent: () => null,
}))
vi.mock("@/i18n", () => ({
  msg: (text: string) => text,
  useT: () => (text: string, vars?: Record<string, unknown>) =>
    text.replace(/\{\{(\w+)\}\}/g, (_, k: string) => String(vars?.[k] ?? "")),
  T: (props: { children: JSX.Element }) => props.children,
  Var: (props: { children: JSX.Element }) => props.children,
}))

import { RecipeRunDetail } from "./RecipeRunDetail"
import type { JSX } from "@solidjs/web"

vi.mock("@/hooks/usePlanCost")

const step = (over: Record<string, unknown>) => ({
  id: "s1",
  recipeRunId: "run-1",
  stepId: "st1",
  position: 0,
  name: "Find this week's AI news",
  kind: "agentic",
  status: "completed",
  inputTokens: 0,
  outputTokens: 0,
  costMillicents: 0,
  toolCalls: 0,
  iteration: 0,
  edgeTaken: "",
  errorMessage: "",
  createdAt: "2026-09-30T00:00:00Z",
  startedAt: "2026-09-30T00:00:00Z",
  finishedAt: "2026-09-30T00:00:05Z",
  ...over,
})
const FIRST = "2026-09-30T00:00:00Z"
const run = (over: Record<string, unknown>) => ({
  id: "run-1",
  recipeId: "r1",
  status: "completed",
  outcome: "ok",
  trigger: "manual",
  costMillicents: 0,
  inputTokens: 0,
  outputTokens: 0,
  errorMessage: "",
  createdAt: "2026-09-30T00:00:00Z",
  startedAt: "2026-09-30T00:00:00Z",
  finishedAt: "2026-09-30T00:00:10Z",
  stepRuns: [],
  actions: [],
  events: [],
  ...over,
})

beforeEach(() => {
  mocks.recipeSteps = []
  mocks.rerun.mockReset()
  mocks.rerun.mockResolvedValue({ id: "run-2" })
  mocks.rerunPending = false
  mocks.resolveAction.mockReset()
  mocks.resolveAction.mockResolvedValue({ status: "applied" })
  mocks.run = undefined
  // By default the run on screen is the workflow's only one: its first.
  mocks.history = [{ id: "run-1", status: "completed", createdAt: FIRST }]
})
afterEach(cleanup)

// The backend moves startedAt forward every minute a run works.
it("measures a run from when it was created, not its last sign of life", () => {
  mocks.run = run({
    startedAt: "2026-09-30T00:04:00Z",
    finishedAt: "2026-09-30T00:04:20Z",
  })
  render(() => <RecipeRunDetail runId="run-1" />)
  expect(screen.getByText(/Completed in/).textContent).toContain("4m 20s")
})

describe("RecipeRunDetail", () => {
  // DITTO-5128: a run never said what it was given.
  it("lists the run's inputs, and shows a long one in full on request", () => {
    const long = "word ".repeat(100).trim()
    mocks.run = run({ context: { inputs: { city: "Boston", notes: long } } })
    render(() => <RecipeRunDetail runId="run-1" />)
    const inputs = screen.getByTestId("run-inputs")
    expect(inputs).toHaveTextContent("Boston")
    expect(inputs).not.toHaveTextContent(long)
    fireEvent.click(screen.getByRole("button", { name: "Show all" }))
    flush()
    expect(inputs).toHaveTextContent(long)
  })

  it("has no Inputs section for a run without any", () => {
    mocks.run = run({ context: { inputs: {} } })
    render(() => <RecipeRunDetail runId="run-1" />)
    expect(screen.queryByTestId("run-inputs")).toBeNull()
  })

  it.each(["scheduled", "repeat"])(
    "distinguishes %s results from verified current observations",
    (trigger) => {
      mocks.run = run({
        trigger,
        stepRuns: [step({ output: "Garden count 23 as of September 29" })],
      })
      const view = render(() => (
        <RecipeRunDetail runId="run-1" onBack={vi.fn()} />
      ))
      expect(screen.getByText(/Source freshness unverified/)).toBeVisible()
      expect(screen.getAllByText(/Garden count 23/).length).toBeGreaterThan(0)
      view.unmount()

      // A manual trigger can dispatch a recipe recorded as scheduled.
      render(() => (
        <RecipeRunDetail runId="run-1" trigger="manual" onBack={vi.fn()} />
      ))
      expect(screen.queryByText(/Source freshness unverified/)).toBeNull()
    }
  )

  it("keeps text in angle brackets in the result and under Show data", () => {
    mocks.run = run({
      stepRuns: [step({ kind: "script", output: '{"title":"R&D <plan>"}' })],
    })
    render(() => <RecipeRunDetail runId="run-1" onBack={vi.fn()} />)
    fireEvent.click(screen.getByText("Show data"))
    flush()
    // Escaped for Markdown, which would drop an unknown tag.
    expect(
      screen.getAllByTestId("markdown").map((el) => el.textContent)
    ).toEqual(["**Title:** R&D &lt;plan>", "**Title:** R&D &lt;plan>"])
  })

  // DITTO-5198: both looked like a step that simply finished.
  it.each([
    [
      "items_left_out",
      { ran: 2, total: 3 },
      "Only the first 2 of 3 items are included, because Max items is 2.",
    ],
    [
      "list_missing",
      { source: "fruits" },
      "There was no list called “fruits”, so this step had nothing to run for.",
    ],
  ])(
    "says on a fan-out step what it didn't run for: %s",
    (type, payload, text) => {
      mocks.run = run({
        stepRuns: [
          step({ kind: "script", output: "Done" }),
          step({
            id: "s2",
            name: "Each fruit",
            kind: "fanout",
            output: "Done",
          }),
        ],
        events: [
          { id: "e1", stepRunId: "s2", type, payload, createdAt: FIRST },
        ],
      })
      render(() => <RecipeRunDetail runId="run-1" />)
      expect(screen.getByText(text).closest("li")).toHaveTextContent(
        "Each fruit"
      )
    }
  )

  // DITTO-5355: "Completed" and a bare "Failed" hid what went wrong.
  it("says in a completed run that a step failed, and why", () => {
    const failed = (over: Record<string, unknown>) =>
      step({ kind: "script", status: "failed", ...over })
    const preview = (name: string) =>
      screen.getByText(name).closest("li")?.querySelector("[data-step-preview]")
    mocks.run = run({
      failedSteps: 2,
      stepRuns: [
        failed({ name: "Count", errorMessage: "Error: QA boom" }),
        failed({
          id: "s2",
          name: "Format",
          errorMessage: "raw provider text",
          failureReason: "Ditto couldn't format the result.",
        }),
        step({ id: "s3", name: "Report", output: "All good" }),
      ],
    })
    render(() => <RecipeRunDetail runId="run-1" />)
    expect(screen.getByText(/Completed in/)).toBeVisible()
    expect(document.querySelector("[data-run-failed-steps]")).toHaveTextContent(
      "steps failed"
    )
    expect(preview("Count")).toHaveTextContent("Error: QA boom")
    expect(preview("Format")).toHaveTextContent(
      "Ditto couldn't format the result."
    )
  })

  it("keeps a failed run's raw error out of its step row", () => {
    mocks.run = run({
      status: "failed",
      outcome: undefined,
      errorMessage: "step 0 (Count) failed: Error: QA boom",
      stepRuns: [
        step({
          name: "Count",
          kind: "script",
          status: "failed",
          errorMessage: "Error: QA boom",
        }),
      ],
    })
    render(() => <RecipeRunDetail runId="run-1" />)
    expect(document.querySelector("[data-run-failed-steps]")).toBeNull()
    expect(document.querySelector("[data-step-preview]")).toBeNull()
  })

  it("says a run that found nothing finished but found nothing, with Fix it", () => {
    const onFix = vi.fn()
    mocks.run = run({
      outcome: "empty",
      stepRuns: [
        step({
          output: JSON.stringify({ reasoning: "", results: [], count: 0 }),
        }),
        step({
          id: "s2",
          name: "Write the briefing",
          status: "skipped",
          errorMessage: "Skipped: nothing to write about.",
        }),
      ],
    })
    render(() => (
      <RecipeRunDetail runId="run-1" onBack={vi.fn()} onFix={onFix} />
    ))
    // Said once, as the run's status.
    expect(screen.getAllByText("Finished, but found nothing")).toHaveLength(1)
    // The skipped step says why in its own row; it has no data to open.
    const skipped = screen.getByRole("button", { name: /Write the briefing/ })
    expect(skipped.textContent).toContain("Skipped: nothing to write about.")
    expect(skipped).not.toHaveAttribute("aria-expanded")
    expect(screen.queryByText(/^Completed/)).toBeNull()
    expect(screen.queryByText("Result")).toBeNull()
    fireEvent.click(screen.getByRole("button", { name: "Fix it" }))
    flush()
    expect(onFix).toHaveBeenCalledWith("r1")
  })

  it("doesn't assume a fault when a later run finds nothing", () => {
    const onFix = vi.fn()
    mocks.run = run({
      id: "run-9",
      outcome: "empty",
      createdAt: "2026-10-07T00:00:00Z",
      stepRuns: [step({ output: "" })],
    })
    // It has worked before: an earlier completed run.
    mocks.history = [
      { id: "run-9", status: "completed", createdAt: "2026-10-07T00:00:00Z" },
      { id: "run-1", status: "completed", createdAt: FIRST },
    ]
    render(() => (
      <RecipeRunDetail runId="run-9" onBack={vi.fn()} onFix={onFix} />
    ))
    expect(
      screen.getAllByText("Finished. Nothing new this time.")
    ).toHaveLength(1)
    expect(screen.queryByText("Finished, but found nothing")).toBeNull()
    expect(
      document.querySelector('[data-run-empty-tone="quiet"]')
    ).not.toBeNull()
    // Fixing it is still one tap away, but it is not the filled action.
    const fix = screen.getByRole("button", { name: "Fix it" })
    expect(fix).not.toHaveClass("bg-primary")
    fireEvent.click(fix)
    flush()
    expect(onFix).toHaveBeenCalledWith("r1")
  })

  it("reads an empty run as a fault when its first-run check failed", () => {
    mocks.run = run({
      outcome: "empty",
      firstRunCheck: { verdict: "failed", summary: "It found no AI news." },
      stepRuns: [step({ output: "I couldn't find anything this week." })],
    })
    // Even with no history to go by.
    mocks.history = undefined
    render(() => (
      <RecipeRunDetail runId="run-1" onBack={vi.fn()} onFix={vi.fn()} />
    ))
    expect(screen.getByText("Finished, but found nothing")).toBeVisible()
    expect(
      screen.getByText("First run check: It found no AI news.")
    ).toBeVisible()
    expect(
      document.querySelector('[data-first-run-check="failed"]')
    ).not.toBeNull()
    // One Fix it: the empty run's own.
    expect(screen.getAllByRole("button", { name: "Fix it" })).toHaveLength(1)
  })

  it("shows what the first-run check found on the first run's page", () => {
    const onFix = vi.fn()
    mocks.run = run({
      firstRunCheck: {
        verdict: "partial",
        summary: "Only found 1 of 4 providers.",
      },
      stepRuns: [step({ output: "Pinecone pricing: …" })],
    })
    const view = render(() => (
      <RecipeRunDetail runId="run-1" onBack={vi.fn()} onFix={onFix} />
    ))
    expect(
      screen.getByText("First run check: Only found 1 of 4 providers.")
    ).toBeVisible()
    // It has a result, so the way to fix it sits on the check's own line and
    // asks for what was missing.
    fireEvent.click(screen.getByRole("button", { name: "Fix it" }))
    flush()
    expect(onFix).toHaveBeenCalledWith(
      "r1",
      "The first run fell short: Only found 1 of 4 providers. Fix the workflow so it does all of it."
    )
    view.unmount()

    // Passed: said, with nothing to fix. Absent: nothing at all.
    mocks.run = run({
      firstRunCheck: { verdict: "passed", summary: "" },
      stepRuns: [step({ output: "Four providers compared." })],
    })
    const passed = render(() => (
      <RecipeRunDetail runId="run-1" onBack={vi.fn()} onFix={onFix} />
    ))
    expect(
      screen.getByText("First run check: It did what was asked.")
    ).toBeVisible()
    expect(screen.queryByRole("button", { name: "Fix it" })).toBeNull()
    passed.unmount()

    mocks.run = run({ stepRuns: [step({ output: "Done." })] })
    render(() => <RecipeRunDetail runId="run-1" onBack={vi.fn()} />)
    expect(screen.queryByText(/First run check/)).toBeNull()
  })

  it("keeps step data behind Show data, with a short plain preview, and the result in full", () => {
    const raw = JSON.stringify({
      reasoning: "",
      results: [
        { name: "Pinecone", detail: "$70 a month" },
        { name: "Qdrant", detail: "free tier" },
      ],
    })
    mocks.run = run({
      stepRuns: [
        step({ name: "Find pricing pages", output: raw }),
        step({
          id: "s2",
          name: "Compare plans",
          output: "Qdrant is cheapest for small teams.",
        }),
      ],
    })
    const { container } = render(() => (
      <RecipeRunDetail runId="run-1" onBack={vi.fn()} />
    ))
    // No raw JSON anywhere on the page.
    expect(container.textContent).not.toContain('{"reasoning"')
    const previews = [...container.querySelectorAll("[data-step-preview]")].map(
      (el) => el.textContent
    )
    expect(previews[0]).toBe(
      "Results: Pinecone — $70 a month · Qdrant — free tier"
    )
    // The result leads, in full.
    expect(screen.getAllByTestId("markdown")[0].textContent).toBe(
      "Qdrant is cheapest for small teams."
    )
    const stepButton = screen.getByRole("button", {
      name: /Find pricing pages/,
    })
    expect(stepButton).toHaveAttribute("aria-expanded", "false")
    expect(stepButton.textContent).toContain("Show data")
    fireEvent.click(stepButton)
    flush()
    expect(stepButton).toHaveAttribute("aria-expanded", "true")
    expect(stepButton.textContent).toContain("Hide data")
    expect(
      screen
        .getAllByTestId("markdown")
        .some((el) => el.textContent?.includes("### Results"))
    ).toBe(true)
  })

  // DITTO-5199: the server pauses a run for a Parallel step's items too.
  it("says a run is running while its Parallel step works on items", () => {
    mocks.run = run({
      status: "awaiting_child",
      finishedAt: null,
      stepRuns: [
        step({ kind: "script", name: "List fruit" }),
        step({ id: "s2", kind: "fanout", name: "Shout", status: "running" }),
      ],
    })
    render(() => <RecipeRunDetail runId="run-1" />)
    expect(screen.queryByText(/sub-workflow/)).toBeNull()
    expect(screen.getByText(/Running…/)).toBeVisible()
  })

  it("says a run waits on a sub-workflow while another workflow runs", () => {
    mocks.run = run({
      status: "awaiting_child",
      finishedAt: null,
      stepRuns: [step({ kind: "subrecipe", status: "running" })],
    })
    render(() => <RecipeRunDetail runId="run-1" />)
    expect(screen.getByText("Waiting on a sub-workflow")).toBeVisible()
    expect(
      screen.getByText("Waiting for a sub-workflow to finish.")
    ).toBeVisible()
  })

  describe("a failed run", () => {
    // What a real preview run stored: the runner counts steps from zero.
    const RAW =
      "step 0 (Research and compare pricing) failed: output_format: the step's answer did not match its declared output: the answer was not JSON"
    const REASON =
      "Ditto finished the work but couldn't format the result. Run it again."
    const failedStep = (over: Record<string, unknown> = {}) =>
      step({
        name: "Research and compare pricing",
        status: "failed",
        errorMessage:
          "output_format: the step's answer did not match its declared output: the answer was not JSON",
        ...over,
      })
    const text = () => document.body.textContent ?? ""

    it("explains itself in the backend's plain words, with Run again first", async () => {
      const onBack = vi.fn()
      const onOpenRun = vi.fn()
      mocks.run = run({
        status: "failed",
        outcome: null,
        errorMessage: RAW,
        failureCode: "output_format",
        failureReason: REASON,
        context: { inputs: { services: ["Notion", "Coda"] }, pricing: null },
        stepRuns: [
          failedStep({ failureCode: "output_format", failureReason: REASON }),
        ],
      })
      render(() => (
        <RecipeRunDetail runId="run-1" onBack={onBack} onOpenRun={onOpenRun} />
      ))
      expect(
        screen.getByText(
          "This run stopped at step 1: “Research and compare pricing”."
        )
      ).toBeVisible()
      // The reason is the explanation: said in the card, and on the step.
      expect(
        document.querySelector("[data-run-failure-reason]")?.textContent
      ).toBe(REASON)
      expect(
        document.querySelector('[data-run-failure="output_format"]')
      ).not.toBeNull()
      expect(
        screen.getByRole("button", { name: /Research and compare pricing/ })
          .textContent
      ).toContain(REASON)
      expect(screen.queryByText(/Check that step's instructions/)).toBeNull()
      // Nothing technical is on the page until it is asked for.
      expect(text()).not.toMatch(
        /step 0|output_format|not JSON|declared output/
      )

      // One filled action: Run again. Open workflow is the quiet one.
      const again = screen.getByRole("button", { name: "Run again" })
      const openWorkflow = screen.getByRole("button", { name: "Open workflow" })
      expect(again).toHaveClass("bg-primary")
      expect(openWorkflow).not.toHaveClass("bg-primary")
      expect(
        again.compareDocumentPosition(openWorkflow) &
          Node.DOCUMENT_POSITION_FOLLOWING
      ).toBeTruthy()
      fireEvent.click(openWorkflow)
      flush()
      expect(onBack).toHaveBeenCalledTimes(1)

      // Run again starts it the way this run was started, and opens the new run.
      fireEvent.click(again)
      flush()
      expect(mocks.rerun).toHaveBeenCalledTimes(1)
      const [vars] = mocks.rerun.mock.calls[0]
      expect(vars).toEqual({
        id: "r1",
        kgId: "",
        inputs: { services: ["Notion", "Coda"] },
      })
      await Promise.resolve()
      expect(onOpenRun).toHaveBeenCalledWith("run-2")
    })

    // `isPending` is still false for the second click of a double-click.
    it("starts one run when Run again is double-clicked", async () => {
      mocks.run = run({
        status: "failed",
        outcome: null,
        errorMessage: RAW,
        failureCode: "output_format",
        failureReason: REASON,
        stepRuns: [failedStep({ failureReason: REASON })],
      })
      const opened = Promise.withResolvers<void>()
      render(() => (
        <RecipeRunDetail runId="run-1" onOpenRun={() => opened.resolve()} />
      ))
      const again = screen.getByRole("button", { name: "Run again" })
      again.click()
      again.click()
      expect(mocks.rerun).toHaveBeenCalledTimes(1)
      await opened.promise
      expect(mocks.rerun).toHaveBeenCalledTimes(1)
    })

    it("puts Reconnect first when a connected app refused for a missing permission", () => {
      const onBack = vi.fn()
      const reason =
        "Gmail didn't allow this: your Google account connection doesn't include permission to send email. Reconnect it in Apps & services (Google Workspace) and allow sending email, then try again. Reference: req_abc."
      mocks.run = run({
        status: "failed",
        outcome: null,
        errorMessage:
          "step 0 (Research and compare pricing) failed: app_reconnect_required[google:gmail:send]: x (reference req_abc)",
        failureCode: "app_reconnect_required",
        failureReason: reason,
        stepRuns: [
          failedStep({
            errorMessage:
              "app_reconnect_required[google:gmail:send]: x (reference req_abc)",
          }),
        ],
      })
      render(() => <RecipeRunDetail runId="run-1" onBack={onBack} />)
      expect(
        document.querySelector("[data-run-failure-reason]")?.textContent
      ).toBe(reason)
      const reconnect = screen.getByRole("link", { name: "Reconnect Google" })
      // The link opens Settings outside this Space, so it is said here.
      expect(screen.getByTestId("account-reach")).toBeInTheDocument()
      expect(reconnect).toHaveAttribute(
        "href",
        "/settings/apps?connect=google&connectSource=ditto"
      )
      expect(reconnect).toHaveClass("bg-primary")
      // Nothing to run again: the same call would be refused again.
      expect(screen.queryByRole("button", { name: "Run again" })).toBeNull()
      const openWorkflow = screen.getByRole("button", { name: "Open workflow" })
      expect(openWorkflow).not.toHaveClass("bg-primary")
      fireEvent.click(openWorkflow)
      flush()
      expect(onBack).toHaveBeenCalledTimes(1)
    })

    it("offers Add credits, and no raw error, when the balance is empty", async () => {
      const onOpenRun = vi.fn()
      const reason =
        "You're out of credits. Add credits, then run the workflow again."
      mocks.run = run({
        status: "failed",
        outcome: null,
        errorMessage:
          "insufficient_balance: insufficient balance: account balance is empty; add credits to keep going",
        failureCode: "insufficient_balance",
        failureReason: reason,
        stepRuns: [],
      })
      render(() => (
        <RecipeRunDetail runId="run-1" onBack={vi.fn()} onOpenRun={onOpenRun} />
      ))
      expect(screen.getByText("This run didn't finish.")).toBeVisible()
      expect(
        document.querySelector("[data-run-failure-reason]")?.textContent
      ).toBe(reason)
      const add = screen.getByRole("link", { name: "Add credits" })
      expect(add).toHaveAttribute("href", "/settings/usage")
      expect(add).toHaveClass("bg-primary")
      // The workflow's steps are not the problem, and there is no more to say.
      expect(screen.queryByRole("button", { name: "Open workflow" })).toBeNull()
      expect(
        screen.queryByRole("button", { name: "Show error details" })
      ).toBeNull()
      expect(text()).not.toMatch(/insufficient|Check that step's/)

      const again = screen.getByRole("button", { name: "Run again" })
      expect(again).not.toHaveClass("bg-primary")
      fireEvent.click(again)
      flush()
      await Promise.resolve()
      expect(onOpenRun).toHaveBeenCalledWith("run-2")
    })

    it("keeps the technical error under Show error details, without step 0", () => {
      mocks.run = run({
        status: "failed",
        outcome: null,
        errorMessage: RAW,
        failureCode: "output_format",
        failureReason: REASON,
        stepRuns: [failedStep()],
      })
      render(() => <RecipeRunDetail runId="run-1" onBack={vi.fn()} />)
      const show = screen.getByRole("button", { name: "Show error details" })
      expect(show).toHaveAttribute("aria-expanded", "false")
      fireEvent.click(show)
      flush()
      expect(
        screen.getByText(
          "output_format: the step's answer did not match its declared output: the answer was not JSON"
        )
      ).toBeVisible()
      expect(text()).not.toContain("step 0")
    })

    it("keeps the usual copy without a reason, naming the step as the editor does", () => {
      const onBack = vi.fn()
      // The second step of the workflow failed; the runner calls it step 1.
      mocks.recipeSteps = [
        { id: "st1", position: 0, name: "Find pricing pages", kind: "agentic" },
        { id: "st2", position: 1, name: "Compare plans", kind: "agentic" },
      ]
      mocks.run = run({
        status: "failed",
        outcome: null,
        errorMessage:
          "step 1 (Compare plans) failed: search_web: the request timed out",
        stepRuns: [
          step({ name: "Find pricing pages", output: "Four pages." }),
          step({
            id: "s2",
            stepId: "st2",
            position: 1,
            name: "Compare plans",
            status: "failed",
            errorMessage: "search_web: the request timed out",
          }),
        ],
      })
      render(() => (
        <RecipeRunDetail runId="run-1" onBack={onBack} onOpenRun={vi.fn()} />
      ))
      expect(
        screen.getByText("This run stopped at step 2: “Compare plans”.")
      ).toBeVisible()
      expect(
        document.querySelector("[data-run-failure-reason]")?.textContent
      ).toBe(
        "Check that step's instructions and tools in the workflow, then run it again. The error details say exactly what went wrong."
      )
      // The workflow is what needs looking at: Open workflow is the action.
      const open = screen.getByRole("button", { name: "Open workflow" })
      expect(open).toHaveClass("bg-primary")
      expect(screen.queryByRole("button", { name: "Run again" })).toBeNull()
      fireEvent.click(open)
      flush()
      expect(onBack).toHaveBeenCalledTimes(1)
      // The failed step's row doesn't show its raw error.
      expect(text()).not.toContain("timed out")
      fireEvent.click(
        screen.getByRole("button", { name: "Show error details" })
      )
      flush()
      expect(
        screen.getByText("search_web: the request timed out")
      ).toBeVisible()
      expect(text()).not.toMatch(/step 1 \(Compare plans\)/)
    })

    it("sends the owner of a failed Code step to its code", () => {
      mocks.recipeSteps = [
        { id: "st1", position: 0, name: "Add up", kind: "script" },
      ]
      mocks.run = run({
        status: "failed",
        outcome: null,
        errorMessage:
          "step 0 (Add up) failed: SyntaxError: Unexpected token * (line 2, column 14)",
        stepRuns: [
          step({
            stepId: "st1",
            name: "Add up",
            kind: "script",
            status: "failed",
            errorMessage: "SyntaxError: Unexpected token * (line 2, column 14)",
          }),
        ],
      })
      render(() => <RecipeRunDetail runId="run-1" onBack={vi.fn()} />)
      expect(
        document.querySelector("[data-run-failure-reason]")?.textContent
      ).toBe(
        "Check that step's code in the workflow, then run it again. The error details say exactly what went wrong."
      )
      fireEvent.click(
        screen.getByRole("button", { name: "Show error details" })
      )
      flush()
      expect(
        screen.getByText("SyntaxError: Unexpected token * (line 2, column 14)")
      ).toBeVisible()
    })

    it("doesn't start a second run while one is starting", () => {
      mocks.rerunPending = true
      mocks.run = run({
        status: "failed",
        outcome: null,
        errorMessage: RAW,
        failureCode: "output_format",
        failureReason: REASON,
        stepRuns: [failedStep()],
      })
      render(() => <RecipeRunDetail runId="run-1" onBack={vi.fn()} />)
      const again = screen.getByRole("button", { name: "Run again" })
      expect(again).toBeDisabled()
      fireEvent.click(again)
      flush()
      expect(mocks.rerun).not.toHaveBeenCalled()
    })
  })

  it("goes back to the workflow", () => {
    const onBack = vi.fn()
    mocks.run = run({})
    render(() => <RecipeRunDetail runId="run-1" onBack={onBack} />)
    fireEvent.click(screen.getByRole("button", { name: /Back to workflow/ }))
    flush()
    expect(onBack).toHaveBeenCalledTimes(1)
  })

  it("asks the question a run is stopped on and sends the answer", () => {
    mocks.answer.mockReset()
    mocks.run = run({
      status: "awaiting_input",
      finishedAt: undefined,
      stepRuns: [
        step({ output: ["Lunch $18"] }),
        step({
          id: "s2",
          position: 1,
          name: "Pick",
          kind: "ask",
          status: "awaiting_input",
          finishedAt: undefined,
          input: {
            prompt: "Which tone?",
            questions: [
              {
                name: "tone",
                label: "Tone",
                type: "string",
                kind: "select",
                options: [{ value: "warm", label: "Warm" }, { value: "brief" }],
                required: true,
              },
            ],
          },
        }),
      ],
    })
    render(() => <RecipeRunDetail runId="run-1" onBack={() => {}} />)
    expect(
      screen.getAllByText("Waiting for your answer").length
    ).toBeGreaterThan(0)
    expect(screen.getByText("Which tone?")).toBeTruthy()
    // The step's row says so in words anyone can see, not only in its icon.
    expect(
      screen
        .getAllByText("Needs your answer")
        .some((el) => !el.classList.contains("sr-only"))
    ).toBe(true)
    fireEvent.click(screen.getByRole("radio", { name: "Warm" }))
    flush()
    fireEvent.click(screen.getByRole("button", { name: "Send answer" }))
    flush()
    expect(mocks.answer).toHaveBeenCalledWith({
      stepRunId: "s2",
      runId: "run-1",
      recipeId: "r1",
      answers: { tone: "warm" },
    })
  })
})

// A decision step that leaves a completed run with nothing to show did one of
// two different things; the page says which instead of "found nothing"
// (DITTO-3804).
describe("a run whose decision step decided what happened", () => {
  const fetched = step({ output: { report: "The export button does nothing" } })
  const skipped = step({
    id: "s3",
    stepId: "st3",
    name: "File an issue",
    kind: "script",
    status: "skipped",
  })
  const reason =
    "Ditto couldn't get a clear decision from this step, so nothing that depends on it ran. Run it again to retry the decision."

  it("says there was no usable decision, why, and runs it again", async () => {
    const onFix = vi.fn()
    mocks.run = run({
      outcome: "empty",
      outcomeReason: "decision_unusable",
      stepRuns: [
        fetched,
        step({
          id: "s2",
          stepId: "st2",
          name: "Is it worth acting on?",
          kind: "decision",
          status: "failed",
          errorMessage:
            "decision_invalid: the answer was not a single JSON object; no branch was taken",
          failureCode: "decision_invalid",
          failureReason: reason,
        }),
        skipped,
      ],
    })
    render(() => (
      <RecipeRunDetail runId="run-1" onBack={vi.fn()} onFix={onFix} />
    ))
    expect(screen.getByText("Finished without a usable decision")).toBeVisible()
    expect(screen.getByText("No usable decision")).toBeVisible()
    expect(
      document.querySelector("[data-run-decision-reason]")?.textContent
    ).toBe(reason)
    // Not a workflow that found nothing: no Fix it, no empty card.
    expect(screen.queryByText("Finished, but found nothing")).toBeNull()
    expect(document.querySelector('[data-run-outcome="empty"]')).toBeNull()
    expect(screen.queryByRole("button", { name: "Fix it" })).toBeNull()
    fireEvent.click(screen.getByRole("button", { name: "Run again" }))
    flush()
    await Promise.resolve()
    expect(mocks.rerun).toHaveBeenCalledTimes(1)
  })

  it("says the decision found nothing needed doing, with its answer", () => {
    mocks.run = run({
      outcome: "empty",
      outcomeReason: "decision_no_action",
      stepRuns: [
        fetched,
        step({
          id: "s2",
          stepId: "st2",
          name: "Is it worth acting on?",
          kind: "decision",
          output: { worth_acting: false, reason: "A duplicate." },
        }),
        skipped,
      ],
    })
    render(() => (
      <RecipeRunDetail runId="run-1" onBack={vi.fn()} onFix={vi.fn()} />
    ))
    expect(screen.getByText("Finished. Nothing needed doing.")).toBeVisible()
    expect(screen.getByText("Decided nothing needed doing")).toBeVisible()
    expect(
      document.querySelector("[data-run-decision-answer]")?.textContent
    ).toContain("A duplicate.")
    expect(screen.queryByText("Finished, but found nothing")).toBeNull()
    expect(screen.queryByRole("button", { name: "Fix it" })).toBeNull()
    expect(screen.queryByRole("button", { name: "Run again" })).toBeNull()
  })

  it("reads the step runs when the backend recorded no reason", () => {
    mocks.run = run({
      outcome: "empty",
      stepRuns: [
        fetched,
        step({
          id: "s2",
          stepId: "st2",
          name: "Is it worth acting on?",
          kind: "decision",
          status: "failed",
          failureCode: "decision_invalid",
          failureReason: reason,
        }),
        skipped,
      ],
    })
    render(() => (
      <RecipeRunDetail runId="run-1" onBack={vi.fn()} onFix={vi.fn()} />
    ))
    expect(
      document.querySelector('[data-run-decision="unusable"]')
    ).not.toBeNull()
    expect(screen.queryByText("Finished, but found nothing")).toBeNull()
  })

  it("opens a finished run with what it comes down to and what changed", () => {
    mocks.run = run({
      brief: {
        headline: "Two PRs are waiting on your review",
        next: "Review the billing PR first.",
        changes: ["The login PR merged"],
        needsYou: true,
      },
      stepRuns: [step({ output: "The full digest" })],
    })
    render(() => <RecipeRunDetail runId="run-1" onBack={vi.fn()} />)
    const headline = screen.getByText("Two PRs are waiting on your review")
    expect(screen.getByText("The login PR merged")).toBeVisible()
    expect(screen.getByText("Review the billing PR first.")).toBeVisible()
    expect(
      headline.compareDocumentPosition(
        screen.getByRole("heading", { name: "Result" })
      ) & Node.DOCUMENT_POSITION_FOLLOWING
    ).toBeTruthy()
  })

  it("shows immediate loading state and disables sibling cards while Always allow is in flight", async () => {
    let settle!: (val: { status: string }) => void
    mocks.resolveAction.mockReturnValue(
      new Promise<{ status: string }>((res) => {
        settle = res
      })
    )
    const parked = (id: string, summary: string) => ({
      id,
      stepRunId: "s1",
      recipeRunId: "run-1",
      userId: "u1",
      toolName: "jira__edit_issue",
      summary,
      status: "pending",
      createdAt: FIRST,
    })
    mocks.run = run({
      status: "awaiting_approval",
      stepRuns: [step({ status: "awaiting_approval", name: "Triage" })],
      actions: [
        parked("a1", "Edit DITTO-1"),
        parked("a2", "Edit DITTO-2"),
        parked("a3", "Edit DITTO-3"),
      ],
    })
    render(() => <RecipeRunDetail runId="run-1" />)

    const alwaysButtons = screen.getAllByRole("button", {
      name: /Always allow \(3\)/,
    })
    expect(alwaysButtons).toHaveLength(3)

    fireEvent.click(alwaysButtons[0]!)
    flush()

    expect(mocks.resolveAction).toHaveBeenCalledTimes(1)
    expect(mocks.resolveAction).toHaveBeenCalledWith({
      actionId: "a1",
      apply: true,
      always: true,
      runId: "run-1",
    })
    // Batch progress banner appears immediately.
    expect(screen.getByText(/Applying… · Jira: edit issue \(3\)/)).toBeVisible()
    // Clicked button shows "Allowing…"; sibling cards show "Applying…" and all buttons are disabled.
    expect(screen.getByRole("button", { name: /Allowing…/ })).toBeDisabled()
    const applyingButtons = screen.getAllByRole("button", {
      name: /Applying…/,
    })
    expect(applyingButtons).toHaveLength(2)
    for (const btn of applyingButtons) expect(btn).toBeDisabled()
    // All 3 cards are marked aria-busy while resolving.
    expect(document.querySelectorAll('[aria-busy="true"]')).toHaveLength(3)

    // Clicking another button while in flight is a no-op.
    fireEvent.click(applyingButtons[0]!)
    expect(mocks.resolveAction).toHaveBeenCalledTimes(1)

    // Settling clears the loading state.
    settle({ status: "applied" })
    await Promise.resolve()
    await Promise.resolve()
    flush()

    expect(screen.queryByText(/Applying… · Jira: edit issue \(3\)/)).toBeNull()
    expect(document.querySelectorAll('[aria-busy="true"]')).toHaveLength(0)
  })
})
