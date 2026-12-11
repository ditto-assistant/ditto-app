import type { Automation } from "@/api/automations"
import {
  type DecisionOutcome,
  decisionOutcome,
  type Recipe,
} from "@/api/recipes"

/**
 * What a workflow row should say about its most recent run.
 *
 * `pendingActions > 0` means the run is blocked on a human and will not
 * progress until someone acts — the state the list must shout about rather than
 * whisper.
 */
export interface WorkflowRunState {
  status: string
  lastRunAt: string | null
  pendingActions: number
  // "empty" when the last completed run found nothing; null when unknown.
  outcome: "ok" | "empty" | null
  // Why it got that outcome, when the backend recorded it (a class such as
  // "decision_no_action"); absent or null when unknown.
  outcomeReason?: string | null
}

/**
 * runStateForAutomation picks the status a scheduled workflow's row should show.
 *
 * A recipe-backed automation run is a PURE TRIGGER: it dispatches the real
 * recipe run and finishes, measured at ~25ms with status "completed". Showing
 * that row's status is why a workflow that had actually suspended for approval
 * reported "completed in milliseconds with no actions taken" — the complaint
 * that started all of this. So when the automation drives a recipe, the recipe's
 * own denormalized run state wins.
 *
 * Falls back to the automation's own status when it is NOT recipe-backed (a
 * plain agentic/script automation really does run in that row), or when the
 * backing recipe is missing from the list, or when the backend is older and
 * sends no recipe run state at all.
 */
export function runStateForAutomation(
  automation: Automation,
  recipe?: Recipe
): WorkflowRunState {
  const own: WorkflowRunState = {
    status: automation.lastRunStatus,
    lastRunAt: automation.lastRunAt ?? null,
    pendingActions: 0,
    outcome: null,
    outcomeReason: null,
  }
  if (automation.executionMode !== "recipe" || !recipe) return own
  // An older backend omits these; treat that as "no better information" and
  // keep the trigger's status rather than blanking the row.
  if (!recipe.lastRunStatus) {
    return { ...own, pendingActions: recipe.pendingActionsCount }
  }
  return {
    status: recipe.lastRunStatus,
    lastRunAt: recipe.lastRunAt ?? null,
    pendingActions: recipe.pendingActionsCount,
    outcome: recipe.lastRunOutcome ?? null,
    outcomeReason: recipe.lastRunOutcomeReason ?? null,
  }
}

/** runStateForRecipe is the same shape for a standalone (unscheduled) recipe. */
export function runStateForRecipe(recipe: Recipe): WorkflowRunState {
  return {
    status: recipe.lastRunStatus ?? "",
    lastRunAt: recipe.lastRunAt ?? null,
    pendingActions: recipe.pendingActionsCount,
    outcome: recipe.lastRunOutcome ?? null,
    outcomeReason: recipe.lastRunOutcomeReason ?? null,
  }
}

/** needsApproval reports whether a row is blocked waiting on the user. */
export function needsApproval(s: WorkflowRunState): boolean {
  return (
    s.pendingActions > 0 ||
    s.status === "awaiting_approval" ||
    s.status === "awaiting_input"
  )
}

/**
 * What the last run's decision step did, when that is why it has nothing to
 * show: no usable decision, or a decision that nothing needed doing. Neither
 * is "found nothing", so the row says which.
 */
export function lastRunDecision(s: WorkflowRunState): DecisionOutcome | null {
  return decisionOutcome({
    status: s.status,
    outcome: s.outcome,
    outcomeReason: s.outcomeReason,
  })
}

/** The last run completed but found nothing: the row says so, not "Completed". */
export function lastRunFoundNothing(s: WorkflowRunState): boolean {
  return (
    s.status === "completed" && s.outcome === "empty" && !lastRunDecision(s)
  )
}
