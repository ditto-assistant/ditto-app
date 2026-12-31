import type { Automation } from "@/api/automations"
import type { Recipe } from "@/api/recipes"

/**
 * A row in the unified Workflows list. A "workflow" is a one-time or scheduled
 * unit of work; under the hood it is still either an automation (a trigger around
 * an agentic goal / Code Mode script / recipe) or a standalone recipe (a
 * run-on-demand multi-step graph). The kind determines which detail/run/form
 * components the surface dispatches to.
 */
export type WorkflowRow =
  | {
      kind: "automation"
      id: string
      updatedAt: string
      automation: Automation
      // The recipe this scheduled workflow drives, when it is multi-step. The
      // automation row is only a TRIGGER — its own lastRunStatus is the ~25ms
      // dispatch, which reads "completed" even while the real run is still
      // executing or parked for approval. Carry the recipe so the row can show
      // what actually happened.
      recipe?: Recipe
    }
  | { kind: "recipe"; id: string; updatedAt: string; recipe: Recipe }

/** A declared input signature must be collected before a workflow can run. */
export function recipeNeedsInputs(
  recipe: Pick<Recipe, "inputSchema">
): boolean {
  return recipe.inputSchema.length > 0
}

export function dispatchRecipeRun(
  recipe: Pick<Recipe, "id" | "inputSchema" | "runsInChat">,
  actions: { run: (id: string) => void; collectInputs: (id: string) => void }
): void {
  // A guide starts a chat: there is no form to fill in first.
  const action =
    !recipe.runsInChat && recipeNeedsInputs(recipe)
      ? actions.collectInputs
      : actions.run
  action(recipe.id)
}

/**
 * buildWorkflowRows merges automations + recipes into one deduplicated list.
 *
 * A scheduled multi-step workflow is an automation with executionMode:"recipe"
 * pointing at a recipe via recipeId — it must appear EXACTLY ONCE (as the
 * automation, which owns the schedule), never also as its underlying recipe.
 * A recipe referenced by no automation is a run-on-demand (one-time) multi-step
 * workflow and appears on its own.
 *
 * Dedup keys on recipeId across ALL automations, drafts included, so a recipe
 * wired to a not-yet-active scheduled workflow still doesn't double-list. Result
 * is sorted newest-updated first for a stable merged order.
 */
export function buildWorkflowRows(
  automations: Automation[],
  recipes: Recipe[]
): WorkflowRow[] {
  const referencedRecipeIds = new Set(
    automations
      .filter((a) => a.executionMode === "recipe" && a.recipeId)
      .map((a) => a.recipeId)
  )
  const byRecipeId = new Map(recipes.map((r) => [r.id, r]))
  const rows: WorkflowRow[] = [
    ...automations.map((a) => ({
      kind: "automation" as const,
      id: a.id,
      updatedAt: a.updatedAt,
      automation: a,
      recipe:
        a.executionMode === "recipe" && a.recipeId
          ? byRecipeId.get(a.recipeId)
          : undefined,
    })),
    ...recipes
      .filter((r) => !referencedRecipeIds.has(r.id))
      .map((r) => ({
        kind: "recipe" as const,
        id: r.id,
        updatedAt: r.updatedAt,
        recipe: r,
      })),
  ]
  return rows.sort((x, y) => Date.parse(y.updatedAt) - Date.parse(x.updatedAt))
}
