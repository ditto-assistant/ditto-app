import type { Memory } from "@/types/memory"

// Older notifications link to the owner thread even when the run is known.
export function workflowCompletionHref(row: {
  kind?: string
  type?: string
  resourceId?: string
  metadata?: Record<string, unknown>
}) {
  if ((row.kind || row.type) !== "workflow_run_finished") return
  const { recipeId, automationId, runId } = row.metadata ?? {}
  const run = row.resourceId || runId
  const id = recipeId || automationId
  if (typeof id !== "string" || !id || typeof run !== "string" || !run) return
  return `/settings/workflows?${recipeId ? "r" : "a"}=${encodeURIComponent(id)}&run=${encodeURIComponent(run)}`
}

// Until backend PR 6374 (merged 2026-12-18), every completed run posted a report
// to chat. Since then only workflows with a chosen delivery setting do, such as
// "Never wake (post report only)", and those reports must show. Both kinds have
// the same text, so the date is what tells them apart. The cutoff leaves a few
// hours for that change to go live.
const RECEIPTS_CHOSEN_SINCE = Date.parse("2026-12-19T00:00:00Z")

// Legacy recipe reports are one-sided saves without structured run metadata.
// Match only the generated completion heading and trailing run link.
export function isWorkflowReceipt(message: Memory) {
  if (
    !(new Date(message.timestamp).getTime() < RECEIPTS_CHOSEN_SINCE) ||
    message.source !== "notification" ||
    message.messageOrigin ||
    message.output?.length ||
    message.input?.length !== 1 ||
    message.metadata?.workflowQuestion
  )
    return false
  const part = message.input[0]
  return (
    part.type === "text" &&
    /^\*\*[^\n]+ — (?:Completed|Nothing to do|No usable decision|Nothing new to report)\*\*\n/.test(
      part.content
    ) &&
    /\n\[View run details\]\(\/(?:settings\/recipes|ai\/workflows)\?r=[^&\s]+&run=[^\s)]+\)$/.test(
      part.content
    )
  )
}
