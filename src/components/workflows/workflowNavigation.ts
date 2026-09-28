import { createSignal } from "solid-js"
import { requestAI } from "@/hooks/useHomeScreen"
import { runAfterSurfaceLeave } from "@/lib/surfaceLeaveGuard"

/**
 * A place inside the Workflows page that a surface outside it wants opened: a
 * workflow's page, or one of its runs.
 *
 * `recipeId` + `runId` opens a multi-step run (RecipeRunDetail needs both, see
 * WorkflowsSurface.openRecipeRun); `automationId` + `runId` opens a scheduled
 * workflow's run, which follows through to the multi-step run it dispatched.
 */
export interface WorkflowTarget {
  recipeId?: string
  automationId?: string
  runId?: string
}

// Parked in a signal rather than written to the URL, mirroring requestThread:
// the chat cards that call this render outside WorkflowsSurface (and in tests,
// outside any router), and the surface owns its own ?r=/?a=/?run= params.
const [pendingTarget, setPendingTarget] = createSignal<WorkflowTarget | null>(
  null
)

/** Open Customize → Workflows at `target`. */
export function openWorkflowTarget(target: WorkflowTarget): void {
  // Park the target only once leaving is approved: if an unsaved-changes
  // guard declines, a parked target would fire the next time Workflows opens.
  runAfterSurfaceLeave(() => {
    setPendingTarget({ ...target })
    requestAI("workflows")
  })
}

/** The target waiting to be applied, for WorkflowsSurface to consume. */
export const pendingWorkflowTarget = pendingTarget

/** Take the pending target (once). */
export function consumeWorkflowTarget(): WorkflowTarget | null {
  const target = pendingTarget()
  if (target) setPendingTarget(null)
  return target
}
