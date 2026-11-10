import { createSignal, flush } from "solid-js"
import { requestSettings } from "@/hooks/useHomeScreen"
import { runAfterSurfaceLeave } from "@/lib/surfaceLeaveGuard"
import type { PendingWorkflowDraft } from "./workflowDraft"

/**
 * A place inside the Workflows page that a surface outside it wants opened: a
 * workflow's page, one of its runs, or the editor on a drafted workflow.
 *
 * `recipeId` + `runId` opens a multi-step run (RecipeRunDetail needs both, see
 * WorkflowsSurface.openRecipeRun); `automationId` + `runId` opens a scheduled
 * workflow's run, which follows through to the multi-step run it dispatched.
 * `draft` opens the editor on a new, unsaved workflow ("Save as workflow" in
 * chat); the other fields are ignored then. `recommendationId` opens the list
 * with that suggested workflow brought into view (the chat home's starter).
 * `fixRecipeId` opens that workflow's editor asking what should change,
 * prefilled for a run that found nothing ("Fix it").
 */
export interface WorkflowTarget {
  recipeId?: string
  automationId?: string
  runId?: string
  draft?: PendingWorkflowDraft
  // A draft workflow already kept, to open in the editor (the link in a
  // "draft ready" notification).
  draftRecipeId?: string
  recommendationId?: string
  // The suggested workflow was reached from the chat home's starter prompt,
  // so a draft made from it now records that as where it started.
  fromStarter?: boolean
  fixRecipeId?: string
}

// Parked in a signal rather than written to the URL, mirroring requestThread:
// the chat cards that call this render outside WorkflowsSurface (and in tests,
// outside any router), and the surface owns its own ?r=/?a=/?run= params.
const [pendingTarget, setPendingTarget] = createSignal<WorkflowTarget | null>(
  null
)

/** Open Settings → Workflows at `target`. */
export function openWorkflowTarget(target: WorkflowTarget): void {
  // Park the target only once leaving is approved: if an unsaved-changes
  // guard declines, a parked target would fire the next time Workflows opens.
  runAfterSurfaceLeave(() => {
    setPendingTarget({ ...target })
    requestSettings("workflows")
  })
}

/** The target waiting to be applied, for WorkflowsSurface to consume. */
export const pendingWorkflowTarget = pendingTarget

/** Take the pending target (once). */
export function consumeWorkflowTarget(): WorkflowTarget | null {
  flush()
  const target = pendingTarget()
  if (target) setPendingTarget(null)
  return target
}

/**
 * Whether a link is to this app. Scheme and host, not `origin`: in the native
 * app the page is served from a custom scheme (capacitor://localhost), where
 * a parsed URL's origin reads "null" while the page's own does not.
 */
const linksHere = (target: URL): boolean =>
  target.protocol === window.location.protocol &&
  target.host === window.location.host

/**
 * Every path that opens Workflows. The backend writes /ai/workflows (and once
 * wrote /settings/recipes); Workflows is a Settings page now (DITTO-2472), so
 * its own URL and the /customize alias count too.
 */
const WORKFLOWS_PATHS = new Set([
  "/settings/workflows",
  "/settings/recipes",
  "/ai/workflows",
  "/customize/workflows",
])

/**
 * The run a workflow link points at (the backend's workflowRunHref:
 * /settings/recipes?r=<workflow>&run=<run>, or the same under any Workflows
 * path), when the link is to this app; undefined for any other link.
 */
export function workflowRunFromHref(
  target: URL
): { recipeId: string; runId: string } | undefined {
  if (!linksHere(target) || !WORKFLOWS_PATHS.has(target.pathname))
    return undefined
  const recipeId = target.searchParams.get("r")
  const runId = target.searchParams.get("run")
  return recipeId && runId ? { recipeId, runId } : undefined
}

/**
 * The draft a "workflow draft ready" link points at
 * (/ai/workflows?draft=<id>, see the backend's workflowDraftHref), when the
 * link is to this app; undefined for any other link.
 */
export function workflowDraftFromHref(target: URL): string | undefined {
  if (!linksHere(target) || !WORKFLOWS_PATHS.has(target.pathname))
    return undefined
  return target.searchParams.get("draft") || undefined
}
