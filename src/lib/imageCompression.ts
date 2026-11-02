/**
 * Client-side image compression using OffscreenCanvas.
 *
 * LLM vision APIs typically downsample to ~1568px max, so uploading
 * full-resolution phone photos (4000x3000+, 3-12MB) wastes bandwidth
 * and tokens. This compresses images before upload.
 *
 * Robustness note (#1726): compression is only a bandwidth/token
 * optimization — it must never block an otherwise-valid upload. Some
 * Android/Pixel screenshots fail to decode via `createImageBitmap`
 * ("The source image could not be decoded.") inside the native WebView.
 * We therefore (a) fall back to the more lenient `<img>` element decoder,
 * and (b) if decoding/encoding fails entirely, return the original file
 * so the upload still goes through.
 */

/** Default max dimension — matches common LLM vision API internal limit */
const DEFAULT_MAX_DIM = 1568

/** Default JPEG quality (0-1) */
const DEFAULT_QUALITY = 0.8

/** Skip-compression size threshold: images at/under this stay untouched */
const SKIP_SIZE_BYTES = 512 * 1024

/** A decoded image plus the metadata/cleanup we need to render it. */
interface DecodedImage {
  source: CanvasImageSource
  width: number
  height: number
  release: () => void
}

/**
 * Delay (ms) before retrying a failed `createImageBitmap`. Android picks a
 * screenshot from a content provider whose bytes may not be materialized on
 * the first read; a brief pause lets them land.
 */
const DECODE_RETRY_DELAY_MS = 150

function delay(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms))
}

/** Single `createImageBitmap` attempt; resolves null instead of throwing. */
async function tryCreateImageBitmap(file: File): Promise<DecodedImage | null> {
  if (typeof createImageBitmap !== "function") return null
  try {
    const bitmap = await createImageBitmap(file)
    return {
      source: bitmap,
      width: bitmap.width,
      height: bitmap.height,
      release: () => bitmap.close(),
    }
  } catch (err) {
    console.warn("compressImage: createImageBitmap failed:", err)
    return null
  }
}

/**
 * Decode a file into something we can draw to a canvas.
 *
 * Strategy (each step handles a real failure mode seen on Android/Pixel):
 *  1. `createImageBitmap` — fast, off-main-thread happy path.
 *  2. Retry `createImageBitmap` after a short delay — screenshots routinely
 *     fail the *first* decode then succeed on retry (users work around this
 *     today by detaching and re-attaching the image). The delay lets the
 *     content-provider bytes materialize.
 *  3. `<img>` element decoder — more lenient; handles some encodings that
 *     `createImageBitmap` rejects with "The source image could not be decoded."
 */
async function decodeImage(file: File): Promise<DecodedImage> {
  const first = await tryCreateImageBitmap(file)
  if (first) return first

  await delay(DECODE_RETRY_DELAY_MS)
  const second = await tryCreateImageBitmap(file)
  if (second) return second

  const img = await loadImageElement(file)
  return {
    source: img,
    width: img.naturalWidth || img.width,
    height: img.naturalHeight || img.height,
    release: () => {},
  }
}

/** Decode via an `<img>` element + object URL (lenient browser decoder). */
function loadImageElement(file: File): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(file)
    const img = new Image()
    img.onload = () => {
      URL.revokeObjectURL(url)
      resolve(img)
    }
    img.onerror = () => {
      URL.revokeObjectURL(url)
      reject(new Error("The source image could not be decoded."))
    }
    img.src = url
  })
}

/**
 * Render a decoded image to a JPEG blob, scaling to the target dimensions.
 *
 * Uses `OffscreenCanvas` when available, falling back to a regular
 * `<canvas>` element for older native WebViews. Returns `null` if no
 * 2D context can be obtained.
 */
async function renderToJpegBlob(
  decoded: DecodedImage,
  targetWidth: number,
  targetHeight: number,
  quality: number
): Promise<Blob | null> {
  if (typeof OffscreenCanvas === "function") {
    const canvas = new OffscreenCanvas(targetWidth, targetHeight)
    const ctx = canvas.getContext("2d")
    if (!ctx) return null
    ctx.drawImage(decoded.source, 0, 0, targetWidth, targetHeight)
    return canvas.convertToBlob({ type: "image/jpeg", quality })
  }

  const canvas = document.createElement("canvas")
  canvas.width = targetWidth
  canvas.height = targetHeight
  const ctx = canvas.getContext("2d")
  if (!ctx) return null
  ctx.drawImage(decoded.source, 0, 0, targetWidth, targetHeight)
  return new Promise((resolve) =>
    canvas.toBlob((blob) => resolve(blob), "image/jpeg", quality)
  )
}

/**
 * Compress an image file by resizing and converting to JPEG.
 *
 * - Caps dimensions at `maxDim` (default 1568px)
 * - Converts to JPEG at the given `quality`
 * - Skips compression if the image is already small enough
 *   (both dimensions ≤ maxDim and file size ≤ 512KB)
 * - Falls back to the original file if decoding or encoding fails, so a
 *   compression hiccup never blocks the upload (#1726).
 *
 * @returns A compressed File, or the original if no compression was needed
 *   or possible.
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

  let decoded: DecodedImage
  try {
    decoded = await decodeImage(file)
  } catch (err) {
    // Could not decode at all (e.g. a Pixel screenshot the WebView refuses to
    // decode). Upload the original untouched rather than failing the whole
    // attachment — the bytes are still a valid image for the server.
    console.warn(
      "compressImage: could not decode image, uploading original:",
      err
    )
    return file
  }

  try {
    const { width, height } = decoded

    // Skip if already within bounds and small enough
    const alreadySmall =
      width <= maxDim && height <= maxDim && file.size <= SKIP_SIZE_BYTES
    if (alreadySmall) {
      return file
    }

    const scale = Math.min(1, maxDim / Math.max(width, height))
    const targetWidth = Math.round(width * scale)
    const targetHeight = Math.round(height * scale)

    const blob = await renderToJpegBlob(
      decoded,
      targetWidth,
      targetHeight,
      quality
    )
    if (!blob) {
      return file
    }

    const compressedName = file.name.replace(/\.\w+$/, ".jpg")
    return new File([blob], compressedName, { type: "image/jpeg" })
  } catch (err) {
    // Encoding failed (e.g. canvas tainted / convertToBlob threw). Upload the
    // original rather than failing the attachment.
    console.warn("compressImage: encoding failed, uploading original:", err)
    return file
  } finally {
    decoded.release()
  }
}
