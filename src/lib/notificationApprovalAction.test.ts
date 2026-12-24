import { describe, expect, it } from "vitest"
import { resolveNotificationApprovalAction } from "./notificationApprovalAction"

describe("resolveNotificationApprovalAction", () => {
  it("refuses approve-from-notification for generic TOOL_APPROVAL and sealed/empty categories", () => {
    expect(
      resolveNotificationApprovalAction("APPROVE_ACTION", {
        category: "TOOL_APPROVAL",
        approvalId: "apr-gmail-1",
      })
    ).toBeNull()

    expect(
      resolveNotificationApprovalAction("APPROVE_ACTION", {
        category: "",
        resourceType: "tool_approval",
        resourceId: "apr-sealed-1",
      })
    ).toBeNull()

    expect(
      resolveNotificationApprovalAction("APPROVE_15M_ACTION", {
        category: "TOOL_APPROVAL",
        approvalId: "apr-gmail-1",
        allowGrantMinutes: "15",
      })
    ).toBeNull()
  })

  it("allows one-time approve for COMPUTER_APPROVAL and COMPUTER_APPROVAL_ONCE", () => {
    expect(
      resolveNotificationApprovalAction("APPROVE_ACTION", {
        category: "COMPUTER_APPROVAL",
        approvalId: "apr-comp-1",
      })
    ).toEqual({ kind: "approve", approvalId: "apr-comp-1" })

    expect(
      resolveNotificationApprovalAction("APPROVE_ACTION", {
        category: "COMPUTER_APPROVAL_ONCE",
        approvalId: "apr-comp-2",
      })
    ).toEqual({ kind: "approve", approvalId: "apr-comp-2" })
  })

  it("allows 15m grant only for COMPUTER_APPROVAL with explicit positive minutes", () => {
    expect(
      resolveNotificationApprovalAction("APPROVE_15M_ACTION", {
        category: "COMPUTER_APPROVAL",
        approvalId: "apr-comp-1",
        allowGrantMinutes: "15",
      })
    ).toEqual({
      kind: "approve-15m",
      approvalId: "apr-comp-1",
      grantDurationMinutes: 15,
    })

    // COMPUTER_APPROVAL_ONCE (no verified app/origin) must never grant 15m.
    expect(
      resolveNotificationApprovalAction("APPROVE_15M_ACTION", {
        category: "COMPUTER_APPROVAL_ONCE",
        approvalId: "apr-comp-2",
        allowGrantMinutes: "15",
      })
    ).toBeNull()

    // Missing allowGrantMinutes must not default to an unscoped 15m grant.
    expect(
      resolveNotificationApprovalAction("APPROVE_15M_ACTION", {
        category: "COMPUTER_APPROVAL",
        approvalId: "apr-comp-3",
      })
    ).toBeNull()
  })

  it("still allows explicit DENY_ACTION for any approval notification", () => {
    expect(
      resolveNotificationApprovalAction("DENY_ACTION", {
        category: "TOOL_APPROVAL",
        resourceType: "tool_approval",
        resourceId: "apr-generic-1",
      })
    ).toEqual({ kind: "deny", approvalId: "apr-generic-1" })
  })
})
