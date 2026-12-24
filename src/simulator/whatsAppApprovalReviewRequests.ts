/** Stateful local responses for the real approval card. No provider is called. */
import type { ToolApproval } from "@/api/chatToolApprovals"
let revision = 0
let current: { row: ToolApproval; uncertain: boolean } | undefined

export function clearWhatsAppApprovalReview() {
  current = undefined
}

export function prepareWhatsAppApprovalReview(uncertain = false) {
  const id = `review-whatsapp-${uncertain ? "uncertain" : "send"}-${++revision}`
  current = {
    uncertain,
    row: {
      id,
      status: "pending",
      toolName: "whatsapp_send_message",
      toolTitle: "Send WhatsApp message",
      summary: "Reply to the sample conversation",
      arguments: {
        conversation: "Sample conversation",
        text: "Thanks, that works for me.",
      },
      expiresAt: new Date(Date.now() + 3600_000).toISOString(),
    },
  }
  return id
}

export async function whatsAppApprovalReviewResponse(
  path: string,
  method: string
) {
  const match = path.match(
    /^\/api\/v5\/tool-approvals\/(review-whatsapp-[^/?]+)(?:\/(approve|reject))?(?:\?|$)/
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
    if (match[2] === "approve") {
      scope.row = { ...scope.row, status: "applying" }
      await new Promise((resolve) => setTimeout(resolve, 800))
      if (current !== scope)
        return {
          handled: true as const,
          status: 404,
          body: { error: "Sample review ended" },
        }
      scope.row = {
        ...scope.row,
        status: "applied",
        result: {
          status: scope.uncertain ? "uncertain" : "succeeded",
          is_from_self: !scope.uncertain,
        },
      }
    } else scope.row = { ...scope.row, status: "rejected" }
    return { handled: true as const, status: 200, body: scope.row }
  }
  if (method === "GET" && !match[2])
    return {
      handled: true as const,
      status: 200,
      body: scope.row,
      delayMs: scope.row.status === "applied" ? 5000 : 0,
    }
  return undefined
}
