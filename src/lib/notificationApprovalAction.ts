import { dataString } from "@/hooks/useNotificationTapRouter"

export type ResolvedNotificationApprovalAction =
  | { kind: "approve"; approvalId: string }
  | { kind: "approve-15m"; approvalId: string; grantDurationMinutes: number }
  | { kind: "deny"; approvalId: string }
  | null

/**
 * Decides whether a native push action button can approve or deny an approval
 * directly from the notification.
 *
 * Security contract (DITTO-3258):
 * - Approve-from-notification is strictly limited to dedicated non-sealed
 *   local-computer categories (`COMPUTER_APPROVAL` and `COMPUTER_APPROVAL_ONCE`)
 *   whose push body actually describes the action.
 * - `APPROVE_15M_ACTION` additionally requires `COMPUTER_APPROVAL` (which the
 *   server only emits when the action has a verified app bundle ID or origin)
 *   and an explicit positive `allowGrantMinutes` value.
 * - Generic `TOOL_APPROVAL` (Gmail, Telegram, MCP) and sealed/empty-category
 *   notifications never approve from the lock screen: returning `null` falls
 *   through to opening the app so the user can review the full call.
 */
export function resolveNotificationApprovalAction(
  actionId: string | undefined,
  data: Record<string, unknown>
): ResolvedNotificationApprovalAction {
  const category = dataString(data, "category")
  const approvalId =
    dataString(data, "approvalId", "approval_id") ||
    (dataString(data, "resourceType", "resource_type") === "tool_approval"
      ? dataString(data, "resourceId", "resource_id")
      : "")
  if (!approvalId) return null

  if (actionId === "DENY_ACTION") {
    return { kind: "deny", approvalId }
  }

  if (actionId === "APPROVE_ACTION") {
    if (
      category !== "COMPUTER_APPROVAL" &&
      category !== "COMPUTER_APPROVAL_ONCE"
    ) {
      return null
    }
    return { kind: "approve", approvalId }
  }

  if (actionId === "APPROVE_15M_ACTION") {
    if (category !== "COMPUTER_APPROVAL") {
      return null
    }
    const rawMins = data.allowGrantMinutes ?? data.allow_grant_minutes
    const parsedMins =
      typeof rawMins === "number"
        ? Math.trunc(rawMins)
        : Number.parseInt(
            dataString(data, "allowGrantMinutes", "allow_grant_minutes"),
            10
          )
    if (!Number.isFinite(parsedMins) || parsedMins <= 0) {
      return null
    }
    return {
      kind: "approve-15m",
      approvalId,
      grantDurationMinutes: Math.max(1, Math.min(60, parsedMins)),
    }
  }

  return null
}
