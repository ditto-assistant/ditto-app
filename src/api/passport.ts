import { z } from "zod"
import { downloadBlob } from "@/lib/artifactDownloads"
import { fetchDittoAPI, parseDittoErrorResponse } from "@/lib/fetchDittoAPI"
import { fetchWithDittoHeaders } from "@/lib/fetch"
import { getAPIBaseURL } from "@/firebaseConfig"
import { Result } from "@/types/common"
import { AuthRequiredError, ResponseValidationError } from "@/types/errors"

export const PassportVendorIDSchema = z.enum([
  "chatgpt",
  "claude",
  "gemini",
  "paste",
  "ditto",
])
export type PassportVendorID = z.infer<typeof PassportVendorIDSchema>

export const PassportVendorSchema = z.object({
  id: PassportVendorIDSchema,
  label: z.string(),
})
export type PassportVendor = z.infer<typeof PassportVendorSchema>

export const PassportVendorListSchema = z.array(PassportVendorSchema)

export const PassportJobStatusSchema = z.enum([
  "parsing",
  "preview_ready",
  "committing",
  "done",
  "error",
])
export type PassportJobStatus = z.infer<typeof PassportJobStatusSchema>

export const PassportSampleSchema = z.object({
  session_id: z.string().optional().default(""),
  title: z.string().optional().default(""),
  memories: z.number().int().nonnegative(),
  snippet: z.string().optional().default(""),
  timestamp: z.coerce.date().optional().nullable(),
})
export type PassportSample = z.infer<typeof PassportSampleSchema>

export const PassportCountsSchema = z.object({
  memories: z.number().int().nonnegative(),
  subjects: z.number().int().nonnegative(),
  subject_links: z.number().int().nonnegative(),
  sessions: z.number().int().nonnegative(),
})
export type PassportCounts = z.infer<typeof PassportCountsSchema>

export const PassportJobSchema = z.object({
  id: z.string(),
  vendor: PassportVendorIDSchema,
  status: PassportJobStatusSchema,
  counts: PassportCountsSchema,
  imported: z.number().int().nonnegative(),
  // skipped is server-side dedup count (memories that were already present
  // from an earlier import). Optional + default 0 keeps the schema backward
  // compatible with backends that don't emit the field yet.
  skipped: z.number().int().nonnegative().optional().default(0),
  errors: z.number().int().nonnegative(),
  error: z.string().optional().default(""),
  sample: z.array(PassportSampleSchema).optional().default([]),
  created_at: z.coerce.date(),
  updated_at: z.coerce.date(),
})
export type PassportJob = z.infer<typeof PassportJobSchema>

export const PassportExportEstimateSchema = z.object({
  memories: z.number().int().nonnegative(),
  subjects: z.number().int().nonnegative(),
  subject_links: z.number().int().nonnegative(),
  approx_bytes: z.number().int().nonnegative(),
})
export type PassportExportEstimate = z.infer<
  typeof PassportExportEstimateSchema
>

export const PassportVerificationKeySchema = z.object({
  kid: z.string(),
  algorithm: z.string(),
  public_key: z.string(),
  status: z.string(),
})
export type PassportVerificationKey = z.infer<
  typeof PassportVerificationKeySchema
>

/**
 * Lists vendors the server can import from. Used to render the vendor
 * dropdown without hard-coding it on the client (so Phase 3 adapters appear
 * automatically once the backend registers them).
 */
export function listPassportVendors(): Promise<Result<PassportVendor[]>> {
  return fetchDittoAPI("/api/v5/passport/vendors", PassportVendorListSchema)
}

/**
 * Polls a passport job for its current status, counts, and (when preview is
 * ready) sample sessions.
 */
export function getPassportJob(jobID: string): Promise<Result<PassportJob>> {
  return fetchDittoAPI(`/api/v5/passport/jobs/${jobID}`, PassportJobSchema)
}

export interface CommitPassportOptions {
  /** Optional whitelist of session_ids from the preview to actually commit. */
  includeSessions?: string[]
}

/**
 * Commits a previously-uploaded passport job. Server transitions the job
 * into `committing` and runs the writes in a background goroutine; clients
 * should subsequently poll {@link getPassportJob} for progress.
 */
export function commitPassportImport(
  jobID: string,
  opts: CommitPassportOptions = {}
): Promise<Result<PassportJob>> {
  const body =
    opts.includeSessions && opts.includeSessions.length > 0
      ? { includeSessions: opts.includeSessions }
      : undefined
  return fetchDittoAPI(
    `/api/v5/passport/jobs/${jobID}/commit`,
    PassportJobSchema,
    {
      method: "POST",
      body,
    }
  )
}

/**
 * Uploads a passport payload (e.g. a ChatGPT export ZIP) to the backend for
 * preview. Multipart-form rather than JSON because the payload is a blob;
 * uses {@link parseDittoErrorResponse} so 4xx/5xx surface as typed Ditto
 * errors (DittoBackendError / ProblemDetailError) instead of opaque
 * "HTTP 4xx: {…}" strings.
 */
