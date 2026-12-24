import { describe, expect, it, vi } from "vitest"
import { RecipeListResponseSchema, RecipeSchema } from "@/api/recipes"
import { fetchDittoAPI } from "./mockFetchDittoAPI"
import { handleMockRecipes } from "./mockRecipes"

describe("simulator workflow persistence", () => {
  it("keeps a deleted seed deleted after another request and module reload", async () => {
    const path = "/api/v2/users/sim-recipe-delete-test/recipes"
    const list = handleMockRecipes(path, {})!
    const { recipes } = RecipeListResponseSchema.parse(list.body)
    expect(recipes).toHaveLength(1)
    expect(
      handleMockRecipes(`${path}/${recipes[0].id}`, { method: "DELETE" })
        ?.status
    ).toBe(200)
    expect(handleMockRecipes(path, {})?.body).toEqual({ recipes: [] })
    vi.resetModules()
    const reloaded = await import("./mockRecipes")
    expect(reloaded.handleMockRecipes(path, {})?.body).toEqual({ recipes: [] })
  })
  it("reopens the latest draft through list and detail without duplicating it", async () => {
    const path = "/api/v2/users/sim-recipe-test/recipes"
    const spec = {
      name: "Audit draft",
      status: "draft",
      steps: [{ name: "Review", kind: "agentic", goal: "First edit" }],
    }
    const created = await fetchDittoAPI(path, RecipeSchema, {
      method: "POST",
      body: spec,
    })
    expect(created.err).toBeFalsy()
    const id = created.ok!.id
    const updated = await fetchDittoAPI(`${path}/${id}`, RecipeSchema, {
      method: "PATCH",
      body: {
        ...spec,
        steps: [{ ...spec.steps[0], goal: "Final edit before leaving" }],
      },
    })
    expect(updated.ok?.id).toBe(id)
    const list = await fetchDittoAPI(path, RecipeListResponseSchema)
    expect(list.ok?.recipes.filter((recipe) => recipe.id === id)).toHaveLength(
      1
    )
    const detail = await fetchDittoAPI(`${path}/${id}`, RecipeSchema)
    expect(detail.ok?.steps[0].goal).toBe("Final edit before leaving")
    expect(detail.ok?.status).toBe("draft")
    const otherUser = await fetchDittoAPI(
      `/api/v2/users/other-user/recipes/${id}`,
      RecipeSchema
    )
    expect(otherUser.err).toBeTruthy()
    const promoted = await fetchDittoAPI(`${path}/${id}`, RecipeSchema, {
      method: "PATCH",
      body: { ...spec, status: "active" },
    })
    expect(promoted.ok?.status).toBe("active")
  })

  it("hides archived recipes by default and restores them via /archive", async () => {
    const path = "/api/v2/users/sim-recipe-archive-test/recipes"
    const initial = await fetchDittoAPI(path, RecipeListResponseSchema)
    const id = initial.ok!.recipes[0].id

    const otherUserAttempt = await fetchDittoAPI(
      `/api/v2/users/other-user/recipes/${id}/archive`,
      RecipeSchema,
      { method: "POST", body: { archived: true } }
    )
    expect(otherUserAttempt.err).toBeTruthy()
    const stillActive = await fetchDittoAPI(path, RecipeListResponseSchema)
    expect(
      stillActive.ok?.recipes.find((r) => r.id === id)?.archivedAt
    ).toBeUndefined()
    expect(stillActive.ok?.recipes.find((r) => r.id === id)?.enabled).toBe(true)

    const archived = await fetchDittoAPI(
      `${path}/${id}/archive`,
      RecipeSchema,
      {
        method: "POST",
        body: { archived: true },
      }
    )
    expect(archived.ok?.archivedAt).toBeTruthy()
    expect(archived.ok?.enabled).toBe(false)

    const activeOnly = await fetchDittoAPI(path, RecipeListResponseSchema)
    expect(activeOnly.ok?.recipes.some((r) => r.id === id)).toBe(false)

    const withArchived = await fetchDittoAPI(
      `${path}?include_archived=true`,
      RecipeListResponseSchema
    )
    expect(
      withArchived.ok?.recipes.find((r) => r.id === id)?.archivedAt
    ).toBeTruthy()

    const restored = await fetchDittoAPI(
      `${path}/${id}/archive`,
      RecipeSchema,
      {
        method: "POST",
        body: { archived: false },
      }
    )
    expect(restored.ok?.archivedAt).toBeUndefined()

    const afterRestore = await fetchDittoAPI(path, RecipeListResponseSchema)
    expect(afterRestore.ok?.recipes.some((r) => r.id === id)).toBe(true)
  })
})
