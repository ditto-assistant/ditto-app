import { z } from "zod"
import { fetchDittoAPIOrThrow } from "@/lib/fetchDittoAPI"
import { isDittoAPIURL } from "@/lib/pdfPreview"

export const RefreshStorageURLResponseSchema = z.object({
  url: z.string(),
  expiresAt: z.string(),
})

export type RefreshStorageURLResponse = z.infer<
  typeof RefreshStorageURLResponseSchema
>

const KNOWN_STORAGE_HOST_SUFFIXES = [
  "hippius.com",
  "backblazeb2.com",
  "amazonaws.com",
  "blob.core.windows.net",
  "storage.googleapis.com",
  "firebasestorage.googleapis.com",
] as const

function isKnownStorageHost(hostname: string): boolean {
  const lower = hostname.toLowerCase()
  return KNOWN_STORAGE_HOST_SUFFIXES.some(
    (suffix) => lower === suffix || lower.endsWith(`.${suffix}`)
  )
}

function hasPresignQueryParams(params: URLSearchParams): boolean {
  return (
    params.has("X-Amz-Signature") ||
    params.has("X-Amz-Algorithm") ||
    params.has("X-Goog-Signature") ||
    (params.has("sig") && params.has("se"))
  )
}

/**
 * Reports whether url looks like a Ditto-managed or presigned object-storage
 * URL eligible for backend refresh (excluding Ditto API URLs, relative paths,
 * blob:/data: URLs, and plain third-party HTTP(S) URLs).
 */
export function isRefreshableStorageURL(url: string): boolean {
  const trimmed = url.trim()
  if (!trimmed || isDittoAPIURL(trimmed)) return false
  try {
    const parsed = new URL(trimmed)
    if (parsed.protocol !== "https:" && parsed.protocol !== "http:") {
      return false
    }
    return (
      isKnownStorageHost(parsed.hostname) ||
      hasPresignQueryParams(parsed.searchParams)
    )
  } catch {
    return false
  }
}

/**
 * Requests a fresh presigned URL (or sealed capability URL) from the backend
 * for a Ditto-owned or caller-owned Hippius storage URL whose signature has
 * expired or been rejected. Gated behind FLAG_ARTIFACT_LINK_REFRESH.
 */
export function refreshStorageURL(
  url: string,
  options: { signal?: AbortSignal } = {}
): Promise<RefreshStorageURLResponse> {
  return fetchDittoAPIOrThrow(
    () => "/api/v5/storage/refresh-url",
    RefreshStorageURLResponseSchema,
    {
      method: "POST",
      body: { url },
      signal: options.signal,
    }
  )
}
