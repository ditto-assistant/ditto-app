/** Only raw Ditto recovery material is accepted. Never follow a scanned URL. */
export function parseRecoveryScan(value: string): string | null {
  const trimmed = value.trim()
  return /^ditto_rec_[0-9a-f]{64}$/.test(trimmed) ? trimmed : null
}

export async function decodeRecoveryPixels(
  data: Uint8ClampedArray,
  width: number,
  height: number
): Promise<string | null> {
  const { default: jsQR } = await import("jsqr")
  const result = jsQR(data, width, height, { inversionAttempts: "dontInvert" })
  return result ? parseRecoveryScan(result.data) : null
}

/** Bounded canvas work; the scanner never stores images or recovery material. */
export function recoveryFrame(
  source: CanvasImageSource,
  width: number,
  height: number
): ImageData | null {
  if (!width || !height) return null
  const scale = Math.min(1, 1024 / Math.max(width, height))
  const canvas = document.createElement("canvas")
  canvas.width = Math.max(1, Math.round(width * scale))
  canvas.height = Math.max(1, Math.round(height * scale))
  const context = canvas.getContext("2d", { willReadFrequently: true })
  if (!context) return null
  context.drawImage(source, 0, 0, canvas.width, canvas.height)
  return context.getImageData(0, 0, canvas.width, canvas.height)
}

export async function scanRecoveryImage(file: File): Promise<string | null> {
  if (
    file.size > 8 * 1024 * 1024 ||
    !["image/png", "image/jpeg", "image/webp"].includes(file.type)
  )
    return null
  const url = URL.createObjectURL(file)
  try {
    const image = new Image()
    image.src = url
    await image.decode()
    const frame = recoveryFrame(image, image.naturalWidth, image.naturalHeight)
    return frame
      ? await decodeRecoveryPixels(frame.data, frame.width, frame.height)
      : null
  } finally {
    URL.revokeObjectURL(url)
  }
}
