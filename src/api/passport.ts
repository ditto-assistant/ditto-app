import type { User } from "firebase/auth"
import { z } from "zod"
import { downloadBlob } from "@/lib/artifactDownloads"
import { fetchDittoAPI, parseDittoErrorResponse } from "@/lib/fetchDittoAPI"
import { passkeyProofHeaders } from "@/lib/confirmIdentity"
import {
  fetchWithDittoHeaders,
  fetchWithDittoHeadersForUser,
} from "@/lib/fetch"
import { getAPIBaseURL } from "@/firebaseConfig"
import { Result } from "@/types/common"
import { AuthRequiredError, ResponseValidationError } from "@/types/errors"

// Mirrors the backend's MaxUploadBytes (200 MiB). Enforced client-side so an
// oversized upload is rejected before the multipart round-trip — and, for the
// folder/zip path, before zipFilesToFile reads every file into memory (which
// could OOM the tab on a multi-GB vault).
export const MAX_PASSPORT_UPLOAD_BYTES = 200 * 1024 * 1024

/** As the given account, or as the active one. */
const fetchAs = (user: User | undefined, url: string, options: RequestInit) =>
  user
    ? fetchWithDittoHeadersForUser(user, url, options)
    : fetchWithDittoHeaders(url, options)

/** Pin a multi-step import to its original authenticated principal. */
interface ImportRequest {
  user: User
  signal?: AbortSignal
}

export const PassportVendorIDSchema = z.enum([
  "chatgpt",
  "claude",
  "claude_code",
  "gemini",
  "paste",
  "ditto",
  "markdown",
  "obsidian",
  "joplin",
  "perplexity",
  "google_keep",
  "apple_notes",
  "grok",
])
export type PassportVendorID = z.infer<typeof PassportVendorIDSchema>

export const PassportVendorSchema = z.object({
  id: PassportVendorIDSchema,
  label: z.string(),
})
export type PassportVendor = z.infer<typeof PassportVendorSchema>

/**
 * The vendor list drops ids this client does not know instead of failing the
 * whole response: the backend can deploy a new adapter before an installed app
 * updates, and one unknown id must not empty the import dropdown.
 */
export const PassportVendorListSchema = z
  .array(z.object({ id: z.string(), label: z.string() }))
  .transform((vendors): PassportVendor[] =>
    vendors.flatMap((v) => {
      const id = PassportVendorIDSchema.safeParse(v.id)
      return id.success ? [{ id: id.data, label: v.label }] : []
    })
  )

export const PassportJobStatusSchema = z.enum([
  "parsing",
  "preview_ready",
  "committing",
  // export jobs use "running" while the signed zip is built and uploaded
  "running",
  "done",
  "error",
])
export type PassportJobStatus = z.infer<typeof PassportJobStatusSchema>

export const PassportJobKindSchema = z.enum(["import", "export"])
export type PassportJobKind = z.infer<typeof PassportJobKindSchema>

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
  // How many memories matched a credential pattern during the parse. Optional
  // + default 0 so a backend that predates the scanner still validates.
  flagged: z.number().int().nonnegative().optional().default(0),
})
export type PassportCounts = z.infer<typeof PassportCountsSchema>

export const PassportJobSchema = z.object({
  id: z.string(),
  // import | export. Optional + default keeps older import-only responses valid.
  kind: PassportJobKindSchema.optional().default("import"),
  // export jobs carry an empty vendor; keep the enum for imports but tolerate "".
  vendor: z
    .union([PassportVendorIDSchema, z.literal("")])
    .optional()
    .default(""),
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
  // size of a finished export artifact (export jobs only)
  output_bytes: z.number().int().nonnegative().optional().default(0),
  created_at: z.coerce.date(),
  updated_at: z.coerce.date(),
})
export type PassportJob = z.infer<typeof PassportJobSchema>

