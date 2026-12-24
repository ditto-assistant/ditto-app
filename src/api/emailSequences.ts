import { z } from "zod"
import { fetchDittoAPIOrThrow } from "@/lib/fetchDittoAPI"

/**
 * Cold email sequences (`/api/v5/email-sequences`, backend `pkg/emailseq`,
 * DITTO-3903). Ditto sends multi-step outreach from the person's own connected
 * Google inboxes with daily caps, warm-up, sending windows, an approval queue
 * and a one-click unsubscribe. Gated by the `email_sequences` flag; the backend
 * answers 403 while it is off.
 */

export const EMAIL_SEQ_BASE = "/api/v5/email-sequences"

/** How many recipients one enroll call may carry (backend MaxEnrollBatch). */
export const MAX_ENROLL_BATCH = 500
/** Steps per sequence (backend MaxSteps). */
export const MAX_STEPS = 10

export const APPROVAL_MODES = ["each", "first", "none"] as const
export type ApprovalMode = (typeof APPROVAL_MODES)[number]

const nullableTime = z
  .string()
  .nullable()
  .optional()
  .transform((v) => (v ? new Date(v) : null))

export const EmailSeqInboxSchema = z.object({
  id: z.string(),
  fromEmail: z.string(),
  fromName: z.string().default(""),
  status: z.string(),
  pauseReason: z.string().default(""),
  timezone: z.string().default("UTC"),
  dailyCap: z.number().int(),
  warmupStartCap: z.number().int().default(0),
  warmupDailyIncrease: z.number().int().default(0),
  windowStartMinute: z.number().int(),
  windowEndMinute: z.number().int(),
  minGapSeconds: z.number().int().default(0),
  weekdaysOnly: z.boolean().default(true),
  lastSentAt: nullableTime,
  todayCap: z.number().int().default(0),
  sentToday: z.number().int().default(0),
  inWindow: z.boolean().default(false),
})
export type EmailSeqInbox = z.infer<typeof EmailSeqInboxSchema>

export const EmailSeqInboxListSchema = z.object({
  inboxes: z
    .array(EmailSeqInboxSchema)
    .nullable()
    .transform((v) => v ?? []),
  /** False until the server has the Gmail send grant and unsubscribe secret. */
  ready: z.boolean().default(false),
})
export type EmailSeqInboxList = z.infer<typeof EmailSeqInboxListSchema>

export const EmailSeqStepSchema = z.object({
  subject: z.string().default(""),
  body: z.string().default(""),
  delayDays: z.number().int().default(0),
})
export type EmailSeqStep = z.infer<typeof EmailSeqStepSchema>

export const EmailSeqSequenceSchema = z.object({
  id: z.string(),
  name: z.string(),
  status: z.string(),
  approvalMode: z.enum(APPROVAL_MODES).or(z.string()),
  footer: z.string().default(""),
  steps: z.array(EmailSeqStepSchema).default([]),
  revision: z.number().int(),
  updatedAt: nullableTime,
})
export type EmailSeqSequence = z.infer<typeof EmailSeqSequenceSchema>

export const EmailSeqSequenceListSchema = z.object({
  sequences: z
    .array(EmailSeqSequenceSchema)
    .nullable()
    .transform((v) => v ?? []),
})

export const EmailSeqSendSchema = z.object({
  id: z.string(),
  enrollmentId: z.string(),
  inboxId: z.string(),
  step: z.number().int(),
  status: z.string(),
  toEmail: z.string(),
  subject: z.string().default(""),
  body: z.string().default(""),
  error: z.string().default(""),
  createdAt: nullableTime,
  sentAt: nullableTime,
})
export type EmailSeqSend = z.infer<typeof EmailSeqSendSchema>

export const EmailSeqSendListSchema = z.object({
  sends: z
    .array(EmailSeqSendSchema)
    .nullable()
    .transform((v) => v ?? []),
})

export const EmailSeqSkipSchema = z.object({
  email: z.string().optional().default(""),
  dealId: z.string().optional().default(""),
  reason: z.string(),
  detail: z.string().optional().default(""),
})
export type EmailSeqSkip = z.infer<typeof EmailSeqSkipSchema>

export const EmailSeqEnrollResultSchema = z.object({
  enrolled: z
    .array(z.string())
    .nullable()
    .transform((v) => v ?? []),
  skipped: z
    .array(EmailSeqSkipSchema)
    .nullable()
    .transform((v) => v ?? []),
  dryRun: z.boolean().default(false),
})
export type EmailSeqEnrollResult = z.infer<typeof EmailSeqEnrollResultSchema>

const DecideResultSchema = z.object({ changed: z.number().int() })

export type InboxInput = {
  googleAccount?: string
  fromName?: string
  timezone?: string
  status?: "active" | "paused"
  windowStart?: string
  windowEnd?: string
  dailyCap?: number
  weekdaysOnly?: boolean
}

