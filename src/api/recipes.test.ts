import { beforeEach, describe, expect, it, vi } from "vitest"
import { RecipeRunSchema, runRecipeNow } from "./recipes"

const mockFetchDittoAPI = vi.fn()
vi.mock("@/lib/fetchDittoAPI", () => ({
  fetchDittoAPI: (...args: unknown[]) => mockFetchDittoAPI(...args),
}))

describe("runRecipeNow", () => {
  beforeEach(() => mockFetchDittoAPI.mockReset())

  it("pins a company run to the proposal graph", async () => {
    mockFetchDittoAPI.mockResolvedValue({ ok: undefined })
    await runRecipeNow("member", "recipe-1", "app_company_owner", {
      topic: "launch",
    })

    expect(mockFetchDittoAPI).toHaveBeenCalledOnce()
    expect(mockFetchDittoAPI.mock.calls[0][0]).toBe(
      "/api/v2/users/member/recipes/recipe-1/run-now?kg=app_company_owner"
    )
    expect(mockFetchDittoAPI.mock.calls[0][2]).toEqual({
      method: "POST",
      body: { context: { topic: "launch" } },
    })
  })

  it("sends the explicit empty sentinel for Personal Main", async () => {
    mockFetchDittoAPI.mockResolvedValue({ ok: undefined })
    await runRecipeNow("member", "recipe-1", "")
    expect(mockFetchDittoAPI.mock.calls[0][0]).toBe(
      "/api/v2/users/member/recipes/recipe-1/run-now?kg="
    )
  })
})

describe("RecipeRunSchema", () => {
  it("preserves canonical company scope and safely defaults legacy runs", () => {
    const base = {
      id: "run-1",
      recipeId: "recipe-1",
      userId: "member",
      status: "pending" as const,
      trigger: "manual" as const,
      createdAt: "2026-07-21T00:00:00Z",
    }
    expect(
      RecipeRunSchema.parse({ ...base, kgId: "app_company_owner" }).kgId
    ).toBe("app_company_owner")
    expect(RecipeRunSchema.parse(base).kgId).toBe("")
  })
})
