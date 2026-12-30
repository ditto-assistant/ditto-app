import type { Automation } from "@/api/automations"
import type { Recipe } from "@/api/recipes"

/**
 * The schedules that run one saved workflow. Recipes are actor-global, so a
 * linked schedule can sit in the personal main scope or in the active
 * workspace; both are read and each schedule counts once. Undefined until the
 * main scope has loaded, because an empty list then could hide a schedule.
 */
export function recipeSchedules(
  recipeId: string | null | undefined,
  main: readonly Automation[] | undefined,
  active: readonly Automation[] | undefined
): Automation[] | undefined {
  if (!recipeId || main === undefined) return undefined
  const byId = new Map<string, Automation>()
  for (const a of [...main, ...(active ?? [])]) {
    if (a.executionMode === "recipe" && a.recipeId === recipeId)
      byId.set(a.id, a)
  }
  return [...byId.values()]
}

/**
 * True when deleting this schedule must leave its workflow alone: another
 * schedule runs the same workflow, or this is an unfinished draft of a
 * schedule for a workflow that is already saved.
 */
export function keepsWorkflow(
  automation: Pick<Automation, "status" | "recipeId">,
  recipe: Pick<Recipe, "status"> | undefined,
  schedules: readonly Automation[] | undefined
): boolean {
  if (!automation.recipeId) return false
  if (schedules && schedules.length > 1) return true
  return automation.status === "draft" && recipe?.status !== "draft"
}
