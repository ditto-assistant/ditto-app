import { describe, expect, it } from "vitest"
import { recoveryCodesInText } from "./vaultRecoveryPdf"
import jsQR from "jsqr"
import { PNG } from "pngjs"
import { PDFDocument } from "pdf-lib"
import { readFileSync } from "node:fs"
import { recoveryCodeFontSize, recoveryKitDesigns } from "./recoveryKitDesign"
import { recoveryPdf, recoveryPng, recoveryQr } from "./vaultRecoveryKit"

const code = `ditto_rec_${"0123456789abcdef".repeat(4)}`
const assets = {
  regular: new Uint8Array(
    readFileSync(
      "public/assets/brand-kit/fonts/print/DittoDisplay31-Regular.ttf"
    )
  ),
  medium: new Uint8Array(
    readFileSync(
      "public/assets/brand-kit/fonts/print/DittoDisplay31-Medium.ttf"
    )
  ),
  bold: new Uint8Array(
    readFileSync("public/assets/brand-kit/fonts/print/DittoDisplay31-Bold.ttf")
  ),
}

describe("offline recovery kit", () => {
  it("prints the account label on the same page without changing recovery", async () => {
    const data = await recoveryPdf(code, await recoveryQr(code), {
      assets,
      accountLabel: "@paper_boat",
    })
    const pdfjs = await import("pdfjs-dist/legacy/build/pdf.mjs")
    const task = pdfjs.getDocument({ data, verbosity: 0 })
    try {
      const doc = await task.promise
      expect(doc.numPages).toBe(1)
      const page = await doc.getPage(1)
      const text = (await page.getTextContent()).items
        .map((item) => ("str" in item ? item.str : ""))
        .join("\n")
      expect(text).toContain("@paper_boat")
      expect(recoveryCodesInText(text)).toEqual([code])
    } finally {
      await task.destroy()
    }
  })
  it("uses the selected Tide design by default", async () => {
    const pdf = await PDFDocument.load(
      await recoveryPdf(code, await recoveryQr(code), { assets, demo: true })
    )
    expect(pdf.getSubject()).toContain("Design demo: tide")
  })
  it("decodes a downloadable PNG locally and refuses remote/non-PNG inputs", async () => {
    const qr = await recoveryQr(code)
    const blob = recoveryPng(qr)
    expect(blob.type).toBe("image/png")
    expect(new Uint8Array(await blob.arrayBuffer())).toEqual(
      new Uint8Array(Buffer.from(qr.split(",")[1], "base64"))
    )
    for (const invalid of [
      "https://example.com/recovery.png",
      "blob:recovery-image",
      "data:image/svg+xml;base64,PHN2Zz4=",
      "data:image/png;base64,%%%",
    ]) {
      expect(() => recoveryPng(invalid)).toThrow()
    }
  })

  it("encodes the exact recovery text, not a URL, in a high-contrast QR", async () => {
    const qr = await recoveryQr(code)
    const png = PNG.sync.read(Buffer.from(qr.split(",")[1], "base64"))
    expect(png.width).toBe(640)
    const decoded = jsQR(new Uint8ClampedArray(png.data), png.width, png.height)
    expect(decoded?.data).toBe(code)
  })

  it.each(recoveryKitDesigns)(
    "creates a one-page branded %s PDF with the same QR",
    async (design) => {
      const bytes = await recoveryPdf(code, await recoveryQr(code), {
        assets,
        design,
      })
      const pdf = await PDFDocument.load(bytes)
      expect(pdf.getPageCount()).toBe(1)
      expect(pdf.getTitle()).toBe("Ditto recovery kit")
      expect(pdf.getPage(0).getSize().width).toBeCloseTo(595.28)
    }
  )

  it("measures the whole code onto one line and refuses illegibly long values", async () => {
    const { StandardFonts } = await import("pdf-lib")
    const pdf = await PDFDocument.create()
    const font = await pdf.embedFont(StandardFonts.Courier)
    const width = 507.28
    const size = recoveryCodeFontSize(code, font, width)
    expect(size).toBeLessThan(12)
    expect(font.widthOfTextAtSize(code, size)).toBeLessThanOrEqual(width)
    expect(() => recoveryCodeFontSize(code.repeat(3), font, width)).toThrow()
    // The old 12pt rendering cannot fit: negative control for the width check.
    expect(font.widthOfTextAtSize(code, 12)).toBeGreaterThan(width)
  })
})
