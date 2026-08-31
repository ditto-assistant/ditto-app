import { describe, expect, it } from "vitest"
import {
  connectorQRAlt,
  connectorQRInstructions,
  connectorQRIntro,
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
