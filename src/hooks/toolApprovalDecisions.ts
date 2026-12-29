import { toast } from "@/lib/toast"
import {
  type ToolApprovalRefusal,
  toolApprovalRefusal,
} from "@/components/chat-message/toolApprovalNotices"
import { getNotificationScopeRevision } from "@/components/notifications/notificationList"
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
  closeListedApproval,
  refreshNotificationInbox,
} from "@/hooks/useNotificationInbox"

const NATIVE_PASSKEY_APPROVAL_GUIDANCE =
  "Approve this purchase on heyditto.ai or in Ditto Desktop."

function isPasskeyRequiredError(error: unknown): boolean {
  return (
    getErrorCode(error) === "passkey_required" || getErrorStatus(error) === 428
  )
}

// The server checks the passkey first, so nothing ran.
const PASSKEY_REFUSALS = new Set([
  "passkey_origin_rejected",
  "passkey_verification_failed",
  "passkey_unavailable",
])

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
 * Both return whether the server accepted the decision and never throw. An
 * approval that ran nothing for a known reason returns the reason, and one
 * that is still missing its passkey returns "unproven": it ran nothing either.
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
  options: Omit<Parameters<typeof approveToolApproval>[1], "passkeyProof"> & {
    requiresPasskey?: boolean
  },
  t: TranslateFn = (text) => text
): Promise<boolean | "unproven" | ToolApprovalRefusal> {
  const revision = getNotificationScopeRevision()
  const { requiresPasskey, ...sent } = options
  let refusal: ToolApprovalRefusal | undefined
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
    return approveToolApproval(id, { ...sent, passkeyProof: proof.ok })
  }
  try {
    let approval: ToolApproval | null
    if (requiresPasskey) {
      approval = await approveWithPasskey()
      if (!approval) return "unproven"
    } else {
      try {
        approval = await approveToolApproval(id, sent)
      } catch (error) {
        if (!isPasskeyRequiredError(error)) throw error
        approval = await approveWithPasskey()
        if (!approval) return "unproven"
      }
    }
    if (revision !== getNotificationScopeRevision()) return false
    reportDecision(approval)
    return true
  } catch (error) {
    if (revision !== getNotificationScopeRevision()) return false
    const code = getErrorCode(error)
    refusal = toolApprovalRefusal(t, code)
    if (code && refusal?.closed) closeListedApproval(id, code)
    const unproven =
      isPasskeyRequiredError(error) || PASSKEY_REFUSALS.has(code ?? "")
    toast.error(
      refusal?.notRun ??
        (unproven
          ? passkeyErrorText(error)
          : errorText(error, "Could not run that tool"))
    )
    return refusal ?? (unproven ? "unproven" : false)
  } finally {
    // The list has nothing new about a call that can simply be tried again, and
    // reading it would take the reason away.
    if (
      revision === getNotificationScopeRevision() &&
      (!refusal || refusal.toolChanged || refusal.closed)
    )
      refreshNotificationInbox()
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
