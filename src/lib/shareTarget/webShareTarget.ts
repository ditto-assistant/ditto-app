import { type IncomingShare, normalizeSharedFields } from "./incomingShare"

// Mirrors public/share-target-sw.js.
const SHARE_CACHE = "ditto-share-target"
const SHARE_PREFIX = "/__ditto-share/"
export const WEB_SHARE_PARAM = "ditto_share"
const SHARE_ID = /^[0-9a-f-]{36}$/i

type WebShareMeta = {
  id: string
  title?: string
  text?: string
  url?: string
  files?: number
  skippedFiles?: number
}

/** Set from the launch URL before the router reads it. */
let launchShare: { id: string } | { failed: true } | null = null

/**
 * The installed web app's share target lands on `/?ditto_share=<id>`. Take the
 * id out of the address before anything routes on it, the way the push launch
 * tap is captured, so a reload does not receive the same share again.
 */
export function captureWebShareLaunch(): void {
  const url = new URL(window.location.href)
  const raw = url.searchParams.get(WEB_SHARE_PARAM)
  if (raw === null) return
  url.searchParams.delete(WEB_SHARE_PARAM)
  window.history.replaceState(window.history.state, "", url)
  launchShare = SHARE_ID.test(raw)
    ? { id: raw.toLowerCase() }
    : { failed: true }
}

const entryUrl = (id: string, part: string) =>
  new URL(`${SHARE_PREFIX}${id}/${part}`, window.location.origin).href

/**
 * The share that opened this window, read out of Cache Storage and deleted.
 * `"failed"` means the service worker could not keep what was shared.
 */
export async function takeWebShareLaunch(): Promise<
  IncomingShare | "failed" | null
> {
  const launch = launchShare
  launchShare = null
  if (!launch) return null
  if ("failed" in launch) return "failed"
  if (typeof caches === "undefined") return "failed"
  const cache = await caches.open(SHARE_CACHE)
  const metaResponse = await cache.match(entryUrl(launch.id, "meta"))
  if (!metaResponse) return "failed"
  const meta = (await metaResponse.json()) as WebShareMeta
  const files: File[] = []
  let skipped = meta.skippedFiles ?? 0
  for (let index = 0; index < (meta.files ?? 0); index++) {
    const response = await cache.match(entryUrl(launch.id, `file-${index}`))
    if (!response) {
      skipped += 1
      continue
    }
    const blob = await response.blob()
    let name = "shared"
    try {
      name = decodeURIComponent(
        response.headers.get("X-Ditto-File-Name") ?? name
      )
    } catch {
      // Keep the fallback name.
    }
    files.push(
      new File([blob], name, {
        type: response.headers.get("Content-Type") || blob.type,
      })
    )
  }
  // Delete every entry for this share, including any written past the count.
  for (const request of await cache.keys()) {
    if (
      new URL(request.url).pathname.startsWith(`${SHARE_PREFIX}${launch.id}/`)
    )
      await cache.delete(request)
  }
  return {
    id: launch.id,
    source: "web",
    ...normalizeSharedFields(meta),
    files,
    skippedFiles: skipped,
  }
}

/** Test hook. */
export function resetWebShareLaunchForTest(): void {
  launchShare = null
}
