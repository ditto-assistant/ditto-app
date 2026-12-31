import { describe, expect, it } from "vitest"
import type { Automation } from "@/api/automations"
import type { Recipe } from "@/api/recipes"
import {
  buildWorkflowRows,
  dispatchRecipeRun,
  recipeNeedsInputs,
} from "./workflowRow"

// Minimal factories — the dedup logic only reads id/updatedAt/status/
// executionMode/recipeId, so partials cast to the full type keep tests focused.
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

describe("buildWorkflowRows", () => {
  it("lists an agentic automation as an automation row", () => {
    const rows = buildWorkflowRows([auto({ id: "a1" })], [])
    expect(rows).toHaveLength(1)
    expect(rows[0]).toMatchObject({ kind: "automation", id: "a1" })
  })

  it("lists a standalone recipe as a recipe row", () => {
    const rows = buildWorkflowRows([], [recipe({ id: "r1" })])
    expect(rows).toHaveLength(1)
    expect(rows[0]).toMatchObject({ kind: "recipe", id: "r1" })
  })

  it("dedups a scheduled recipe: shows the automation ONCE, not its recipe", () => {
    const rows = buildWorkflowRows(
      [auto({ id: "a1", executionMode: "recipe", recipeId: "r1" })],
      [recipe({ id: "r1" })]
    )
    expect(rows).toHaveLength(1)
    expect(rows[0]).toMatchObject({ kind: "automation", id: "a1" })
    expect(rows.some((row) => row.kind === "recipe")).toBe(false)
  })

  it("dedups even when the referencing automation is a DRAFT", () => {
    const rows = buildWorkflowRows(
      [
        auto({
          id: "a1",
          status: "draft",
          executionMode: "recipe",
          recipeId: "r1",
        }),
      ],
      [recipe({ id: "r1" })]
    )
    expect(rows).toHaveLength(1)
    expect(rows[0].kind).toBe("automation")
  })

  it("keeps an unreferenced recipe alongside a recipe-mode automation for a different recipe", () => {
    const rows = buildWorkflowRows(
      [auto({ id: "a1", executionMode: "recipe", recipeId: "r1" })],
      [recipe({ id: "r1" }), recipe({ id: "r2" })]
    )
    expect(rows).toHaveLength(2)
    expect(rows.find((r) => r.kind === "recipe")?.id).toBe("r2")
  })

  it("sorts newest-updated first", () => {
    const rows = buildWorkflowRows(
      [auto({ id: "a1", updatedAt: "2026-07-01T00:00:00Z" })],
      [recipe({ id: "r1", updatedAt: "2026-07-19T00:00:00Z" })]
    )
    expect(rows.map((r) => r.id)).toEqual(["r1", "a1"])
  })
})

describe("recipeNeedsInputs", () => {
  it("routes workflows with a declared signature through the input form", () => {
    expect(
      recipeNeedsInputs({
        inputSchema: [
          {
            name: "recipient_name",
            type: "string",
            required: true,
            description: "Recipient name",
          },
        ],
      })
    ).toBe(true)
  })

  it("keeps one-click run for workflows without inputs", () => {
    expect(recipeNeedsInputs({ inputSchema: [] })).toBe(false)
  })
})

describe("dispatchRecipeRun", () => {
  it("opens input collection instead of dispatching an incomplete run", () => {
    const calls: string[] = []
    dispatchRecipeRun(
      {
        id: "nda",
        inputSchema: [
          {
            name: "recipient_name",
            type: "string",
            required: true,
            description: "Recipient name",
          },
        ],
      },
      {
        run: (id) => calls.push(`run:${id}`),
        collectInputs: (id) => calls.push(`inputs:${id}`),
      }
    )
    expect(calls).toEqual(["inputs:nda"])
  })

  it("starts a guide's chat even when it declares inputs", () => {
    const calls: string[] = []
    dispatchRecipeRun(
      {
        id: "guide",
        runsInChat: true,
        inputSchema: [
          { name: "topic", type: "string", required: true, description: "" },
        ],
      },
      {
        run: (id) => calls.push(`run:${id}`),
        collectInputs: (id) => calls.push(`inputs:${id}`),
      }
    )
    expect(calls).toEqual(["run:guide"])
  })
})

describe("buildWorkflowRows — backing recipe", () => {
  // The automation row is only the ~25ms trigger; without its recipe attached
  // the list can only show that trigger's "completed".
  it("attaches the recipe a scheduled workflow drives", () => {
    const rows = buildWorkflowRows(
      [auto({ id: "a1", executionMode: "recipe", recipeId: "r1" })],
      [recipe({ id: "r1", lastRunStatus: "awaiting_approval" })]
    )
    expect(rows).toHaveLength(1)
    const row = rows[0] as { kind: string; recipe?: { id: string } }
    expect(row.kind).toBe("automation")
    expect(row.recipe?.id).toBe("r1")
  })

  it("leaves a non-recipe automation without one", () => {
    const rows = buildWorkflowRows([auto({ id: "a1" })], [])
    expect((rows[0] as { recipe?: unknown }).recipe).toBeUndefined()
  })

  // A dangling recipeId must not throw or fabricate a row.
  it("tolerates a recipeId with no matching recipe", () => {
    const rows = buildWorkflowRows(
      [auto({ id: "a1", executionMode: "recipe", recipeId: "missing" })],
      []
    )
    expect(rows).toHaveLength(1)
    expect((rows[0] as { recipe?: unknown }).recipe).toBeUndefined()
  })
})
