import { decodeRecoveryPixels, parseRecoveryScan } from "./vaultRecoveryScanner"

/** Old kits split the secret into two lines; only join standalone hex continuations. */
export function recoveryCodesInText(text: string): string[] {
  const lines = text.split(/\r?\n/).map((line) => line.trim())
  const codes = new Set<string>()
  for (let index = 0; index < lines.length; index++) {
    if (!lines[index].startsWith("ditto_rec_")) continue
    let candidate = lines[index].replace(/\s/g, "")
    while (
      candidate.length < "ditto_rec_".length + 64 &&
      index + 1 < lines.length &&
      /^[0-9a-f\s]+$/.test(lines[index + 1])
    )
      candidate += lines[++index].replace(/\s/g, "")
    const code = parseRecoveryScan(candidate)
    if (code) codes.add(code)
  }
  return [...codes]
}

/** PDF bytes and rendered pages stay on-device. No URL, form, or upload API. */
export async function scanRecoveryPdf(
  file: File,
  signal?: AbortSignal
): Promise<string | null> {
  if (file.size > 8 * 1024 * 1024 || file.size === 0) return null
  signal?.throwIfAborted()
  const data = new Uint8Array(await file.arrayBuffer())
  if (new TextDecoder().decode(data.subarray(0, 5)) !== "%PDF-") return null
  const [pdfjs, { default: workerURL }] = await Promise.all([
    import("pdfjs-dist"),
    import("pdfjs-dist/build/pdf.worker.mjs?url"),
  ])
  signal?.throwIfAborted()
  pdfjs.GlobalWorkerOptions.workerSrc = workerURL
  const task = pdfjs.getDocument({
    data,
    useSystemFonts: false,
    useWorkerFetch: false,
    useWasm: false,
    maxImageSize: 4_000_000,
    stopAtErrors: true,
    verbosity: 0,
  })
  const abort = () => {
    void task.destroy()
  }
  signal?.addEventListener("abort", abort, { once: true })
  // Recovery kits are small. Cancel expensive/malformed files rather than hanging the form.
  const timeout = setTimeout(abort, 20_000)
  try {
    const pdf = await task.promise
    signal?.throwIfAborted()
    if (pdf.numPages > 3) return null
    const codes = new Set<string>()
    for (let number = 1; number <= pdf.numPages; number++) {
      const page = await pdf.getPage(number)
      const content = await page.getTextContent()
      signal?.throwIfAborted()
      for (const code of recoveryCodesInText(
        content.items.map((item) => ("str" in item ? item.str : "")).join("\n")
      ))
        codes.add(code)
      page.cleanup()
    }
    if (codes.size > 1) return null
    if (codes.size === 1) return [...codes][0]
    // Scanned/flattened kits have no text layer. Read their QR from bounded page pixels.
    for (let number = 1; number <= pdf.numPages; number++) {
      signal?.throwIfAborted()
      const page = await pdf.getPage(number)
      const base = page.getViewport({ scale: 1 })
      const viewport = page.getViewport({
        scale: Math.min(2, 1600 / Math.max(base.width, base.height)),
      })
      const canvas = document.createElement("canvas")
      canvas.width = Math.ceil(viewport.width)
      canvas.height = Math.ceil(viewport.height)
      const context = canvas.getContext("2d", { willReadFrequently: true })
      if (!context) return null
      try {
        // pdfjs-dist 6: RenderParameters accepts `canvas`, not `canvasContext`.
        await page.render({
          canvas,
          viewport,
          annotationMode: pdfjs.AnnotationMode.DISABLE,
        }).promise
        signal?.throwIfAborted()
        const pixels = context.getImageData(0, 0, canvas.width, canvas.height)
        const code = await decodeRecoveryPixels(
          pixels.data,
          pixels.width,
          pixels.height
        )
        signal?.throwIfAborted()
        if (code) codes.add(code)
      } finally {
        canvas.width = canvas.height = 0
        page.cleanup()
      }
    }
    return codes.size === 1 ? [...codes][0] : null
  } finally {
    clearTimeout(timeout)
    signal?.removeEventListener("abort", abort)
    await task.destroy()
  }
}
