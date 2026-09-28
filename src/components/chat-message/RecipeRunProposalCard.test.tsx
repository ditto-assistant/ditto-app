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
  useRunRecipeNow: () => ({ mutateAsync: mocks.mutateAsync }),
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

  it("confirms once and links to the live run", async () => {
    mocks.mutateAsync.mockResolvedValue({ id: "run-7" })
    render(() => <RecipeRunProposalCard proposal={{ ...proposal, kgId: "" }} />)

    await fireEvent.click(screen.getByRole("button", { name: "Run now" }))
    expect(await screen.findByText("Run started")).toBeInTheDocument()
    expect(screen.queryByText(/Settings/)).toBeNull()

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
