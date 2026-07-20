import { describe, expect, it } from "vitest"
import { resolveActivityIslandDeviceContext } from "./activityIslandDevice"

describe("resolveActivityIslandDeviceContext", () => {
  it.each([
    ["ios", "native-ios", true, true],
    ["android", "native-android", true, true],
    ["pwa", "pwa", false, true],
    ["web", "web", false, false],
  ] as const)(
    "classifies %s without claiming a hardware cutout",
    (platform, runtime, isNative, safeAreaAware) => {
      expect(resolveActivityIslandDeviceContext(platform)).toEqual({
        runtime,
        isNative,
        safeAreaAware,
        hardwareReplica: false,
      })
    }
  )
})
