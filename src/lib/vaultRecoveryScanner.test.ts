import { describe, expect, it } from "vitest"
import { PNG } from "pngjs"
import QRCode from "qrcode"
import { decodeRecoveryPixels, parseRecoveryScan } from "./vaultRecoveryScanner"

const code = `ditto_rec_${"0123456789abcdef".repeat(4)}`

describe("on-device recovery scanner", () => {
  it("accepts only complete raw recovery codes", () => {
    expect(parseRecoveryScan(`  ${code}\n`)).toBe(code)
    for (const value of [
      "",
      "ditto_rec_1234",
      code + "a",
      code.replace("a", "g"),
      `https://example.com/#${code}`,
      `<script>${code}</script>`,
    ]) {
      expect(parseRecoveryScan(value)).toBeNull()
    }
  })
  it.each([code, `https://example.com/#${code}`, "unrelated QR text"])(
    "decodes QR pixels and admits only recovery material",
    async (value) => {
      const png = PNG.sync.read(
        await QRCode.toBuffer(value, {
          width: 640,
          margin: 4,
          errorCorrectionLevel: "H",
        })
      )
      expect(
        await decodeRecoveryPixels(
          new Uint8ClampedArray(png.data),
          png.width,
          png.height
        )
      ).toBe(value === code ? code : null)
    }
  )
  it("ignores a blank camera frame", async () => {
    expect(
      await decodeRecoveryPixels(
        new Uint8ClampedArray(64 * 64 * 4).fill(255),
        64,
        64
      )
    ).toBeNull()
  })
})
