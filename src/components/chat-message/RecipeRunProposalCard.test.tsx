import { fireEvent, render, screen } from "@solidjs/testing-library"
import { beforeEach, describe, expect, it, vi } from "vitest"
import {
  parseRecipeRunProposal,
  RecipeRunProposalCard,
} from "./RecipeRunProposalCard"

const mocks = vi.hoisted(() => ({
  mutateAsync: vi.fn(),
  openWorkflowTarget: vi.fn(),
}))
vi.mock("@/hooks/useRecipes", () => ({
  useAnswerRecipeRun: () => ({ isPending: false, mutate: vi.fn() }),
  useRecipeRuns: () => ({ isSuccess: true, data: { runs: [] } }),
  useRunRecipeNow: () => ({ mutateAsync: mocks.mutateAsync }),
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
  beforeEach(() => mocks.mutateAsync.mockReset())

  it("keeps a legacy omitted KG distinguishable and fails closed", async () => {
    const parsed = parseRecipeRunProposal(proposal)
    expect(parsed?.kgId).toBeUndefined()
    render(() => <RecipeRunProposalCard proposal={parsed!} />)

    await fireEvent.click(screen.getByRole("button", { name: "Run now" }))
    expect(mocks.mutateAsync).not.toHaveBeenCalled()
    expect(
      screen.getByText("This legacy proposal has no verified workspace.")
    ).toBeInTheDocument()
  })

  it("passes an immutable canonical company KG unchanged", async () => {
    mocks.mutateAsync.mockResolvedValue({})
    render(() => (
      <RecipeRunProposalCard
        proposal={{ ...proposal, kgId: "app_company_group_owner" }}
      />
    ))

    await fireEvent.click(screen.getByRole("button", { name: "Run now" }))
    expect(mocks.mutateAsync).toHaveBeenCalledWith({
      id: "recipe-1",
      kgId: "app_company_group_owner",
      context: undefined,
    })
  })
})

describe("RecipeRunProposalCard after starting", () => {
  beforeEach(() => {
    mocks.mutateAsync.mockReset()
    mocks.openWorkflowTarget.mockReset()
  })

  it("follows the run in the chat: result, next steps, and a link to it", async () => {
    mocks.mutateAsync.mockResolvedValue({ id: "run-7" })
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

  it("never shows the raw error text", async () => {
    mocks.mutateAsync.mockRejectedValue(new Error("pgx: connection refused"))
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
    mocks.mutateAsync.mockReset()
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
    expect(mocks.mutateAsync).not.toHaveBeenCalled()
  })
})
