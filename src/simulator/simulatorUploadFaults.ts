/**
 * Slow and failing attachment uploads for simulator QA (FB-84). The simulator
 * answers uploads in-process and instantly, so the composer's "uploading" and
 * "failed" states are otherwise impossible to see. Set from the console or a
 * probe:
 *
 *   window.__dittoSimUploadFault = { delayMs: 8000, failNames: ["bad.pdf"] }
 *
 * `delayMs` holds every upload request that long; `failNames` answers uploads
 * of those file names with `status` (default 503, which the queue retries
 * with backoff; use 403 for a permanent failure). Delete it to go back to
 * instant uploads.
 */

import { simulatorJSONResponse } from "./simulatorLatency"

export type SimulatorUploadFault = {
  delayMs?: number
  failNames?: string[]
  status?: number
}

declare global {
  interface Window {
    __dittoSimUploadFault?: SimulatorUploadFault
  }
}

const UPLOAD_PATH = /\/upload(\/presigned)?$/

function uploadName(body: unknown): string | undefined {
  if (typeof FormData !== "undefined" && body instanceof FormData) {
    const file = body.get("file")
    return file instanceof File ? file.name : undefined
  }
  if (typeof body === "string") {
    try {
      const parsed = JSON.parse(body) as { filename?: unknown }
      return typeof parsed.filename === "string" ? parsed.filename : undefined
    } catch {
      return undefined
    }
  }
  if (body && typeof body === "object" && "filename" in body) {
    const filename = (body as { filename?: unknown }).filename
    return typeof filename === "string" ? filename : undefined
  }
  return undefined
}

/**
 * Apply the configured fault to one mocked request. Resolves to a failure
 * Response for an upload that should fail, otherwise undefined after any
 * configured delay.
 */
export async function applySimulatorUploadFault(
  pathname: string,
  method: string,
  body: unknown,
  signal?: AbortSignal | null
): Promise<Response | undefined> {
  if (typeof window === "undefined") return undefined
  const fault = window.__dittoSimUploadFault
  if (!fault || method.toUpperCase() !== "POST") return undefined
  if (!UPLOAD_PATH.test(pathname)) return undefined
  if (fault.delayMs && fault.delayMs > 0) {
    await new Promise<void>((resolve, reject) => {
      const timer = setTimeout(resolve, fault.delayMs)
      signal?.addEventListener(
        "abort",
        () => {
          clearTimeout(timer)
          reject(signal.reason ?? new DOMException("Aborted", "AbortError"))
        },
        { once: true }
      )
    })
  }
  const name = uploadName(body)
  if (name && fault.failNames?.includes(name)) {
    const status = fault.status ?? 503
    return simulatorJSONResponse(
      { error: `Simulated upload failure (${status})` },
      { status }
    )
  }
  return undefined
}
