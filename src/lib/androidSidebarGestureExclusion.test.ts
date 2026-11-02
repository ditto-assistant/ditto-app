import { readFileSync } from "node:fs"
import { resolve } from "node:path"
import { describe, expect, it } from "vitest"

const mainActivity = readFileSync(
  resolve("android/app/src/main/java/ai/omniaura/ditto/MainActivity.java"),
  "utf8"
)

describe("Android sidebar gesture exclusion contract", () => {
  it("reserves only Android 10+ left-edge input used by the mobile drawer", () => {
    expect(mainActivity).toContain(
      "Build.VERSION.SDK_INT < Build.VERSION_CODES.Q"
    )
    expect(mainActivity).toContain(
      "DITTO_SIDEBAR_GESTURE_EXCLUSION_WIDTH_DP = 24"
    )
    expect(mainActivity).toContain(
      "DITTO_SIDEBAR_GESTURE_EXCLUSION_HEIGHT_DP = 200"
    )
    expect(mainActivity).toContain("new Rect(\n                    0,")
    expect(mainActivity).toContain("setSystemGestureExclusionRects")
  })

  it("restores the system Back edge for wide layouts and activity teardown", () => {
    expect(mainActivity).toContain("DITTO_MOBILE_LAYOUT_MAX_WIDTH_DP = 1023")
    expect(mainActivity).toContain(
      "view.setSystemGestureExclusionRects(Collections.emptyList())"
    )
    expect(mainActivity).toContain("removeOnLayoutChangeListener")
  })
})