export type SequenceInput = {
  name: string
  approvalMode: ApprovalMode
  footer: string
  steps: EmailSeqStep[]
  status?: string
  revision?: number
}

export type Recipient = {
  email: string
  vars: Record<string, string>
}

export type EnrollInput = {
  sequenceId: string
  inboxId?: string
  recipients: Recipient[]
  allowRepeat?: boolean
  dryRun: boolean
}

export function createInbox(input: InboxInput) {
  return fetchDittoAPIOrThrow(
    `${EMAIL_SEQ_BASE}/inboxes`,
    EmailSeqInboxSchema,
    {
      method: "POST",
      body: input,
    }
  )
}

export function updateInbox(id: string, input: InboxInput) {
  return fetchDittoAPIOrThrow(
    `${EMAIL_SEQ_BASE}/inboxes/${encodeURIComponent(id)}`,
    EmailSeqInboxSchema,
    { method: "PATCH", body: input }
  )
}

export function createSequence(input: SequenceInput) {
  return fetchDittoAPIOrThrow(
    `${EMAIL_SEQ_BASE}/sequences`,
    EmailSeqSequenceSchema,
    { method: "POST", body: input }
  )
}

export function updateSequence(id: string, input: SequenceInput) {
  return fetchDittoAPIOrThrow(
    `${EMAIL_SEQ_BASE}/sequences/${encodeURIComponent(id)}`,
    EmailSeqSequenceSchema,
    { method: "PUT", body: input }
  )
}

export function enroll(input: EnrollInput) {
  return fetchDittoAPIOrThrow(
    `${EMAIL_SEQ_BASE}/enrollments`,
    EmailSeqEnrollResultSchema,
    { method: "POST", body: input }
  )
}

export function decideSends(decision: "approve" | "reject", ids: string[]) {
  return fetchDittoAPIOrThrow(
    `${EMAIL_SEQ_BASE}/sends/decide`,
    DecideResultSchema,
    { method: "POST", body: { decision, ids } }
  )
}

export function editSend(id: string, subject: string, body: string) {
  return fetchDittoAPIOrThrow(
    `${EMAIL_SEQ_BASE}/sends/${encodeURIComponent(id)}`,
    EmailSeqSendSchema,
    { method: "PATCH", body: { subject, body } }
  )
}

/** "09:00" for 540. */
export function minuteToClock(minute: number): string {
  const m = Math.max(0, Math.min(24 * 60, Math.round(minute)))
  return `${String(Math.floor(m / 60)).padStart(2, "0")}:${String(m % 60).padStart(2, "0")}`
}

/**
 * Parses pasted recipients: a header row naming the columns (one must be
 * `email`), then one recipient per line. Commas or tabs separate columns, so a
 * range copied from a spreadsheet works as is. Every other column becomes a
 * template variable, used in a step as `{{first_name}}`.
 */
export function parseRecipients(text: string): {
  recipients: Recipient[]
  columns: string[]
  error?: "no_email_column"
} {
  const lines = text
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter((l) => l !== "")
  if (lines.length === 0) return { recipients: [], columns: [] }
  const split = (line: string) =>
    (line.includes("\t") ? line.split("\t") : splitCSVLine(line)).map((c) =>
      c.trim()
    )
  const header = split(lines[0]).map((h) =>
    h
      .toLowerCase()
      .replace(/[^a-z0-9_]+/g, "_")
      .replace(/^_+|_+$/g, "")
  )
  const emailAt = header.indexOf("email")
  if (emailAt < 0) {
    return {
      recipients: [],
      columns: header,
      error: "no_email_column",
    }
  }
  const recipients: Recipient[] = []
  for (const line of lines.slice(1)) {
    const cells = split(line)
    const vars: Record<string, string> = {}
    header.forEach((name, i) => {
      if (i !== emailAt && name !== "" && cells[i]) vars[name] = cells[i]
    })
    recipients.push({ email: cells[emailAt] ?? "", vars })
  }
  return { recipients, columns: header.filter((_, i) => i !== emailAt) }
}

function splitCSVLine(line: string): string[] {
  const out: string[] = []
  let cell = ""
  let quoted = false
  for (let i = 0; i < line.length; i++) {
    const ch = line[i]
    if (quoted) {
      if (ch === '"' && line[i + 1] === '"') {
        cell += '"'
        i++
      } else if (ch === '"') {
        quoted = false
      } else {
        cell += ch
      }
    } else if (ch === '"' && cell === "") {
      // A quote opens a quoted cell only at its start; elsewhere it is text.
      quoted = true
    } else if (ch === ",") {
      out.push(cell)
      cell = ""
    } else {
      cell += ch
    }
  }
  out.push(cell)
  return out
}
