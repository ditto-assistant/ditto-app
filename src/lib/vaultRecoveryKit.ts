/** Recovery material stays on-device. Never send it to a QR service or URL. */
export async function recoveryQr(code: string): Promise<string> {
  const { default: QRCode } = await import("qrcode")
  return QRCode.toDataURL(code, {
    errorCorrectionLevel: "H",
    margin: 4,
    width: 640,
    color: { dark: "#000000", light: "#ffffff" },
  })
}

/** Decode the locally generated PNG without invoking fetch or accepting URLs. */
export function recoveryPng(qr: string): Blob {
  const prefix = "data:image/png;base64,"
  if (!qr.startsWith(prefix)) throw new Error("Expected a local recovery PNG")
  const bytes = Uint8Array.from(atob(qr.slice(prefix.length)), (char) =>
    char.charCodeAt(0)
  )
  return new Blob([bytes], { type: "image/png" })
}

/** One printable page. The QR contains plain text, never a link with a secret. */
export async function recoveryPdf(
  code: string,
  qr: string
): Promise<Uint8Array> {
  // Use the self-contained browser ESM build: Vite 8/Rolldown currently
  // miscompiles pdf-lib's legacy tslib dependency through its package entry.
  const { PDFDocument, StandardFonts, rgb } =
    await import("pdf-lib/dist/pdf-lib.esm.js")
  const doc = await PDFDocument.create()
  const page = doc.addPage([595.28, 841.89])
  const font = await doc.embedFont(StandardFonts.Helvetica)
  const bold = await doc.embedFont(StandardFonts.HelveticaBold)
  const mono = await doc.embedFont(StandardFonts.Courier)
  doc.setTitle("Ditto recovery kit")
  // Fixed English print copy avoids corrupt glyphs in PDF standard fonts.
  // The surrounding app controls remain translated as usual.
  page.drawText("Ditto recovery kit", { x: 48, y: 775, size: 26, font: bold })
  page.drawText(
    "Keep this private. Anyone with this code can unlock your vault.",
    {
      x: 48,
      y: 738,
      size: 11,
      font,
      color: rgb(0.6, 0.15, 0.1),
    }
  )
  const image = await doc.embedPng(qr)
  page.drawImage(image, { x: 157, y: 425, width: 280, height: 280 })
  page.drawText("Your recovery code", { x: 48, y: 397, size: 14, font: bold })
  const lines = code.match(/.{1,48}/g) ?? []
  lines.forEach((line, index) =>
    page.drawText(line, {
      x: 48,
      y: 371 - index * 18,
      size: 12,
      font: mono,
    })
  )
  const instructions = [
    "1. Save this PDF in a password manager, or print it and store it safely.",
    "2. If you forget your passphrase, open Ditto's vault recovery screen.",
    "3. Scan the QR code and paste its text, or type the code above.",
    "   The printed code wraps across lines; enter it without spaces.",
    "Do not share this kit or upload it to an online QR scanner.",
    "The QR code and printed text are two copies of the same secret.",
    "Ditto cannot show you this code again. Keep your passphrase safe too.",
  ]
  instructions.forEach((line, index) =>
    page.drawText(line, {
      x: 48,
      y: 290 - index * 23,
      size: 11,
      font,
    })
  )
  return doc.save()
}
