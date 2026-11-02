/**
 * A workflow is modeled as a step flow (a recipe) plus an OPTIONAL schedule (an
 * automation that triggers it). The single-page editor doesn't expose those
 * primitives, but saving one has to reconcile them against whatever already
 * backs the workflow being edited. This pure helper decides which operations to
 * run so the editor's save stays simple and the decision is unit-tested (getting
 * it wrong means orphaned recipes or a stranded schedule).
 */
export interface WorkflowBacking {
  // The automation (schedule/trigger) currently backing this workflow, if any.
  automationId?: string
  // The recipe (steps) currently backing this workflow, if any. Absent for a
  // brand-new workflow AND for an existing SIMPLE automation (agentic/script)
  // that has never had a step flow — both need a recipe created.
  recipeId?: string
}

export interface WorkflowSavePlan {
  recipe: "create" | "update"
  automation: "create" | "update" | "delete" | "none"
}

/**
 * planWorkflowSave decides the operations for saving a workflow with the given
 * backing and whether it should be scheduled.
 *
 * - The steps always live in a recipe: update the existing one, else create it.
 * - Scheduling: keep/point an automation when scheduled; drop it when the user
 *   switches to run-on-demand; do nothing when there was none.
 */
export function planWorkflowSave(
  existing: WorkflowBacking,
  scheduled: boolean
): WorkflowSavePlan {
  const recipe: WorkflowSavePlan["recipe"] = existing.recipeId
    ? "update"
    : "create"
  let automation: WorkflowSavePlan["automation"]
  if (scheduled) {
    automation = existing.automationId ? "update" : "create"
  } else {
    automation = existing.automationId ? "delete" : "none"
  }
  return { recipe, automation }
}
