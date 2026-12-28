import { toast } from "@/lib/toast"
import {
  rememberToolApprovalAnswer,
  toolApprovalAnswerText,
} from "@/components/chat-message/toolApprovalNotices"
import {
  getNotificationScopeRevision,
  notificationScopeUserId,
} from "@/components/notifications/notificationList"
import type { TranslateFn } from "@/i18n"
import {
  approveToolApproval,
  rejectToolApproval,
  type ToolApproval,
} from "@/api/toolApprovals"
import {
  DESKTOP_PASSKEY_APPROVAL_GUIDANCE,
  isBundledDesktopPasskeyUnsupported,
  requestPasskeyApprovalProof,
} from "@/api/passkeys"
import { getErrorCode, getErrorStatus } from "@/types/errors"
import { isNativePlatform } from "@/lib/platform"
import {
  decidableApproval,
  refreshNotificationInbox,
} from "@/hooks/useNotificationInbox"
import { toolApprovalQueryKey } from "@/hooks/useToolApproval"
import { queryClient } from "@/lib/queryClient"

const NATIVE_PASSKEY_APPROVAL_GUIDANCE =
  "Approve this purchase on heyditto.ai or in Ditto Desktop."

function isPasskeyRequiredError(error: unknown): boolean {
  return (
    getErrorCode(error) === "passkey_required" || getErrorStatus(error) === 428
  )
}

function passkeyErrorText(error: unknown): string {
  const code = getErrorCode(error)
  if (code === "passkey_origin_rejected") {
    return isBundledDesktopPasskeyUnsupported()
      ? DESKTOP_PASSKEY_APPROVAL_GUIDANCE
      : NATIVE_PASSKEY_APPROVAL_GUIDANCE
  }
  if (
    error instanceof Error &&
    (error.name === "AbortError" || error.name === "NotAllowedError")
  ) {
    return "Passkey verification was cancelled."
  }
  return errorText(error, "Passkey verification failed.")
}

/**
 * Decide one gated tool call.
 *
 * Plain async functions rather than mutation hooks, for the reason
 * `dismissInboxNotification` already documents next door: the notification panel
 * renders standalone — in tests, and inside surfaces that are not wrapped in a
 * QueryClientProvider — and a hook here would make a provider a hard
 * requirement of a presentational component. The caller owns the in-flight
 * state it needs to disable its own buttons; everything else is a toast and an
 * invalidate, and `refreshNotificationInbox` does the invalidate through the
 * module-level client.
 *
 * Both return whether the server accepted the decision and never throw.
 * A decision that failed has already been reported to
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
export async function allowToolApproval(
  id: string,
  options?: {
    requiresPasskey?: boolean
    grantDurationMinutes?: number
    fromNotification?: boolean
  },
  t: TranslateFn = (text) => text
): Promise<boolean> {
  const revision = getNotificationScopeRevision()
  const uid = notificationScopeUserId()
  const card = queryClient.getQueryState<ToolApproval>([
    ...toolApprovalQueryKey(id),
    uid,
  ])
  const row = card?.data ?? decidableApproval(uid, id)
  const before = {
    noteCode: row && (row.noteCode ?? ""),
    readAt: card?.dataUpdatedAt,
  }
  // An earlier answer counts until a new request goes out.
  const approve = (options?: Parameters<typeof approveToolApproval>[1]) => {
    rememberToolApprovalAnswer(uid, id, undefined)
    return options ? approveToolApproval(id, options) : approveToolApproval(id)
  }
  const approveWithPasskey = async (): Promise<ToolApproval | null> => {
    if (isNativePlatform() || isBundledDesktopPasskeyUnsupported()) {
      if (revision === getNotificationScopeRevision()) {
        toast.error(
          isBundledDesktopPasskeyUnsupported()
            ? DESKTOP_PASSKEY_APPROVAL_GUIDANCE
            : NATIVE_PASSKEY_APPROVAL_GUIDANCE
        )
      }
      return null
    }
    const proof = await requestPasskeyApprovalProof(id)
    if (revision !== getNotificationScopeRevision()) return null
    if (proof.err || !proof.ok) {
      toast.error(passkeyErrorText(proof.err))
      return null
    }
    const approveOpts: {
      passkeyProof?: string
      grantDurationMinutes?: number
      fromNotification?: boolean
    } = { passkeyProof: proof.ok }
    if (options?.grantDurationMinutes !== undefined) {
      approveOpts.grantDurationMinutes = options.grantDurationMinutes
    }
    if (options?.fromNotification !== undefined) {
      approveOpts.fromNotification = options.fromNotification
    }
    return approve(approveOpts)
  }
  try {
    let approval: ToolApproval | null
    if (options?.requiresPasskey) {
      approval = await approveWithPasskey()
      if (!approval) return false
    } else {
      const approveOpts: {
        grantDurationMinutes?: number
        fromNotification?: boolean
      } = {}
      if (options?.grantDurationMinutes !== undefined) {
        approveOpts.grantDurationMinutes = options.grantDurationMinutes
      }
      if (options?.fromNotification !== undefined) {
        approveOpts.fromNotification = options.fromNotification
      }
      try {
        approval = await approve(
          Object.keys(approveOpts).length > 0 ? approveOpts : undefined
        )
      } catch (error) {
        if (!isPasskeyRequiredError(error)) throw error
        approval = await approveWithPasskey()
        if (!approval) return false
      }
    }
    if (revision !== getNotificationScopeRevision()) return false
    reportDecision(approval)
    return true
  } catch (error) {
    if (revision === getNotificationScopeRevision()) {
      rememberToolApprovalAnswer(uid, id, getErrorCode(error), before)
      toast.error(
        toolApprovalAnswerText(t, uid, id)?.text ??
          (isPasskeyRequiredError(error) ||
          getErrorCode(error) === "passkey_origin_rejected"
            ? passkeyErrorText(error)
            : errorText(error, "Could not run that tool"))
      )
    }
    return false
  } finally {
    if (revision === getNotificationScopeRevision()) refreshNotificationInbox()
  }
}

/** Decline: the tool never runs. */
export async function declineToolApproval(id: string): Promise<boolean> {
  const revision = getNotificationScopeRevision()
  try {
    const approval = await rejectToolApproval(id)
    if (revision !== getNotificationScopeRevision()) return false
    toast.success(`${label(approval)} was not run`)
    return true
  } catch (error) {
    if (revision === getNotificationScopeRevision())
      toast.error(errorText(error, "Could not decline that tool"))
    return false
  } finally {
    if (revision === getNotificationScopeRevision()) refreshNotificationInbox()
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
