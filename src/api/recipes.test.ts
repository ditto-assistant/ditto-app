import { describe, expect, it } from "vitest"
import { RecipeListResponseSchema } from "@/api/recipes"

describe("RecipeListResponseSchema", () => {
  // The list endpoint omits `steps` entirely (json:"steps,omitempty" + List
  // never attaches them), so an absent key must parse and default to [].
  it("parses a list response whose recipes omit the steps key", () => {
    const raw = {
      recipes: [
        {
          id: "8fd869e7-053c-4410-9bb1-137585b104e0",
          userId: "wyLTzCnvUiSDrzknk1o8YqAFm9C2",
          name: "samp",
          description: "ad",
          enabled: true,
          createdAt: "2026-07-02T20:47:40.072414+02:00",
          updatedAt: "2026-07-02T20:47:52.076747+02:00",
        },
      ],
    }

    const result = RecipeListResponseSchema.safeParse(raw)
    expect(result.success).toBe(true)
    if (result.success) {
      expect(result.data.recipes[0].steps).toEqual([])
      // status is absent on older responses — defaults to active.
      expect(result.data.recipes[0].status).toBe("active")
    }
  })

  it("defaults a null recipes array to []", () => {
    const result = RecipeListResponseSchema.safeParse({ recipes: null })
    expect(result.success).toBe(true)
    if (result.success) expect(result.data.recipes).toEqual([])
  })
})
