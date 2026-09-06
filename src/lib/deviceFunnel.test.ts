import { describe, expect, it } from "vitest"
import { deviceFunnelLabel } from "./deviceFunnel"

describe("deviceFunnelLabel", () => {
  it("names the harness from the /device destination's intent", () => {
    expect(
      deviceFunnelLabel(
        "/device?code=ABCD-1234&intent=claude&client=heyditto-cli"
      )
    ).toBe("Claude Code")
    expect(deviceFunnelLabel("/device?code=ABCD-1234&intent=codex")).toBe(
      "Codex"
    )
  })

  it("falls back to the CLI for login or unknown intents", () => {
    expect(deviceFunnelLabel("/device?code=ABCD-1234")).toBe("the Ditto CLI")
    expect(deviceFunnelLabel("/device?intent=bogus")).toBe("the Ditto CLI")
  })

  it("accepts the encoded form AuthenticatedRoute produces", () => {
    expect(
      deviceFunnelLabel(
        encodeURIComponent("/device?code=ABCD-1234&intent=claude&host=mac")
      )
    ).toBe("Claude Code")
  })

  it("ignores non-device destinations", () => {
    expect(deviceFunnelLabel("")).toBe("")
    expect(deviceFunnelLabel("/companies/join/abc")).toBe("")
    expect(deviceFunnelLabel("/mcp/newkey?intent=claude")).toBe("")
  })
})
