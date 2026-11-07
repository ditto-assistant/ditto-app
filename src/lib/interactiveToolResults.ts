import { findStructuredOutputRecord } from "@/lib/structuredToolOutput"

/**
 * Tool-result kinds the chat renders as an interactive card (an approval, a
 * proposal, a workflow control). Shared by MessagePartsRenderer, which draws
 * them, and the agent activity note, which must not fold one away while it
 * still waits on the person.
 */
export const INTERACTIVE_TOOL_RESULT_KINDS: ReadonlySet<string> = new Set([
  "artifact_delete_proposal",
  "automation_proposal",
  "browser_action_proposal",
  "composio_action_proposal",
  "feedback_followup_proposal",
  "feedback_proposal",
  "job_approval_proposal",
  "recipe_proposal",
  "recipe_run_proposal",
  "recipe_update_proposal",
  "settings_proposal",
  "ui_action",
  "tool_approval_proposal",
  "workflow_action_proposal",
  "workflow_approval_proposal",
  "workflow_card",
  "workflow_guide",
  "workflow_template_list",
])

export const getInteractiveToolResultRecord = (
  value: unknown
): Record<string, unknown> | null =>
  findStructuredOutputRecord(value, (record) => {
    const kind = record.kind
    return typeof kind === "string" && INTERACTIVE_TOOL_RESULT_KINDS.has(kind)
  })

/** Statuses after which a card no longer asks the person for anything. */
const SETTLED_STATUSES: ReadonlySet<string> = new Set([
  "applied",
  "approved",
  "cancelled",
  "canceled",
  "completed",
  "declined",
  "delivered",
  "denied",
  "dismissed",
  "done",
  "executed",
  "expired",
  "failed",
  "rejected",
  "resolved",
  "succeeded",
])

/**
 * Whether a tool result is an interactive card that may still need the
 * person: any interactive kind whose recorded status is absent or not
 * settled. Unknown status reads as unresolved, so the card stays visible.
 */
export const isUnresolvedInteractiveResult = (output: unknown): boolean => {
  const record = getInteractiveToolResultRecord(output)
  if (!record) return false
  const status = record.status
  return !(typeof status === "string" && SETTLED_STATUSES.has(status))
}
