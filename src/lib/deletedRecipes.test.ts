import { beforeEach, describe, expect, it } from "vitest"
import {
  __resetDeletedRecipes,
  clearRecipeDeleted,
  isRecipeDeleted,
  markRecipeDeleted,
} from "./deletedRecipes"

describe("deletedRecipes", () => {
  beforeEach(() => {
    __resetDeletedRecipes()
  })

  it("scopes deletion markers by user and clears on request", () => {
    markRecipeDeleted("u1", "r1")
    expect(isRecipeDeleted("u1", "r1")).toBe(true)
    expect(isRecipeDeleted("u2", "r1")).toBe(false)
    clearRecipeDeleted("u1", "r1")
    expect(isRecipeDeleted("u1", "r1")).toBe(false)
  })

  it("refreshes eviction recency when an already-deleted recipe is marked again", () => {
    markRecipeDeleted("u1", "r-oldest-refreshed")
    for (let i = 0; i < 499; i++) {
      markRecipeDeleted("u1", `r-${i}`)
    }
    // Re-marking moves it to the most-recent position before the next eviction.
    markRecipeDeleted("u1", "r-oldest-refreshed")
    markRecipeDeleted("u1", "r-overflow")

    expect(isRecipeDeleted("u1", "r-oldest-refreshed")).toBe(true)
    expect(isRecipeDeleted("u1", "r-0")).toBe(false)
    expect(isRecipeDeleted("u1", "r-overflow")).toBe(true)
  })
})
