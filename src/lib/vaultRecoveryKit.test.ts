import { describe, expect, it } from "vitest"
import jsQR from "jsqr"
import { PNG } from "pngjs"
import { PDFDocument } from "pdf-lib"
import { recoveryPdf, recoveryPng, recoveryQr } from "./vaultRecoveryKit"

const code = `ditto_rec_${"0123456789abcdef".repeat(4)}`

describe("offline recovery kit", () => {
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

  it("creates a one-page printable PDF with the same QR", async () => {
    const bytes = await recoveryPdf(code, await recoveryQr(code))
    const pdf = await PDFDocument.load(bytes)
    expect(pdf.getPageCount()).toBe(1)
    expect(pdf.getTitle()).toBe("Ditto recovery kit")
    expect(pdf.getPage(0).getSize().width).toBeCloseTo(595.28)
  })
})
