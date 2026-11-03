import { describe, expect, it } from "vitest"
import type { Automation } from "@/api/automations"
import type { Recipe } from "@/api/recipes"
import { buildWorkflowRows } from "./workflowRow"
import { searchWorkflowRows } from "./workflowSearch"

const auto = (p: Partial<Automation>): Automation =>
  ({
    id: "a1",
    name: "Auto",
    status: "active",
    executionMode: "agentic",
    recipeId: "",
    updatedAt: "2026-07-20T00:00:00Z",
    ...p,
  }) as Automation

const recipe = (p: Partial<Recipe>): Recipe =>
  ({
    id: "r1",
    name: "Recipe",
    status: "active",
    updatedAt: "2026-07-20T00:00:00Z",
    steps: [],
    ...p,
  }) as Recipe

describe("searchWorkflowRows", () => {
  it("matches workflow names case-insensitively and opens each kind", () => {
    const rows = buildWorkflowRows(
      [auto({ id: "a1", name: "Weekly Invoice digest" })],
      [recipe({ id: "r1", name: "Invoice triage" })]
    )
    const results = searchWorkflowRows(rows, "  invoice ")
    expect(results.map((r) => r.name)).toEqual([
      "Invoice triage",
      "Weekly Invoice digest",
    ])
    expect(results[0].target).toEqual({ recipeId: "r1" })
    expect(results[1].target).toEqual({ automationId: "a1" })
  })

  it("lists a scheduled multi-step workflow once, as its schedule", () => {
    const rows = buildWorkflowRows(
      [
        auto({
          id: "a1",
          name: "Lead sync",
          executionMode: "recipe",
          recipeId: "r1",
        }),
      ],
      [recipe({ id: "r1", name: "Lead sync" })]
    )
    expect(searchWorkflowRows(rows, "lead")).toEqual([
      expect.objectContaining({ target: { automationId: "a1" } }),
    ])
  })

  it("puts name-prefix matches first, keeping newest-first within each group", () => {
    const rows = buildWorkflowRows(
      [],
      [
        recipe({
          id: "old-prefix",
          name: "Report old",
          updatedAt: "2026-01-01T00:00:00Z",
        }),
        recipe({
          id: "new-mid",
          name: "Daily report",
          updatedAt: "2026-03-01T00:00:00Z",
        }),
        recipe({
          id: "new-prefix",
          name: "Report new",
          updatedAt: "2026-02-01T00:00:00Z",
        }),
      ]
    )
    expect(searchWorkflowRows(rows, "report").map((r) => r.target)).toEqual([
      { recipeId: "new-prefix" },
      { recipeId: "old-prefix" },
      { recipeId: "new-mid" },
    ])
  })

  it("opens a kept draft in the editor and skips page-less or unnamed drafts", () => {
    const rows = buildWorkflowRows(
      [auto({ id: "a-draft", name: "Plan draft", status: "draft" })],
      [
        recipe({ id: "r-draft", name: "Plan draft", status: "draft" }),
        recipe({ id: "r-blank", name: "  ", status: "draft" }),
      ]
    )
    expect(searchWorkflowRows(rows, "plan")).toEqual([
      expect.objectContaining({
        draft: true,
        target: { draftRecipeId: "r-draft" },
      }),
    ])
  })

  it("returns nothing for an empty term or a miss", () => {
    const rows = buildWorkflowRows([], [recipe({ name: "Invoice triage" })])
    expect(searchWorkflowRows(rows, "   ")).toEqual([])
    expect(searchWorkflowRows(rows, "payroll")).toEqual([])
  })
})
