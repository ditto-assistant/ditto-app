/**
 * In-page storage for files a demo visitor uploads. Presign handlers return
 * URLs under SIMULATOR_UPLOAD_ORIGIN; mockFetch's fetchPresignedUpload keeps
 * the bytes here, and later "presign for download" handlers resolve the same
 * key to an object URL the browser can actually display.
 */

export const SIMULATOR_UPLOAD_ORIGIN = "https://simulator-uploads.invalid"

const uploads = new Map<string, string>()

/** Key for an upload URL: its path without the leading slash. */
export const simulatorUploadKey = (url: string): string => {
  try {
    return new URL(url).pathname.replace(/^\/+/, "")
  } catch {
    return url
  }
}

export function recordSimulatorUpload(url: string, body: unknown): void {
  const key = simulatorUploadKey(url)
  if (
    typeof Blob !== "undefined" &&
    body instanceof Blob &&
    typeof URL.createObjectURL === "function"
  ) {
    const previous = uploads.get(key)
    if (previous) URL.revokeObjectURL(previous)
    uploads.set(key, URL.createObjectURL(body))
    return
  }
  uploads.set(key, "")
}

/** Object URL for an uploaded key (or a path ending in it), if any. */
export function simulatorUploadURL(keyOrPath: string): string | undefined {
  const direct = uploads.get(keyOrPath.replace(/^\/+/, ""))
  if (direct) return direct
  for (const [key, objectURL] of uploads) {
    if (objectURL && (keyOrPath.endsWith(key) || key.endsWith(keyOrPath)))
      return objectURL
  }
  return undefined
}
