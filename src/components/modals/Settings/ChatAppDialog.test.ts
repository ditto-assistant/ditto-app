import { describe, expect, it } from "vitest"
import {
  connectorQRAlt,
  connectorQRInstructions,
  connectorQRIntro,
  devicePairingNeedsRestart,
} from "./ChatAppDialog"

describe("connector QR guidance", () => {
  it("directs Google Messages users to Android device pairing", () => {
    const connector = { id: "googlemessages", name: "Google Messages" }

    expect(connectorQRAlt(connector)).toBe(
      "Google Messages device-pairing QR code"
    )
    expect(connectorQRInstructions(connector)).toContain(
      "choose Device pairing, then QR code scanner"
    )
    expect(connectorQRIntro(connector)).toContain(
      "may not be available for every account or region"
    )
  })

  it("keeps WhatsApp linked-device instructions", () => {
    const connector = { id: "whatsapp", name: "WhatsApp" }

    expect(connectorQRAlt(connector)).toBe("WhatsApp linked-device QR code")
    expect(connectorQRInstructions(connector)).toContain("Link a device")
    expect(connectorQRIntro(connector)).toContain(
      "Your primary phone stays in control"
    )
  })
})

describe("device pairing retries", () => {
  it("starts a fresh flow after an expired server-side session", () => {
    expect(
      devicePairingNeedsRestart(
        new Error("HTTP 422: whatsapp: QR session expired — start again")
      )
    ).toBe(true)
    expect(
      devicePairingNeedsRestart(
        new Error("pairing reached a different backend instance")
      )
    ).toBe(true)
  })

  it("retries the same flow after a transient request failure", () => {
    expect(devicePairingNeedsRestart(new Error("Network request failed"))).toBe(
      false
    )
  })
})
