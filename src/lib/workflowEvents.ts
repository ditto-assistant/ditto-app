import { track } from "@/lib/analytics"

/**
 * Where a workflow draft was started. The same values go to the backend as
 * `entry` on synthesize-from-thread, a recommendation's /draft and
 * POST/PUT /recipes (backend §10.7), so the client and server funnels line up.
 */
export type WorkflowEntry =
  | "chip"
  | "details_row"
  | "chat_menu"
  | "recommendation"
  | "starter"

/** The entries synthesize-from-thread accepts. */
export type ChatWorkflowEntry = Extract<
  WorkflowEntry,
  "chip" | "details_row" | "chat_menu"
>

/** The entries a recommendation's /draft accepts. */
export type RecommendationEntry = Extract<
  WorkflowEntry,
  "recommendation" | "starter"
>

type WorkflowEvent =
  | { action: "chip_seen" }
  | { action: "draft_started"; entry: WorkflowEntry }
  | {
      action: "draft_failed"
      entry: WorkflowEntry
      reason: "error" | "empty" | "timeout" | "cancelled"
    }
  | { action: "try_started" }
  | {
      action: "try_result"
      verdict: "passed" | "partial" | "failed" | "error" | "limit" | "timeout"
      repair_offered?: boolean
    }
  | { action: "repair_used" }
  | { action: "repair_undone" }
  | {
      action: "workflow_created"
      entry: WorkflowEntry | "manual"
      scheduled: boolean
    }

/**
 * Client events for conversation → workflow, through the app's one analytics
 * helper, as `workflows` with an `action` (the convention `threads` /
 * `recipes` already use). Aggregate properties only: never an id or a name.
 */
export function trackWorkflow(event: WorkflowEvent): void {
  const { action, ...props } = event
  track("workflows", { action, ...props })
}
