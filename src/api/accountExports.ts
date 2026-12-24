import { z } from "zod"
import { fetchDittoAPI } from "@/lib/fetchDittoAPI"
import { Result } from "@/types/common"

/**
 * Full account data export delivered by email (DITTO-2790).
 *
 * The backend builds one archive of everything stored for the account and
 * emails the account's verified address a link to `/account-export/:id`.
 * Downloading needs that link's secret AND a session for the same account:
 * the app exchanges the secret for a single-use, five-minute ticket URL and
 * navigates to it. The small, immediate Passport export is separate
 * (`@/api/passport`).
 */

// An unknown status from a newer backend reads as "building" rather than
// failing the whole list: the card then simply keeps polling.
export const AccountExportStatusSchema = z
  .enum(["requested", "building", "ready", "failed", "expired"])
  .catch("building")
export type AccountExportStatus = z.infer<typeof AccountExportStatusSchema>

export const AccountExportSummarySchema = z.looseObject({
  categories: z.record(z.string(), z.record(z.string(), z.number())).optional(),
  skipped: z
    .array(
      z.looseObject({
        category: z.string(),
        item: z.string().optional(),
        reason: z.string(),
        count: z.number().optional(),
      })
    )
    .optional(),
  notIncluded: z.array(z.string()).optional(),
})
export type AccountExportSummary = z.infer<typeof AccountExportSummarySchema>

export const AccountExportSchema = z.object({
  id: z.string(),
  status: AccountExportStatusSchema,
  requestedAt: z.string(),
  readyAt: z.string().optional(),
  emailedAt: z.string().optional(),
  expiresAt: z.string().optional(),
  expiredAt: z.string().optional(),
  failedAt: z.string().optional(),
  summary: AccountExportSummarySchema.optional(),
  recipientEmail: z.string(),
  failureCode: z.string().optional(),
  sizeBytes: z.number().optional(),
  downloadCount: z.number().optional(),
})
export type AccountExport = z.infer<typeof AccountExportSchema>

export const AccountExportListSchema = z.object({
  exports: z.array(AccountExportSchema),
  available: z.boolean(),
})
export type AccountExportList = z.infer<typeof AccountExportListSchema>

export const AccountExportTicketSchema = z.object({
  url: z.string().url(),
  expiresAt: z.string(),
})

export const ACCOUNT_EXPORTS_QUERY_KEY = "account-exports"
export const ACCOUNT_EXPORTS_URL = "/api/v5/account/exports"

/** Starts a full export. The email goes to the account's verified address. */
export function requestAccountExport(): Promise<Result<AccountExport>> {
  return fetchDittoAPI(ACCOUNT_EXPORTS_URL, AccountExportSchema, {
    method: "POST",
  })
}

/** One of the signed-in account's exports; 404 for anyone else's. */
export function getAccountExport(id: string): Promise<Result<AccountExport>> {
  return fetchDittoAPI(
    `${ACCOUNT_EXPORTS_URL}/${encodeURIComponent(id)}`,
    AccountExportSchema
  )
}

/**
 * Exchanges the email link's secret for a one-time download URL. The URL
 * works once, for five minutes; navigate to it straight away.
 */
export function mintAccountExportTicket(
  id: string,
  token: string
): Promise<Result<z.infer<typeof AccountExportTicketSchema>>> {
  return fetchDittoAPI(
    `${ACCOUNT_EXPORTS_URL}/${encodeURIComponent(id)}/download-ticket`,
    AccountExportTicketSchema,
    { method: "POST", body: { token } }
  )
}

/** Whether an export is still being prepared or sent, so the UI polls. */
export function accountExportInProgress(e: AccountExport | undefined): boolean {
  if (!e) return false
  return (
    e.status === "requested" ||
    e.status === "building" ||
    (e.status === "ready" && !e.emailedAt)
  )
}
