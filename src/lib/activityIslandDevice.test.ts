import { describe, expect, it } from "vitest"
import {
  resolveActivityIslandDeviceContext,
  resolveActivityIslandPresentationMode,
} from "./activityIslandDevice"

describe("resolveActivityIslandDeviceContext", () => {
  it.each([
    ["ios", "native-ios", true, true],
    ["android", "native-android", true, true],
    ["pwa", "pwa", false, true],
    ["web", "web", false, false],
  ] as const)(
    "classifies %s without inventing a physical presentation",
    (platform, runtime, isNative, safeAreaAware) => {
      expect(resolveActivityIslandDeviceContext(platform)).toEqual({
        runtime,
        isNative,
        safeAreaAware,
      })
    }
  )
})

describe("resolveActivityIslandPresentationMode", () => {
  it("waits for the native iOS hardware capability before choosing a pill", () => {
    expect(resolveActivityIslandPresentationMode("ios", undefined)).toBe(
      "resolving"
    )
  })

  it("uses the physical island when native reports compatible hardware", () => {
    expect(resolveActivityIslandPresentationMode("ios", "dynamic-island")).toBe(
      "physical"
    )
  })

  it("attaches Ditto's island to the notch on compatible iPhones", () => {
    expect(resolveActivityIslandPresentationMode("ios", "notch")).toBe("notch")
  })

  it.each(["none", "unknown"] as const)(
    "uses the detached software island for the %s cutout state",
    (cutout) => {
      expect(resolveActivityIslandPresentationMode("ios", cutout)).toBe(
        "software"
      )
    }
  )

  it("uses Ditto's detached island on iPhones without a cutout", () => {
    expect(resolveActivityIslandPresentationMode("ios", "none")).toBe(
      "software"
    )
  })

  it.each(["android", "pwa", "web"] as const)(
    "keeps the software island on %s",
    (platform) => {
      expect(
        resolveActivityIslandPresentationMode(platform, "dynamic-island")
      ).toBe("software")
    }
  )
})
