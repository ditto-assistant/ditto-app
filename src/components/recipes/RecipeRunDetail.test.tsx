/// <reference lib="dom" />
import { cleanup, fireEvent, render, screen } from "@solidjs/testing-library"
import type { JSX } from "solid-js"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

const mocks = vi.hoisted(() => ({
  run: undefined as Record<string, unknown> | undefined,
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
