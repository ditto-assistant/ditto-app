import { fireEvent, render, screen } from "@solidjs/testing-library"
import { beforeEach, describe, expect, it, vi } from "vitest"
import {
  parseRecipeRunProposal,
  RecipeRunProposalCard,
} from "./RecipeRunProposalCard"

const mocks = vi.hoisted(() => ({ mutateAsync: vi.fn() }))
vi.mock("@/hooks/useRecipes", () => ({
  useRunRecipeNow: () => ({ mutateAsync: mocks.mutateAsync }),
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