export async function uploadPassportImport(
  vendor: PassportVendorID,
  file: File
): Promise<Result<PassportJob>> {
  try {
    const form = new FormData()
    form.append("file", file, file.name)
    const url = `${getAPIBaseURL()}/api/v5/passport/import?vendor=${encodeURIComponent(vendor)}`
    const response = await fetchWithDittoHeaders(url, {
      method: "POST",
      body: form,
    })
    if (response.status === 401) {
      return { err: new AuthRequiredError() }
    }
    const text = await response.text()
    if (!response.ok) {
      return { err: parseDittoErrorResponse(response, text) }
    }
    let raw: unknown
    try {
      raw = JSON.parse(text)
    } catch (parseErr) {
      return {
        err: new ResponseValidationError(
          "Invalid passport response: malformed JSON",
          { cause: parseErr, bodyText: text }
        ),
      }
    }
    const parsed = PassportJobSchema.safeParse(raw)
    if (!parsed.success) {
      return {
        err: new ResponseValidationError(
          `Invalid passport response: ${parsed.error.message}`,
          { cause: parsed.error }
        ),
      }
    }
    return { ok: parsed.data }
  } catch (error) {
    return {
      err: error instanceof Error ? error : new Error("Unknown upload error"),
    }
  }
}

/**
 * Convenience: poll a passport job until it leaves a non-terminal state or
 * the predicate returns true. Returns the latest job snapshot (or the most
 * recent error). The interval doubles up to a 4s ceiling so quick jobs don't
 * wait and long jobs don't hammer the server.
 */
export async function pollPassportJob(
  jobID: string,
  options: {
    until?: (job: PassportJob) => boolean
    timeoutMs?: number
    initialDelayMs?: number
  } = {}
): Promise<Result<PassportJob>> {
  const timeoutMs = options.timeoutMs ?? 5 * 60 * 1000
  let delay = options.initialDelayMs ?? 500
  const deadline = Date.now() + timeoutMs
  let last: Result<PassportJob> | undefined
  while (Date.now() < deadline) {
    last = await getPassportJob(jobID)
    if ("err" in last) return last
    const job = last.ok
    const terminal = job.status === "done" || job.status === "error"
    if (terminal || options.until?.(job)) return last
    await new Promise((resolve) => setTimeout(resolve, delay))
    delay = Math.min(delay * 1.5, 4000)
  }
  return last ?? { err: new Error("passport job polling timed out") }
}

/**
 * Returns approximate counts and zip size before downloading a passport export.
 */
export function getPassportExportEstimate(): Promise<
  Result<PassportExportEstimate>
> {
  return fetchDittoAPI(
    "/api/v5/passport/export/estimate",
    PassportExportEstimateSchema
  )
}

/**
 * Downloads a signed passport.zip for the authenticated user via POST.
 *
 * Uses parseDittoErrorResponse so 429 / 503 / 413 etc. surface as the
 * proper typed errors (with Retry-After / message extraction) instead of
 * an opaque DittoHTTPError string.
 */
export async function exportPassportZip(): Promise<Result<void>> {
  try {
    const url = `${getAPIBaseURL()}/api/v5/passport/export`
    const response = await fetchWithDittoHeaders(url, { method: "POST" })
    if (response.status === 401) {
      return { err: new AuthRequiredError() }
    }
    if (!response.ok) {
      const text = await response.text()
      return { err: parseDittoErrorResponse(response, text) }
    }
    const blob = await response.blob()
    downloadBlob(blob, "ditto-passport.zip")
    return { ok: undefined }
  } catch (error) {
    return {
      err: error instanceof Error ? error : new Error("Unknown export error"),
    }
  }
}

/**
 * Looks up a passport signing public key by KID. No auth required — the
 * verifier page at heyditto.ai/passport/verify uses this without a token.
 * Uses the typed error parser so a 404 looks the same as any other 4xx in
 * the rest of the app.
 */
export async function getPassportVerificationKey(
  kid: string
): Promise<Result<PassportVerificationKey>> {
  try {
    const url = `${getAPIBaseURL()}/api/v5/passport/verification-key/${encodeURIComponent(kid)}`
    const response = await fetch(url)
    const text = await response.text()
    if (!response.ok) {
      return { err: parseDittoErrorResponse(response, text) }
    }
    let raw: unknown
    try {
      raw = JSON.parse(text)
    } catch (parseErr) {
      return {
        err: new ResponseValidationError(
          "Invalid verification key response: malformed JSON",
          { cause: parseErr, bodyText: text }
        ),
      }
    }
    const parsed = PassportVerificationKeySchema.safeParse(raw)
    if (!parsed.success) {
      return {
        err: new ResponseValidationError(
          `Invalid verification key response: ${parsed.error.message}`,
          { cause: parsed.error }
        ),
      }
    }
    return { ok: parsed.data }
  } catch (error) {
    return {
      err:
        error instanceof Error
          ? error
          : new Error("Unknown verification key error"),
    }
  }
}
