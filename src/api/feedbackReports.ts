import { z } from "zod"
import { uploadFile } from "@/api/userContent"
import { fetchDittoAPI, fetchDittoAPIOrThrow } from "@/lib/fetchDittoAPI"
import { msg } from "@/i18n"
import type { Result } from "@/types/common"
import { getErrorStatus } from "@/types/errors"

// Mirrors the backend feedbackrelay.Report JSON (pkg/services/feedbackrelay).
// Everything the card, the Settings ▸ Feedback tab and the detail dialog need;
// unknown fields are stripped.

export const FeedbackAttachmentSchema = z.object({
  id: z.string(),
  kind: z.string(),
  filename: z.string().default(""),
  contentType: z.string().optional(),
  included: z.boolean().default(true),
  addedBy: z.string().default("agent"),
  // Short-lived signed download URL minted per read; absent for drafts the
  // card renders from the proposal alone.
  url: z.string().optional(),
  storagePath: z.string().optional(),
  sourceUrl: z.string().optional(),
  sizeBytes: z.number().nullable().optional(),
  createdAt: z.string().optional(),
})
export type FeedbackAttachment = z.infer<typeof FeedbackAttachmentSchema>

/**
 * The user-safe projection of the private engineering backlink: whether the
 * report is tracked, in progress, shipped or won't be fixed. Never carries a
 * repo, issue number, title or URL.
 */
export const FeedbackEngineeringSchema = z.object({
  state: z.enum(["untracked", "tracked", "in_progress", "shipped", "wont_fix"]),
  linkedCount: z.number().default(0),
  updatedAt: z.string().nullable().optional(),
})
export type FeedbackEngineering = z.infer<typeof FeedbackEngineeringSchema>

export const FEEDBACK_STATUSES = [
  "draft",
  "new",
  "triaging",
  "planned",
  "in_progress",
  "resolved",
  "closed",
] as const
export type FeedbackStatus = (typeof FEEDBACK_STATUSES)[number]

export const FeedbackReportSchema = z.object({
  id: z.string(),
  userId: z.string(),
  category: z.string(),
  status: z.string(),
  title: z.string(),
  summary: z.string(),
  createdAt: z.string(),
  updatedAt: z.string().optional(),
  submittedAt: z.string().nullable().optional(),
  lastTeamReplyAt: z.string().nullable().optional(),
  lastUserReplyAt: z.string().nullable().optional(),
  ticketNumber: z.number().nullable().optional(),
  draftRevision: z.number().optional(),
  statusSource: z.string().optional(),
  userMessageQuote: z.string().optional(),
  expectedBehavior: z.string().nullable().optional(),
  actualBehavior: z.string().nullable().optional(),
  impact: z.string().nullable().optional(),
  requestedFollowUp: z.boolean().optional(),
  reproductionSteps: z
    .array(z.string())
    .nullable()
    .optional()
    .transform((v) => v ?? []),
  attachments: z
    .array(FeedbackAttachmentSchema)
    .nullable()
    .optional()
    .transform((v) => v ?? []),
  engineering: FeedbackEngineeringSchema.nullable().optional(),
})
export type FeedbackReport = z.infer<typeof FeedbackReportSchema>

export const FeedbackReportListSchema = z.array(FeedbackReportSchema)

export const FeedbackMessageSchema = z.object({
  id: z.string(),
  reportId: z.string(),
  authorType: z.string(),
  authorId: z.string().nullable().optional(),
  visibility: z.string().optional(),
  body: z.string(),
  createdAt: z.string(),
})
export type FeedbackMessage = z.infer<typeof FeedbackMessageSchema>
export const FeedbackMessageListSchema = z.array(FeedbackMessageSchema)

export const FeedbackSummarySchema = z.object({
  counts: z.record(z.string(), z.number()).default({}),
  total: z.number().default(0),
})
export type FeedbackSummary = z.infer<typeof FeedbackSummarySchema>

/**
 * The exact body POSTed to the legacy create endpoint. Mirrors the backend
 * feedbackReportSpec emitted inside a feedback_proposal tool result
 * (pkg/api/v2/chatv2-feedback-tool.go) and the v4 CreateFeedbackReportRequest.
 * New proposals carry a draftId and are submitted instead (submitFeedbackDraft).
 */
