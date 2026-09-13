import { describe, expect, it } from "vitest"
import { isDecidableApproval } from "@/hooks/useNotificationInbox"

// When a notification row is still answerable.
//
// The bug: a durable notification is written ONCE, when the call parks, and
// nothing rewrites it when the approval is decided. So the pane kept offering
// Allow and "Don't run" on approvals that were already applied — after the
// decision, and again after a full reload — and on approvals a colleague had
// answered in the console. Clicking one produced a 409.
//
// Answerability is therefore the intersection of the inbox with the server's
// open queue (`GET /api/v5/tool-approvals`, which returns the pending rows the
// CALLER may decide). Every case here fails on the previous implementation,
// which set approvalId from `row.resourceType === "tool_approval"` alone.

type Row = Parameters<typeof isDecidableApproval>[0]

const approvalRow = (id: string): Row =>
  ({ resourceType: "tool_approval", resourceId: id }) as Row

describe("isDecidableApproval", () => {
  it("is answerable while the server still lists it as open", () => {
    expect(isDecidableApproval(approvalRow("a1"), new Set(["a1"]))).toBe(true)
  })

  it("is NOT answerable once decided here — the row outlives the decision", () => {
    expect(isDecidableApproval(approvalRow("a1"), new Set())).toBe(false)
  })

  it("is NOT answerable when someone else decided it elsewhere", () => {
    // The console or the CLI answered it; this client only learns by asking.
    expect(isDecidableApproval(approvalRow("a1"), new Set(["a2"]))).toBe(false)
  })

  it("is NOT answerable before the open set resolves", () => {
    // A button that appears and then 409s is worse than one that appears a
    // moment later.
    expect(isDecidableApproval(approvalRow("a1"), null)).toBe(false)
  })

  it("is NOT answerable when the caller may read but not decide", () => {
    // The server's queue is scoped to what the caller can answer, so a member
    // who merely triggered the call gets an empty set and no buttons — the same
    // refusal the API would give them, made visible before they click.
    expect(isDecidableApproval(approvalRow("a1"), new Set())).toBe(false)
  })

  it("ignores rows that are not approvals", () => {
    const turn = { resourceType: "agent_job", resourceId: "j1" } as Row
    expect(isDecidableApproval(turn, new Set(["j1"]))).toBe(false)
  })

  it("ignores an approval row with no id to answer", () => {
    const broken = { resourceType: "tool_approval", resourceId: "" } as Row
    expect(isDecidableApproval(broken, new Set([""]))).toBe(false)
  })
})
