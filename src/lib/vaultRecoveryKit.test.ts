import { describe, expect, it } from "vitest"
import jsQR from "jsqr"
import { PNG } from "pngjs"
import { PDFDocument } from "pdf-lib"
import {
  RECOVERY_KIT_INSTRUCTIONS,
  recoveryPdf,
  recoveryQr,
} from "./vaultRecoveryKit"

const code = `ditto_rec_${"0123456789abcdef".repeat(4)}`

describe("offline recovery kit", () => {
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

  // Read weeks later by someone locked out: it must name a place that exists
  // (Settings > Secrets, the "Use my recovery code" tab) and say that using
  // the code does not spend it, because the backend keeps it valid.
  it("prints directions to the recovery route that exists in the app", () => {
    const text = RECOVERY_KIT_INSTRUCTIONS.join(" ")
    expect(text).toMatch(/Settings > Secrets/)
    expect(text).toMatch(/Use my recovery code/)
    expect(text).not.toMatch(/vault recovery screen/)
    expect(text).toMatch(/does not use it up/)
    // Standard PDF fonts are WinAnsi; anything else corrupts the page.
    expect(/^[\x20-\x7e]*$/.test(text)).toBe(true)
  })
})