export interface FeedbackReportSpec {
  requestedFollowUp?: boolean | null
  metadata?: Record<string, unknown> | null
  sessionID?: string
  sourcePairId?: string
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

export interface FeedbackDraftPatch {
  category?: string
  title?: string
  summary?: string
  userMessageQuote?: string
  expectedBehavior?: string
  actualBehavior?: string
  impact?: string
  requestedFollowUp?: boolean
  reproductionSteps?: string[]
}

const base = (userId: string) => `/api/v4/users/${userId}/feedback-reports`

/** "FB-12" — the ticket label users see; empty for drafts. */
export function ticketLabel(report: { ticketNumber?: number | null }): string {
  return report.ticketNumber ? `FB-${report.ticketNumber}` : ""
}

export const FEEDBACK_STATUS_LABELS: Record<string, string> = {
  draft: msg("Draft"),
  new: msg("Sent"),
  triaging: msg("Being triaged"),
  planned: msg("Planned"),
  in_progress: msg("In progress"),
  resolved: msg("Resolved"),
  closed: msg("Closed"),
}

export const FEEDBACK_ENGINEERING_LABELS: Record<string, string> = {
  untracked: msg("Not yet tracked"),
  tracked: msg("Tracked by engineering"),
  in_progress: msg("Engineering is on it"),
  shipped: msg("Shipped"),
  wont_fix: msg("Closed without changes"),
}

export const FEEDBACK_CATEGORY_LABELS: Record<string, string> = {
  bug: msg("Bug report"),
  feature: msg("Feature request"),
  improvement: msg("Improvement"),
  other: msg("Feedback"),
}

/**
 * Whether the user can still add to a report: a draft they have not sent yet,
 * or a sent report the team has not closed.
 */
export function isFeedbackOpen(status: string): boolean {
  return status !== "resolved" && status !== "closed"
}

/** The largest file a report accepts. Anything bigger is refused up front. */
export const FEEDBACK_ATTACHMENT_MAX_BYTES = 25 * 1024 * 1024

/**
 * File a feedback report with the Ditto team (legacy direct path). The backend
 * is idempotent on spec.sourceToolCallId, so re-sending the same approval card
 * returns the existing report instead of filing a duplicate.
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

export function listFeedbackReports(
  userId: string,
  status?: string
): Promise<FeedbackReport[]> {
  const query = status
    ? `?status=${encodeURIComponent(status)}&limit=100`
    : "?limit=100"
  return fetchDittoAPIOrThrow(
    `${base(userId)}${query}`,
    FeedbackReportListSchema
  )
}

export function getFeedbackReport(
  userId: string,
  reportId: string
): Promise<FeedbackReport> {
  return fetchDittoAPIOrThrow(
    `${base(userId)}/${encodeURIComponent(reportId)}`,
    FeedbackReportSchema
  )
}

export function getFeedbackSummary(userId: string): Promise<FeedbackSummary> {
  return fetchDittoAPIOrThrow(
    `/api/v4/users/${userId}/feedback-summary`,
    FeedbackSummarySchema
  )
}

/** The approval gate: only this call moves a draft to the Ditto team. */
export function submitFeedbackDraft(
  userId: string,
  reportId: string
): Promise<FeedbackReport> {
  return fetchDittoAPIOrThrow(
    `${base(userId)}/${encodeURIComponent(reportId)}/submit`,
    FeedbackReportSchema,
    { method: "POST", body: {} }
  )
}

export function updateFeedbackDraft(
  userId: string,
  reportId: string,
  patch: FeedbackDraftPatch
): Promise<FeedbackReport> {
  return fetchDittoAPIOrThrow(
    `${base(userId)}/${encodeURIComponent(reportId)}`,
    FeedbackReportSchema,
    { method: "PATCH", body: patch }
  )
}

export async function deleteFeedbackDraft(
  userId: string,
  reportId: string
): Promise<void> {
  await fetchDittoAPIOrThrow(
    `${base(userId)}/${encodeURIComponent(reportId)}`,
    z.unknown(),
    { method: "DELETE" }
  )
}

export async function setFeedbackAttachmentIncluded(
  userId: string,
  reportId: string,
  attachmentId: string,
  included: boolean
): Promise<void> {
  await fetchDittoAPIOrThrow(
    `${base(userId)}/${encodeURIComponent(reportId)}/attachments/${encodeURIComponent(attachmentId)}`,
    z.unknown(),
    { method: "PATCH", body: { included } }
  )
}

export async function deleteFeedbackAttachment(
  userId: string,
  reportId: string,
  attachmentId: string
): Promise<void> {
  await fetchDittoAPIOrThrow(
    `${base(userId)}/${encodeURIComponent(reportId)}/attachments/${encodeURIComponent(attachmentId)}`,
    z.unknown(),
    { method: "DELETE" }
  )
}

/**
 * Attach a follow-up file: upload it into the user's own storage first, then
 * register the durable storage path on the report so both the user and the
 * team can re-sign it later.
 */
export async function addFeedbackAttachmentFile(
  userId: string,
  reportId: string,
  file: File
): Promise<FeedbackAttachment> {
  const uploaded = await uploadFile(file, "feedback")
  if (uploaded instanceof Error) throw uploaded
  const url = new URL(uploaded.fileURL)
  const parts = url.pathname.split("/")
  const userIndex = parts.findIndex((part) => part === userId)
  const storagePath = userIndex >= 0 ? parts.slice(userIndex + 1).join("/") : ""
  return fetchDittoAPIOrThrow(
    `${base(userId)}/${encodeURIComponent(reportId)}/attachments`,
    FeedbackAttachmentSchema,
    {
      method: "POST",
      body: {
        storagePath: storagePath || undefined,
        sourceUrl: storagePath ? undefined : uploaded.fileURL,
        filename: uploaded.filename || file.name,
        contentType: uploaded.contentType || file.type,
        sizeBytes: uploaded.size ?? file.size,
      },
    }
  )
}

export interface FeedbackAttachmentBatchResult {
  attached: FeedbackAttachment[]
  failed: { file: File; error: Error }[]
  tooLarge: File[]
}

/**
 * Attach several files to one report. Oversized files are skipped before any
 * upload; each of the rest is uploaded and registered on its own, with one
 * retry, so a single flaky upload does not fail the whole batch.
 */
export async function addFeedbackAttachmentFiles(
  userId: string,
  reportId: string,
  files: File[]
): Promise<FeedbackAttachmentBatchResult> {
  const tooLarge = files.filter(
    (file) => file.size > FEEDBACK_ATTACHMENT_MAX_BYTES
  )
  const accepted = files.filter(
    (file) => file.size <= FEEDBACK_ATTACHMENT_MAX_BYTES
  )
  const settled = await Promise.allSettled(
    accepted.map((file) =>
      withOneRetry(() => addFeedbackAttachmentFile(userId, reportId, file))
    )
  )
  const result: FeedbackAttachmentBatchResult = {
    attached: [],
    failed: [],
    tooLarge,
  }
  settled.forEach((outcome, index) => {
    if (outcome.status === "fulfilled") {
      result.attached.push(outcome.value)
      return
    }
    result.failed.push({
      file: accepted[index],
      error:
        outcome.reason instanceof Error
          ? outcome.reason
          : new Error(String(outcome.reason)),
    })
  })
  return result
}

async function withOneRetry<T>(run: () => Promise<T>): Promise<T> {
  try {
    return await run()
  } catch {
    return run()
  }
}

export function listFeedbackMessages(
  userId: string,
  reportId: string
): Promise<FeedbackMessage[]> {
  return fetchDittoAPIOrThrow(
    `${base(userId)}/${encodeURIComponent(reportId)}/messages`,
    FeedbackMessageListSchema
  )
}

export function sendFeedbackFollowUp(
  userId: string,
  reportId: string,
  body: string
): Promise<FeedbackMessage> {
  return fetchDittoAPIOrThrow(
    `${base(userId)}/${encodeURIComponent(reportId)}/messages`,
    FeedbackMessageSchema,
    { method: "POST", body: { body } }
  )
}
