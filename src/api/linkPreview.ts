import { z } from "zod"
import { fetchDittoAPI } from "@/lib/fetchDittoAPI"
import { isPreviewableLinkUrl, isSafePreviewMediaUrl } from "@/lib/linkPreview"

export const LINK_PREVIEW_PATH = "/api/v5/links/preview"
export const LINK_PREVIEW_TIMEOUT_MS = 5000

const CACHE_MAX_ENTRIES = 256
const CACHE_HIT_TTL_MS = 15 * 60 * 1000
const CACHE_MISS_TTL_MS = 2 * 60 * 1000

export const LinkPreviewResponseSchema = z.object({
  url: z.string(),
  resolvedUrl: z.string().optional(),
  domain: z.string(),
  title: z.string().optional(),
  description: z.string().optional(),
  image: z.string().optional(),
  favicon: z.string().optional(),
  siteName: z.string().optional(),
  author: z.string().optional(),
  provider: z.string().optional(),
  kind: z.string().optional(),
  ref: z.string().optional(),
  isIntent: z.boolean().optional(),
  intentAction: z.string().optional(),
  intentText: z.string().optional(),
  fetched: z.boolean().default(false),
})

export type LinkPreviewData = z.infer<typeof LinkPreviewResponseSchema>

interface CacheEntry {
  data: LinkPreviewData | null
  expiresAt: number
}

const previewCache = new Map<string, CacheEntry>()
const inflightRequests = new Map<string, Promise<LinkPreviewData | null>>()

function sanitizePreview(data: LinkPreviewData): LinkPreviewData {
  return {
    ...data,
    image: isSafePreviewMediaUrl(data.image) ? data.image : undefined,
    favicon: isSafePreviewMediaUrl(data.favicon) ? data.favicon : undefined,
  }
}

function setCacheEntry(
  key: string,
  data: LinkPreviewData | null,
  now = Date.now()
) {
  if (previewCache.has(key)) {
    previewCache.delete(key)
  }
  while (previewCache.size >= CACHE_MAX_ENTRIES) {
    const oldest = previewCache.keys().next().value
    if (oldest === undefined) break
    previewCache.delete(oldest)
  }
  const ttl = data?.fetched ? CACHE_HIT_TTL_MS : CACHE_MISS_TTL_MS
  previewCache.set(key, { data, expiresAt: now + ttl })
}

/**
 * Synchronous cache read for a URL.
 * - `undefined`: not cached (or expired)
 * - `null`: previous fetch failed or timed out (within negative-cache TTL)
 * - `LinkPreviewData`: cached metadata payload
 */
export function getCachedLinkPreview(
  url: string,
  now = Date.now()
): LinkPreviewData | null | undefined {
  const entry = previewCache.get(url)
  if (!entry) return undefined
  if (now >= entry.expiresAt) {
    previewCache.delete(url)
    return undefined
  }
  return entry.data
}

/** Test-only helper to reset in-memory preview cache and in-flight map. */
export function clearLinkPreviewCache(): void {
  previewCache.clear()
  inflightRequests.clear()
}

export interface FetchLinkPreviewOptions {
  timeoutMs?: number
  signal?: AbortSignal
}

/**
 * Fetches Open Graph / oEmbed preview metadata for a public HTTP(S) URL via
 * `GET /api/v5/links/preview`, with bounded timeout, in-memory TTL caching,
 * and in-flight request deduplication so re-renders never refetch.
 *
 * Returns `null` on failure or timeout so callers render a compact fallback
 * row rather than throwing or showing a blank card.
 */
export async function fetchLinkPreview(
  rawUrl: string,
  options: FetchLinkPreviewOptions = {}
): Promise<LinkPreviewData | null> {
  const url = rawUrl.trim()
  if (!isPreviewableLinkUrl(url)) return null

  const cached = getCachedLinkPreview(url)
  if (cached !== undefined) return cached

  const existing = inflightRequests.get(url)
  if (existing) return existing

  const timeoutMs = options.timeoutMs ?? LINK_PREVIEW_TIMEOUT_MS
  const request = (async (): Promise<LinkPreviewData | null> => {
    const controller = new AbortController()
    const timer = setTimeout(() => controller.abort(), timeoutMs)
    const externalSignal = options.signal
    const onExternalAbort = () => controller.abort()
    if (externalSignal) {
      if (externalSignal.aborted) {
        controller.abort()
      } else {
        externalSignal.addEventListener("abort", onExternalAbort, {
          once: true,
        })
      }
    }

    try {
      const result = await fetchDittoAPI(
        `${LINK_PREVIEW_PATH}?url=${encodeURIComponent(url)}`,
        LinkPreviewResponseSchema,
        { signal: controller.signal }
      )
      if (result.err !== undefined || !result.ok) {
        setCacheEntry(url, null)
        return null
      }
      const clean = sanitizePreview(result.ok)
      setCacheEntry(url, clean)
      return clean
    } catch {
      setCacheEntry(url, null)
      return null
    } finally {
      clearTimeout(timer)
      externalSignal?.removeEventListener("abort", onExternalAbort)
      inflightRequests.delete(url)
    }
  })()

  inflightRequests.set(url, request)
  return request
}