export const PassportExportEstimateSchema = z.object({
  memories: z.number().int().nonnegative(),
  subjects: z.number().int().nonnegative(),
  subject_links: z.number().int().nonnegative(),
  approx_bytes: z.number().int().nonnegative(),
  encrypted: z.boolean().optional(),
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
export function listPassportVendors(
  request?: ImportRequest
): Promise<Result<PassportVendor[]>> {
  return fetchDittoAPI(
    "/api/v5/passport/vendors",
    PassportVendorListSchema,
    request
  )
}

/**
 * Polls a passport job for its current status, counts, and (when preview is
 * ready) sample sessions.
 */
export function getPassportJob(
  jobID: string,
  request?: ImportRequest
): Promise<Result<PassportJob>> {
  return fetchDittoAPI(
    `/api/v5/passport/jobs/${encodeURIComponent(jobID)}`,
    PassportJobSchema,
    {
      ...request,
      cache: "no-store",
    }
  )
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
  opts: CommitPassportOptions = {},
  // The active knowledge graph alias ("main"/omitted = main KG). When set to an
  // app/dedicated graph, the commit writes the imported memories into THAT graph.
  kg?: string,
  request?: ImportRequest
): Promise<Result<PassportJob>> {
  const body =
    opts.includeSessions && opts.includeSessions.length > 0
      ? { includeSessions: opts.includeSessions }
      : undefined
  const base = `/api/v5/passport/jobs/${encodeURIComponent(jobID)}/commit`
  const url =
    kg && kg !== "main" ? `${base}?kg=${encodeURIComponent(kg)}` : base
  return fetchDittoAPI(url, PassportJobSchema, {
    ...request,
    method: "POST",
    body,
  })
}

/**
 * Uploads a passport payload (e.g. a ChatGPT export ZIP) to the backend for
 * preview. fetchDittoAPI passes FormData through without setting a content type.
 */
export async function uploadPassportImport(
  vendor: PassportVendorID,
  file: File,
  // The active knowledge graph alias ("main"/omitted = main KG). Targets the
  // import preview (and therefore the eventual commit) at that graph.
  kg?: string,
  request?: ImportRequest
): Promise<Result<PassportJob>> {
  const form = new FormData()
  form.append("file", file, file.name)
  const params = new URLSearchParams({ vendor })
  if (kg && kg !== "main") params.set("kg", kg)
  return fetchDittoAPI(`/api/v5/passport/import?${params}`, PassportJobSchema, {
    ...request,
    method: "POST",
    body: form,
  })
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
    request?: ImportRequest
    onProgress?: (job: PassportJob) => void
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
    if (options.request?.signal?.aborted)
      return { err: new DOMException("Aborted", "AbortError") }
    last = await getPassportJob(jobID, options.request)
    if ("err" in last) return last
    const job = last.ok
    if (!job)
      return { err: new ResponseValidationError("Missing passport job") }
    options.onProgress?.(job)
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
export function getPassportExportEstimate(
  // The active knowledge graph alias ("main"/omitted = main KG). Scopes the
  // estimate to the memories/subjects/links in THAT graph.
  kg?: string
): Promise<Result<PassportExportEstimate>> {
  const base = "/api/v5/passport/export/estimate"
  const url =
    kg && kg !== "main" ? `${base}?kg=${encodeURIComponent(kg)}` : base
  return fetchDittoAPI(url, PassportExportEstimateSchema)
}

/**
 * Starts an asynchronous, signed passport export. The backend runs the build +
 * sign + upload as an observable Cloud Run Job (or in-process locally) and
 * returns the job in `running`. Poll {@link pollPassportJob} and, once the
 * status is `done`, fetch the file with {@link downloadPassportExport}.
 *
 * Manual fetch (rather than fetchDittoAPI) so 429 / 503 / 413 surface as typed
 * Ditto errors with Retry-After extraction.
 */
export async function startPassportExport(
  // The active knowledge graph alias ("main"/omitted = main KG). The signed
  // passport then covers THAT graph's memories.
  kg?: string,
  user?: User,
  passkeyProof?: string
): Promise<Result<PassportJob>> {
  try {
    const base = `${getAPIBaseURL()}/api/v5/passport/export`
    const url =
      kg && kg !== "main" ? `${base}?kg=${encodeURIComponent(kg)}` : base
    const response = await fetchAs(user, url, {
      method: "POST",
      headers: passkeyProofHeaders(passkeyProof),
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
          { cause: parseErr }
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
      err: error instanceof Error ? error : new Error("Unknown export error"),
    }
  }
}

/**
 * Downloads the signed passport.zip produced by a completed export job and
 * triggers a browser save. Call only after the job reaches `done`.
 *
 * Uses parseDittoErrorResponse so 404 / 409 (not ready) / 503 surface as typed
 * errors instead of an opaque HTTP string.
 */
export async function downloadPassportExport(
  jobID: string,
  user?: User
): Promise<Result<void>> {
  try {
    const url = `${getAPIBaseURL()}/api/v5/passport/export/${encodeURIComponent(jobID)}/download`
    const response = await fetchAs(user, url, { method: "GET" })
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
    const response = await fetchWithDittoHeaders(url)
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
          { cause: parseErr }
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

/** Foreground unlock: credentials are not placed in the import job. */
export async function unlockPassport(
  file: File,
  credential: string,
  request?: ImportRequest
): Promise<Result<File>> {
  try {
    const form = new FormData()
    form.append("file", file)
    const recovery = /^ditto_rec_[0-9a-f]{64}$/.test(credential.trim())
    form.append("credential", recovery ? credential.trim() : credential)
    form.append("recovery", String(recovery))
    const url = `${getAPIBaseURL()}/api/v5/passport/unlock`
    const options = { method: "POST", body: form, signal: request?.signal }
    const response = request
      ? await fetchWithDittoHeadersForUser(request.user, url, options)
      : await fetchWithDittoHeaders(url, options)
    if (response.status === 401) return { err: new AuthRequiredError() }
    if (!response.ok)
      return { err: parseDittoErrorResponse(response, await response.text()) }
    return {
      ok: new File([await response.blob()], "ditto-passport.zip", {
        type: "application/zip",
      }),
    }
  } catch (error) {
    return {
      err:
        error instanceof Error ? error : new Error("Could not unlock passport"),
    }
  }
}
