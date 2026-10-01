/// <reference lib="dom" />
import { cleanup, fireEvent, render, screen } from "@solidjs/testing-library"
import type { JSX } from "solid-js"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

const mocks = vi.hoisted(() => ({
  run: undefined as Record<string, unknown> | undefined,
  open: vi.fn(),
}))

vi.mock("@/hooks/useRecipes", () => ({
  useRecipeRunDetail: () => ({
    get isSuccess() {
      return !!mocks.run
    },
    get data() {
      return mocks.run
    },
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
  useT: () => (text: string) => text,
  T: (props: { children: JSX.Element }) => props.children,
  Var: (props: { children: JSX.Element }) => props.children,
}))

import { InlineRunStatus } from "./InlineRunStatus"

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
  mocks.run = undefined
})
afterEach(cleanup)

describe("InlineRunStatus", () => {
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
  })

  it("never says Done when the run found nothing, and offers to fix it", () => {
    mocks.run = {
      status: "completed",
      outcome: "empty",
      stepRuns: [
        step(JSON.stringify({ reasoning: "", results: [], count: 0 })),
        step(null, "skipped"),
      ],
      actions: [],
      events: [],
    }
    render(() => <InlineRunStatus recipeId="r1" runId="run-1" />)
    expect(screen.getByText("Finished, but found nothing")).toBeVisible()
    expect(screen.queryByText("Done")).toBeNull()
    fireEvent.click(screen.getByRole("button", { name: "Fix it" }))
    expect(mocks.open).toHaveBeenCalledWith({ fixRecipeId: "r1" })
    // The run is still one click away.
    fireEvent.click(screen.getByRole("button", { name: /Open run/ }))
    expect(mocks.open).toHaveBeenLastCalledWith({
      recipeId: "r1",
      runId: "run-1",
    })
  })
})
