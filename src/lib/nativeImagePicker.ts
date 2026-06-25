/**
 * Native image picker (Capacitor).
 *
 * On native iOS/Android, the web `<input type="file">` hands back a `File`
 * backed by a `content://` URI whose bytes may not be materialized on the
 * first read — the root cause of the "The source image could not be decoded."
 * failures on Android/Pixel screenshots (#1726). The native picker reads the
 * selected photo through the OS layer and exposes a fully-materialized
 * `webPath` the WebView can read directly, sidestepping that race.
 *
 * Returns plain `File` objects so the existing upload/compression pipeline
 * (`uploadImage` → `compressImage`) is unchanged.
 */

import { Camera } from "@capacitor/camera"

/** Capacitor throws a message like "User cancelled photos app" on cancel. */
function isCancellation(err: unknown): boolean {
  const message = err instanceof Error ? err.message : String(err)
  return /cancel/i.test(message)
}

/** Fetch the bytes behind a picked photo's webPath into a typed File. */
async function galleryPhotoToFile(
  webPath: string,
  format: string,
  index: number
): Promise<File> {
  const response = await fetch(webPath)
  const blob = await response.blob()
  const ext = (format || "jpg").toLowerCase()
  const type = blob.type || `image/${ext}`
  const name = `image-${Date.now()}-${index}.${ext}`
  return new File([blob], name, { type })
}

/**
 * Open the native multi-image gallery picker and return the selected images
 * as `File` objects.
 *
 * - Returns `[]` when the user cancels (no error surfaced).
 * - Skips any individual photo whose bytes can't be read, rather than failing
 *   the whole selection.
 * - Re-throws non-cancellation errors (e.g. the plugin isn't available because
 *   the native project hasn't been synced) so the caller can fall back to the
 *   web file input.
 */
export async function pickNativeImages(): Promise<File[]> {
  let result: Awaited<ReturnType<typeof Camera.pickImages>>
  try {
    // quality: 100 — we keep the original; downscaling happens later in
    // compressImage so behavior matches the web path.
    result = await Camera.pickImages({ quality: 100 })
  } catch (err) {
    if (isCancellation(err)) return []
    throw err
  }

  const files: File[] = []
  for (const [index, photo] of result.photos.entries()) {
    try {
      files.push(await galleryPhotoToFile(photo.webPath, photo.format, index))
    } catch (err) {
      console.warn("pickNativeImages: failed to read a picked photo:", err)
    }
  }
  return files
}
