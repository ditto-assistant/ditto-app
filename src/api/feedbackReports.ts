import { z } from "zod"
import { fetchDittoAPI } from "@/lib/fetchDittoAPI"
import type { Result } from "@/types/common"
import { getErrorStatus } from "@/types/errors"

// Mirrors the backend feedbackrelay.Report JSON (pkg/services/feedbackrelay).
// Only the fields the approval card needs are validated; the rest are stripped.
export const FeedbackReportSchema = z.object({
  id: z.string(),
  userId: z.string(),
  category: z.string(),
  status: z.string(),
  title: z.string(),
  summary: z.string(),
  createdAt: z.string(),
})

export type FeedbackReport = z.infer<typeof FeedbackReportSchema>

/**
 * The exact body POSTed to the create endpoint. Mirrors the backend
 * feedbackReportSpec emitted inside a feedback_proposal tool result
 * (pkg/api/v2/chatv2-feedback-tool.go) and the v4 CreateFeedbackReportRequest.
 */
export interface FeedbackReportSpec {
  requestedFollowUp?: boolean | null
  metadata?: Record<string, unknown> | null
  sessionID?: string
  sourceToolCallId?: string
  category: string
  title: string
  summary: string
  userMessageQuote: string
  expectedBehavior?: string
  actualBehavior?: string
  impact?: string
  currentModel?: string
  reproductionSteps?: string[] | null
  conversationExcerpt?: unknown[] | null
  attachmentMetadata?: unknown[] | null
}

const base = (userId: string) => `/api/v4/users/${userId}/feedback-reports`

/**
 * File a feedback report with the Ditto team. The backend is idempotent on
 * spec.sourceToolCallId, so re-sending the same approval card (double click,
 * re-apply after a chat reload) returns the existing report instead of filing
 * a duplicate.
 */
export function createFeedbackReport(
  userId: string,
  spec: FeedbackReportSpec
): Promise<Result<FeedbackReport>> {
  return fetchDittoAPI(base(userId), FeedbackReportSchema, {
    method: "POST",
    body: spec,
  })
}

/**
 * Resolve the report already filed from a chat tool call, or null when the
 * proposal hasn't been approved yet. Used by the approval card to self-heal to
 * its terminal state after a chat reload.
 */
export async function getFeedbackReportByToolCall(
  userId: string,
  toolCallId: string
): Promise<FeedbackReport | null> {
  // Sibling path (not nested under /feedback-reports/) — the nested form
  // conflicts with the {report_id}/messages route in Go's ServeMux. Mirrors
  // /automation-by-key/{key}.
  const res = await fetchDittoAPI(
    `/api/v4/users/${userId}/feedback-report-by-tool-call/${encodeURIComponent(toolCallId)}`,
    FeedbackReportSchema
  )
  if (res.err) {
    if (getErrorStatus(res.err) === 404) return null
    throw res.err
  }
  return res.ok ?? null
}
