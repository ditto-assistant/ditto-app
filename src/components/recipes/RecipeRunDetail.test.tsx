/// <reference lib="dom" />
import { cleanup, fireEvent, render, screen } from "@solidjs/testing-library"
import type { JSX } from "solid-js"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

const mocks = vi.hoisted(() => ({
  run: undefined as Record<string, unknown> | undefined,
  // The workflow's run history; undefined while it hasn't loaded.
  history: undefined as Record<string, unknown>[] | undefined,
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
    data: { id: "r1", name: "Weekly AI news", steps: [], edges: [] },
  }),
  useRecipeRuns: () => ({
    get isSuccess() {
      return !!mocks.history
    },
    get data() {
      return mocks.history ? { runs: mocks.history } : undefined
    },
  }),
  useResolveRecipeAction: () => ({ mutate: vi.fn() }),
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
  mocks.run = undefined
  // By default the run on screen is the workflow's only one: its first.
  mocks.history = [{ id: "run-1", status: "completed", createdAt: FIRST }]
})
afterEach(cleanup)

describe("RecipeRunDetail", () => {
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
      "Results Pinecone — $70 a month Qdrant — free tier"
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
    expect(stepButton).toHaveAttribute("aria-expanded", "true")
    expect(stepButton.textContent).toContain("Hide data")
    expect(
      screen
        .getAllByTestId("markdown")
        .some((el) => el.textContent?.includes("### Results"))
    ).toBe(true)
  })

  it("goes back to the workflow", () => {
    const onBack = vi.fn()
    mocks.run = run({})
    render(() => <RecipeRunDetail runId="run-1" onBack={onBack} />)
    fireEvent.click(screen.getByRole("button", { name: /Back to workflow/ }))
    expect(onBack).toHaveBeenCalledTimes(1)
  })
})
