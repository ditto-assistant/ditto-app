/**
 * Client-side image compression using OffscreenCanvas.
 *
 * LLM vision APIs typically downsample to ~1568px max, so uploading
 * full-resolution phone photos (4000x3000+, 3-12MB) wastes bandwidth
 * and tokens. This compresses images before upload.
 */

/** Default max dimension — matches common LLM vision API internal limit */
const DEFAULT_MAX_DIM = 1568

/** Default JPEG quality (0-1) */
const DEFAULT_QUALITY = 0.8

/**
 * Compress an image file by resizing and converting to JPEG.
 *
 * - Caps dimensions at `maxDim` (default 1568px)
 * - Converts to JPEG at the given `quality`
 * - Skips compression if the image is already small enough
 *   (both dimensions ≤ maxDim and file size ≤ 512KB)
 *
 * @returns A compressed File, or the original if no compression was needed.
 */
export async function compressImage(
  file: File,
  maxDim = DEFAULT_MAX_DIM,
  quality = DEFAULT_QUALITY
): Promise<File> {
  // Only compress raster image types
  if (
    !file.type.startsWith("image/") ||
    file.type === "image/gif" ||
    file.type === "image/svg+xml"
  ) {
    return file
  }

  const bitmap = await createImageBitmap(file)
  const { width, height } = bitmap

  // Skip if already within bounds and small enough
  const alreadySmall =
    width <= maxDim && height <= maxDim && file.size <= 512 * 1024
  if (alreadySmall) {
    bitmap.close()
    return file
  }

  const scale = Math.min(1, maxDim / Math.max(width, height))
  const targetWidth = Math.round(width * scale)
  const targetHeight = Math.round(height * scale)

  const canvas = new OffscreenCanvas(targetWidth, targetHeight)
  const ctx = canvas.getContext("2d")
  if (!ctx) {
    bitmap.close()
    return file
  }

  ctx.drawImage(bitmap, 0, 0, targetWidth, targetHeight)
  bitmap.close()

  const blob = await canvas.convertToBlob({ type: "image/jpeg", quality })
  const compressedName = file.name.replace(/\.\w+$/, ".jpg")
  return new File([blob], compressedName, { type: "image/jpeg" })
}
