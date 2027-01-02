import type { QueryClient } from "@tanstack/solid-query"
import { getRecipe } from "@/api/recipes"
import { msg } from "@/i18n"
import { markRecipeDeleted } from "@/lib/deletedRecipes"
import { onceShown } from "@/lib/onceShown"
import { hasErrorStatus } from "@/types/errors"

export const WORKFLOW_GONE = msg(
  "This workflow was deleted, or it isn't in this account."
)

/**
 * Whether `error` means that the workflow is gone. Starting a run also answers
 * 404 when only write access was lost, so the workflow itself is asked for.
 */
export async function isWorkflowGone(
  userId: string,
  recipeId: string,
  error: unknown
): Promise<boolean> {
  if (!hasErrorStatus(error, 404)) return false
  return hasErrorStatus((await getRecipe(userId, recipeId)).err, 404)
}

/** Lets every page, list and card that shows a deleted workflow find out. */
export function forgetDeletedWorkflow(
  queryClient: QueryClient,
  userId: string,
  recipeId: string
): void {
  markRecipeDeleted(userId, recipeId)
  onceShown(() => {
    for (const queryKey of [
      ["recipe", recipeId],
      ["recipes"],
      ["automations"],
      ["workflow-status", recipeId],
    ])
      void queryClient.invalidateQueries({ queryKey })
  })
}
