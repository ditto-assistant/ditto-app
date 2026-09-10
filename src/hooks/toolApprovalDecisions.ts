import { toast } from "sonner-solid"
import {
  approveToolApproval,
  rejectToolApproval,
  type ToolApproval,
} from "@/api/toolApprovals"
import { refreshNotificationInbox } from "@/hooks/useNotificationInbox"

/**
 * Decide one gated tool call.
 *
 * Plain async functions rather than mutation hooks, for the reason
 * `dismissV2Notification` already documents next door: the notification panel
 * renders standalone — in tests, and inside surfaces that are not wrapped in a
 * QueryClientProvider — and a hook here would make a provider a hard
 * requirement of a presentational component. The caller owns the in-flight
 * state it needs to disable its own buttons; everything else is a toast and an
 * invalidate, and `refreshNotificationInbox` does the invalidate through the
 * module-level client.
 *
 * Neither function throws. A decision that failed has already been reported to
 * the user and re-read from the server, and there is nothing a caller could
 * usefully do with the error that this has not already done.
 */

/**
 * Approve: run this one tool now.
 *
 * It does NOT resume the run that parked the call. That request is over, and on
 * a Code Mode endpoint the sandboxed script that made the call has finished and
 * its workspace has been discarded. This executes the single tool with the
 * arguments recorded on the approval.
 *
 * The server claims the row before executing, so a second click cannot send the
 * side effect twice — it answers 409 instead.
 */
export async function allowToolApproval(id: string): Promise<void> {
  try {
    const approval = await approveToolApproval(id)
    reportDecision(approval)
  } catch (error) {
    toast.error(errorText(error, "Could not run that tool"))
  } finally {
    refreshNotificationInbox()
  }
}

/** Decline: the tool never runs. */
export async function declineToolApproval(id: string): Promise<void> {
  try {
    const approval = await rejectToolApproval(id)
    toast.success(`${label(approval)} was not run`)
  } catch (error) {
    toast.error(errorText(error, "Could not decline that tool"))
  } finally {
    refreshNotificationInbox()
  }
}

function reportDecision(approval: ToolApproval): void {
  if (approval.status === "failed") {
    // The user said yes and the tool still failed. Not a UI error, and
    // deliberately not retried: a write whose outcome is unknown is exactly how
    // one approval becomes two side effects.
    toast.error(
      approval.error
        ? `${label(approval)} failed: ${approval.error}`
        : `${label(approval)} failed`
    )
    return
  }
  toast.success(`${label(approval)} ran`)
}

function label(approval: ToolApproval): string {
  return approval.toolTitle || approval.toolName
}

function errorText(error: unknown, fallback: string): string {
  return error instanceof Error && error.message ? error.message : fallback
}
