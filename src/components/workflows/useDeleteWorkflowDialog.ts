import type { Automation } from "@/api/automations"
import type { Recipe } from "@/api/recipes"
import { useDeleteAutomation } from "@/hooks/useAutomations"
import { useConfirmationDialog } from "@/hooks/useConfirmationDialog"
import { useDeleteScheduledWorkflow } from "@/hooks/useRecipes"
import { msg, useT } from "@/i18n"
import { deleteWorkflowText } from "./deleteWorkflowText"
import { keepsWorkflow } from "./recipeSchedules"

/** Ask, then delete a scheduled workflow, from its list row or its own page. */
export function useDeleteWorkflowDialog() {
  const t = useT()
  const { showConfirmationDialog } = useConfirmationDialog()
  const deleteSchedule = useDeleteAutomation()
  const deleteWorkflow = useDeleteScheduledWorkflow()

  return (
    target: {
      automation: Automation
      recipe: Recipe | undefined
      /** Every schedule of the same workflow; undefined while unknown. */
      schedules: readonly Automation[] | undefined
    },
    // Runs the delete, then whatever follows it (focus, leaving the page).
    run: (remove: () => Promise<unknown>) => unknown
  ) => {
    const { id, name, status, executionMode } = target.automation
    const recipeId =
      executionMode === "recipe" ? target.automation.recipeId : ""
    const scheduleOnly =
      !!recipeId &&
      keepsWorkflow(target.automation, target.recipe, target.schedules)
    const remove = async () =>
      scheduleOnly
        ? deleteSchedule.mutate(id)
        : deleteWorkflow.mutate({
            automationId: id,
            recipeId: recipeId || undefined,
          })

    if (scheduleOnly && status !== "draft") {
      showConfirmationDialog({
        title: t(msg("Remove schedule")),
        content: t(
          msg(
            'Remove this schedule from "{{name}}"? The workflow and its other schedules stay.'
          ),
          { name }
        ),
        confirmLabel: t(msg("Remove")),
        variant: "destructive",
        onConfirm: () => run(remove),
      })
      return
    }
    showConfirmationDialog({
      title: t(msg("Delete workflow")),
      content:
        status === "draft"
          ? t(msg("Delete {{label}}?"), { label: t(msg("this draft")) })
          : deleteWorkflowText(t, name, !recipeId || target.schedules ? 1 : 2),
      confirmLabel: t(msg("Delete")),
      variant: "destructive",
      onConfirm: () => run(remove),
    })
  }
}
