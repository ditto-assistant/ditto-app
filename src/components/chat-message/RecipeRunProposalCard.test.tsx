import { createSignal, flush } from "solid-js"
import { fireEvent, render, screen } from "@solidjs/testing-library"
import { beforeEach, describe, expect, it, vi } from "vitest"
import {
  parseRecipeRunProposal,
  RecipeRunProposalCard,
} from "./RecipeRunProposalCard"

const mocks = vi.hoisted(() => ({
  mutate: vi.fn(),
  openWorkflowTarget: vi.fn(),
}))
vi.mock("@/hooks/useRecipes", () => ({
  useAnswerRecipeRun: () => ({ isPending: false, mutate: vi.fn() }),
  useRecipeRuns: () => ({ isSuccess: true, data: { runs: [] } }),
  useRunRecipeNow: () => ({ mutate: mocks.mutate }),
  // The run the card follows inline: finished, with one suggested next step.
  useRecipeRunDetail: () => ({
    isSuccess: true,
    data: {
      status: "completed",
      actions: [],
      events: [],
      stepRuns: [
        {
          id: "s1",
          name: "Decide",
          kind: "agentic",
          status: "completed",
          output: {
            summary: "You promised Sam the Q3 deck on the 18th.",
            suggestions: [
              {
                title: "Email Sam the deck",
                reason: "Promised on the 18th; still open.",
                prompt: "Draft an email to Sam with the Q3 deck",
              },
            ],
          },
        },
      ],
    },
  }),
}))
vi.mock("@/components/MarkdownRenderer", () => ({
  default: (props: { children: string }) => <div>{props.children}</div>,
}))
vi.mock("@/components/workflows/workflowNavigation", () => ({
  openWorkflowTarget: mocks.openWorkflowTarget,
}))

const proposal = {
  kind: "recipe_run_proposal" as const,
  status: "awaiting_confirmation",
  recipeId: "recipe-1",
  recipeName: "Triage",
  stepSummary: [],
}

describe("RecipeRunProposalCard workspace scope", () => {
  beforeEach(() => mocks.mutate.mockReset())

  it("keeps a legacy omitted KG distinguishable and fails closed", async () => {
    const parsed = parseRecipeRunProposal(proposal)
    expect(parsed?.kgId).toBeUndefined()
    render(() => <RecipeRunProposalCard proposal={parsed!} />)

    await fireEvent.click(screen.getByRole("button", { name: "Run now" }))
    expect(mocks.mutate).not.toHaveBeenCalled()
    expect(
      screen.getByText("This legacy proposal has no verified workspace.")
    ).toBeInTheDocument()
  })

  it("passes an immutable canonical company KG unchanged", async () => {
    mocks.mutate.mockResolvedValue({})
    render(() => (
      <RecipeRunProposalCard
        proposal={{ ...proposal, kgId: "app_company_group_owner" }}
      />
    ))

    await fireEvent.click(screen.getByRole("button", { name: "Run now" }))
    expect(mocks.mutate).toHaveBeenCalledWith({
      id: "recipe-1",
      kgId: "app_company_group_owner",
      context: undefined,
    })
  })
})

describe("RecipeRunProposalCard after starting", () => {
  beforeEach(() => {
    mocks.mutate.mockReset()
    mocks.openWorkflowTarget.mockReset()
  })

  it("follows the run in the chat: result, next steps, and a link to it", async () => {
    mocks.mutate.mockResolvedValue({ id: "run-7" })
    render(() => <RecipeRunProposalCard proposal={{ ...proposal, kgId: "" }} />)

    await fireEvent.click(screen.getByRole("button", { name: "Run now" }))
    expect(await screen.findByText("Run started")).toBeInTheDocument()
    expect(screen.queryByText(/Settings/)).toBeNull()
    expect(await screen.findByText(/promised Sam the Q3 deck/)).toBeTruthy()
    expect(screen.getByText("Email Sam the deck")).toBeTruthy()
    expect(screen.getByText(/Promised on the 18th; still open/)).toBeTruthy()

    await fireEvent.click(screen.getByRole("button", { name: /Open run/ }))
    expect(mocks.openWorkflowTarget).toHaveBeenCalledWith({
      recipeId: "recipe-1",
      runId: "run-7",
    })
  })

  // DITTO-1227: the card's run was never written into the stored card, so
  // after a reload "Open run" could not open it. The card sends its tool call
  // so the backend records the run against it.
  it("sends its tool call with Run now, so the stored card learns the run", async () => {
    mocks.mutate.mockResolvedValue({ id: "run-8" })
    render(() => (
      <RecipeRunProposalCard
        proposal={{ ...proposal, kgId: "" }}
        toolCallId="toolu_card_1"
      />
    ))

    await fireEvent.click(screen.getByRole("button", { name: "Run now" }))
    expect(mocks.mutate).toHaveBeenCalledWith(
      expect.objectContaining({ id: "recipe-1", toolCallId: "toolu_card_1" })
    )
  })

  it("follows a run stamped while the proposal is still mounted", async () => {
    const [runId, setRunId] = createSignal<string>()
    render(() => (
      <RecipeRunProposalCard
        proposal={{
          ...proposal,
          kgId: "",
          status: runId() ? "started" : proposal.status,
          runId: runId(),
        }}
      />
    ))
    expect(screen.getByRole("button", { name: "Run now" })).toBeInTheDocument()

    setRunId("run-from-other-surface")
    flush()

    expect(screen.queryByRole("button", { name: "Run now" })).toBeNull()
    await fireEvent.click(screen.getByRole("button", { name: "Open run" }))
    expect(mocks.openWorkflowTarget).toHaveBeenCalledWith({
      recipeId: "recipe-1",
      runId: "run-from-other-surface",
    })
  })

  it("never shows the raw error text", async () => {
    mocks.mutate.mockRejectedValue(new Error("pgx: connection refused"))
    render(() => <RecipeRunProposalCard proposal={{ ...proposal, kgId: "" }} />)

    await fireEvent.click(screen.getByRole("button", { name: "Run now" }))
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "The run didn't start."
    )
    expect(screen.queryByText(/pgx/)).toBeNull()
  })
})

describe("RecipeRunProposalCard started from the composer", () => {
  it("follows the run from the start, with no Run button to press", () => {
    mocks.mutate.mockReset()
    render(() => (
      <RecipeRunProposalCard
        proposal={{
          ...proposal,
          status: "started",
          kgId: "",
          runId: "run-7",
          stepSummary: ["1. Draft (agentic)"],
        }}
      />
    ))
    expect(screen.getByText("Triage")).toBeTruthy()
    expect(screen.queryByRole("button", { name: /Run now/ })).toBeNull()
    expect(screen.queryByText(/Draft/)).toBeNull()
    expect(screen.getByRole("button", { name: "Open run" })).toBeTruthy()
    expect(mocks.mutate).not.toHaveBeenCalled()
  })

  it("does not offer standing approval when a started legacy proposal omits kgId", () => {
    render(() => (
      <RecipeRunProposalCard
        proposal={{
          ...proposal,
          status: "started",
          kgId: undefined,
          runId: "run-legacy",
        }}
      />
    ))
    expect(screen.queryByRole("button", { name: /always approve/i })).toBeNull()
  })
})
