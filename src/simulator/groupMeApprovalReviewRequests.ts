/** Stateful local responses for the real approval card on a fake GroupMe send.
 * No provider or backend is called; the outcome is what the server's
 * read-time delivery projection would report (ditto-app#3746). */
import type { ToolApproval } from "@/api/chatToolApprovals"

export type GroupMeReviewOutcome = "delivered" | "failed" | "uncertain"

let revision = 0
let current: { row: ToolApproval; outcome: GroupMeReviewOutcome } | undefined

export function clearGroupMeApprovalReview() {
  current = undefined
}

export function prepareGroupMeApprovalReview(outcome: GroupMeReviewOutcome) {
  const id = `review-groupme-${outcome}-${++revision}`
  current = {
    outcome,
    row: {
      id,
      status: "pending",
      toolName: "groupme_send_message",
      toolTitle: "Send GroupMe group message",
      summary: "Post to the sample team group",
      arguments: {
        connection_id: "00000000-0000-4000-8000-000000000001",
        operation_id: "00000000-0000-4000-8000-000000000002",
        group_id: "10000001",
        text: "Practice moved to 6pm tonight.",
      },
      expiresAt: new Date(Date.now() + 3600_000).toISOString(),
    },
  }
  return id
}

function settled(row: ToolApproval, outcome: GroupMeReviewOutcome) {
  const operationId = "00000000-0000-4000-8000-000000000002"
  switch (outcome) {
    case "delivered":
      return {
        ...row,
        status: "applied" as const,
        result: {
          operation_id: operationId,
          status: "succeeded",
          message_id: "177700001",
        },
        delivery: {
          status: "delivered" as const,
          provider: "groupme",
          operationId,
          messageId: "177700001",
        },
      }
    case "failed":
      return {
        ...row,
        status: "failed" as const,
        error: "groupme: the request was rejected",
        errorRef: "sim-ref-groupme-0001",
        delivery: {
          status: "failed" as const,
          provider: "groupme",
          operationId,
        },
      }
    case "uncertain":
      return {
        ...row,
        status: "failed" as const,
        error: "groupme: outcome uncertain",
        errorRef: "sim-ref-groupme-0002",
        delivery: {
          status: "pending" as const,
          provider: "groupme",
          operationId,
        },
      }
  }
}

export async function groupMeApprovalReviewResponse(
  path: string,
  method: string
) {
  const match = path.match(
    /^\/api\/v5\/tool-approvals\/(review-groupme-[^/?]+)(?:\/(approve|reject))?(?:\?|$)/
  )
  if (!match || !current || current.row.id !== match[1]) return undefined
  const scope = current
  if (method === "POST" && match[2]) {
    if (scope.row.status !== "pending")
      return {
        handled: true as const,
        status: 409,
        body: { error: "Sample decision already recorded" },
      }
    if (match[2] === "reject") {
      scope.row = { ...scope.row, status: "rejected" }
      return { handled: true as const, status: 200, body: scope.row }
    }
    scope.row = { ...scope.row, status: "applying" }
    await new Promise((resolve) => setTimeout(resolve, 800))
    if (current !== scope)
      return {
        handled: true as const,
        status: 404,
        body: { error: "Sample review ended" },
      }
    scope.row = settled(scope.row, scope.outcome)
    if (scope.row.status === "failed")
      return {
        handled: true as const,
        status: 502,
        body: {
          error: "the approved tool could not be run",
          ref: scope.row.errorRef,
        },
      }
    return { handled: true as const, status: 200, body: scope.row }
  }
  if (method === "GET" && !match[2])
    return { handled: true as const, status: 200, body: scope.row }
  return undefined
}
