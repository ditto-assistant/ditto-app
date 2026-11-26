/** Stateful local responses for the real approval card's Telegram view
 * (DITTO-2469). Synthetic only: no provider is called and no ids are real.
 * Approve echoes the edited text the way the server does: trimmed, checked
 * against the limit, and the only thing that changes. */
import type { ToolApproval } from "@/api/chatToolApprovals"

export type TelegramReviewVariant =
  | "self"
  | "contact"
  | "uncertain"
  | "reply"
  | "unknown"
  | "long-name"
  | "review-changed"

let revision = 0
let current: { row: ToolApproval; variant: TelegramReviewVariant } | undefined
// Server reads of the sample row, so a check can prove a refetch happened
// rather than assume one did.
let reads = 0

export function clearTelegramApprovalReview() {
  current = undefined
  reads = 0
}

/** How many times the card has read the current sample row. */
export function telegramApprovalReviewReads(): number {
  return reads
}

const LONG_NAME =
  "Northside Community Garden Volunteers — Saturday Morning Watering Rota (Spring)"

const DRAFT =
  "Reminder: pick up the dry cleaning before 6, and bring the blue folder to Thursday's meeting."

export function prepareTelegramApprovalReview(
  variant: TelegramReviewVariant = "self"
) {
  const id = `review-telegram-${variant}-${++revision}`
  const self = variant === "self" || variant === "uncertain"
  current = {
    variant,
    row: {
      id,
      status: "pending",
      toolName: "telegram_send_message",
      toolTitle: "Send Telegram message",
      summary: "",
      // Deliberately synthetic: the card must not show these.
      arguments: {
        connection_id: "00000000-0000-4000-8000-000000000001",
        account_binding: "0".repeat(64),
        session_id: "tg:sample",
        operation_id: "00000000-0000-4000-8000-000000000002",
        text: DRAFT,
        ...(variant === "reply" ? { reply_to_message_id: "41" } : {}),
      },
      presentation: {
        kind: "connected_send",
        provider: "telegram",
        // "unknown": the server could not name the destination.
        recipient:
          variant === "unknown"
            ? ""
            : variant === "long-name"
              ? LONG_NAME
              : self
                ? "Saved Messages"
                : "Sample Contact",
        recipientIsSelf: self,
        text: DRAFT,
        attachments: variant === "reply" ? 1 : 0,
        isReply: variant === "reply",
        editable: true,
        maxLength: variant === "reply" ? 1024 : 4096,
      },
    },
  }
  return id
}

function sentText(raw: unknown): string | undefined {
  let body = raw
  if (typeof raw === "string") {
    try {
      body = JSON.parse(raw)
    } catch {
      return undefined
    }
  }
  if (!body || typeof body !== "object") return undefined
  // The card sends `edits.text`; older clients sent `text`. The server
  // accepts both.
  const edits =
    "edits" in body && body.edits && typeof body.edits === "object"
      ? (body.edits as Record<string, unknown>)
      : undefined
  const text = edits?.text ?? ("text" in body ? body.text : undefined)
  return typeof text === "string" ? text : undefined
}

export async function telegramApprovalReviewResponse(
  path: string,
  method: string,
  body?: unknown
) {
  const match = path.match(
    /^\/api\/v5\/tool-approvals\/(review-telegram-[^/?]+)(?:\/(approve|reject))?(?:\?|$)/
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
      scope.row = {
        ...scope.row,
        status: "rejected",
        presentation: scope.row.presentation && {
          ...scope.row.presentation,
          editable: false,
        },
      }
      return { handled: true as const, status: 200, body: scope.row }
    }
    const presentation = scope.row.presentation
    let text = presentation?.text ?? ""
    const edited = sentText(body)
    // "review-changed": the server refuses the edited text with its known
    // code and leaves the row pending. Nothing is sent or settled.
    if (scope.variant === "review-changed" && edited !== undefined)
      return {
        handled: true as const,
        status: 409,
        body: {
          error: "Sample: this draft changed since it was reviewed",
          code: "approval_edit_review_changed",
        },
      }
    if (edited !== undefined) {
      text = edited.trim()
      if (!text || [...text].length > (presentation?.maxLength ?? 4096))
        return {
          handled: true as const,
          status: 400,
          body: { error: "Sample message can't be sent as written" },
        }
    }
    scope.row = { ...scope.row, status: "applying" }
    await new Promise((resolve) => setTimeout(resolve, 800))
    if (current !== scope)
      return {
        handled: true as const,
        status: 404,
        body: { error: "Sample review ended" },
      }
    const confirmed = scope.variant !== "uncertain"
    scope.row = {
      ...scope.row,
      status: "applied",
      arguments: { ...scope.row.arguments, text },
      presentation: presentation && { ...presentation, text, editable: false },
      result: {
        status: confirmed ? "succeeded" : "uncertain",
        is_from_self: confirmed,
        ...(edited !== undefined
          ? { sent_text: text, edited_by_person: true }
          : {}),
      },
    }
    return { handled: true as const, status: 200, body: scope.row }
  }
  if (method === "GET" && !match[2]) {
    reads += 1
    return { handled: true as const, status: 200, body: scope.row }
  }
  return undefined
}
