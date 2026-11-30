import { describe, expect, it } from "vitest"
import {
  clearDesktopObsidianLease,
  desktopObsidianLease,
  setDesktopObsidianLease,
  withDesktopObsidianMetadata,
} from "./desktopObsidianTools"

describe("desktopObsidianTools", () => {
  it("scopes leases to account and API base and strips stale metadata leases", () => {
    setDesktopObsidianLease(
      "u1",
      "lease-123",
      "https://api.heyditto.ai",
      () => "u1"
    )
    expect(desktopObsidianLease("https://api.heyditto.ai", "u1")).toBe(
      "lease-123"
    )
    expect(desktopObsidianLease("https://other.heyditto.ai", "u1")).toBe("")
    expect(desktopObsidianLease("https://api.heyditto.ai", "u2")).toBe("")

    const metadata = { custom: "kept", desktopObsidianLease: "stale" }
    expect(
      withDesktopObsidianMetadata(metadata, "https://api.heyditto.ai", "u1")
    ).toEqual({ custom: "kept", desktopObsidianLease: "lease-123" })
    expect(metadata.desktopObsidianLease).toBe("stale")

    clearDesktopObsidianLease("u1")
    expect(
      withDesktopObsidianMetadata(metadata, "https://api.heyditto.ai", "u1")
    ).toEqual({ custom: "kept" })
  })
})
