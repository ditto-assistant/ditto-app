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

/**
 * Reports whether url is a remote HTTP(S) URL that could be an expired
 * presigned storage URL eligible for backend refresh (excluding blob:, data:,
 * relative paths, and same-origin/Ditto API URLs).
 */
export function isRefreshableStorageURL(url: string): boolean {
  const trimmed = url.trim()
  if (!trimmed || isDittoAPIURL(trimmed)) return false
  try {
    const parsed = new URL(trimmed)
    return parsed.protocol === "https:" || parsed.protocol === "http:"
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
