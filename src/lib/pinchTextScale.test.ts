import { describe, expect, it } from "vitest"
import {
  clampTextScale,
  FONT_SIZE_SCALE_VALUE,
  fontSizePresetFor,
  normalizeAppearance,
  TEXT_SCALE_MAX,
  TEXT_SCALE_MIN,
  TEXT_SCALE_STEP,
} from "@/lib/appearance"
import {
  pinchScale,
  quantizeTextScale,
  textScalePercent,
} from "@/lib/pinchTextScale"

describe("pinchScale", () => {
  it("tracks the fingers linearly", () => {
    expect(pinchScale(1, 1.5)).toBeCloseTo(1.5)
    expect(pinchScale(1.2, 0.5)).toBeCloseTo(0.85) // clamped at the floor
  })

  it("clamps to the WCAG 1.4.4 ceiling and the legibility floor", () => {
    expect(pinchScale(1, 10)).toBe(TEXT_SCALE_MAX)
    expect(pinchScale(1, 0.01)).toBe(TEXT_SCALE_MIN)
  })

  it("reaches 200% — native zoom is off, so this is the only path there", () => {
    expect(TEXT_SCALE_MAX).toBe(2)
    expect(pinchScale(1, 2)).toBe(2)
  })

  it("ignores a degenerate ratio rather than collapsing the UI", () => {
    expect(pinchScale(1.3, 0)).toBeCloseTo(1.3)
    expect(pinchScale(1.3, Number.NaN)).toBeCloseTo(1.3)
  })
})

describe("quantizeTextScale", () => {
  it("settles onto the stops the slider offers", () => {
    expect(quantizeTextScale(1.223)).toBeCloseTo(1.2)
    expect(quantizeTextScale(1.19)).toBeCloseTo(1.2)
  })

  it("stays inside the range", () => {
    expect(quantizeTextScale(99)).toBe(TEXT_SCALE_MAX)
    expect(quantizeTextScale(-1)).toBe(TEXT_SCALE_MIN)
  })
})

describe("textScalePercent", () => {
  it("renders whole percents", () => {
    expect(textScalePercent(1)).toBe(100)
    expect(textScalePercent(1.125)).toBe(113)
    expect(textScalePercent(2)).toBe(200)
  })
})

describe("appearance textScale migration", () => {
  it("derives a scale from a legacy preset so text does not jump on upgrade", () => {
    expect(normalizeAppearance({ fontSize: "large" }).textScale).toBeCloseTo(
      1.15
    )
    expect(normalizeAppearance({ fontSize: "small" }).textScale).toBeCloseTo(
      0.9
    )
  })

  it("prefers a stored continuous scale over the preset", () => {
    expect(
      normalizeAppearance({ fontSize: "small", textScale: 1.7 }).textScale
    ).toBeCloseTo(1.7)
  })

  it("clamps a hostile stored value", () => {
    expect(normalizeAppearance({ textScale: 99 }).textScale).toBe(
      TEXT_SCALE_MAX
    )
    expect(normalizeAppearance({ textScale: Number.NaN }).textScale).toBe(1)
  })

  it("defaults to layout-neutral", () => {
    expect(normalizeAppearance({}).textScale).toBe(1)
  })
})

describe("fontSizePresetFor", () => {
  it("names the preset stops", () => {
    expect(fontSizePresetFor(1)).toBe("medium")
    expect(fontSizePresetFor(1.15)).toBe("large")
  })

  it("reports no preset for a scale the pinch landed between", () => {
    expect(fontSizePresetFor(1.4)).toBeNull()
  })
})

describe("clampTextScale", () => {
  it("is total", () => {
    expect(clampTextScale(Number.POSITIVE_INFINITY)).toBe(1)
    expect(clampTextScale(1.5)).toBe(1.5)
  })
})

describe("preset / slider alignment", () => {
  it("puts every preset on the slider's step grid", () => {
    // An off-grid preset can never be re-selected by dragging the slider, and
    // the segmented control would drop its selection the moment it moved.
    for (const value of Object.values(FONT_SIZE_SCALE_VALUE)) {
      expect(quantizeTextScale(value)).toBeCloseTo(value)
      const steps = (value - TEXT_SCALE_MIN) / TEXT_SCALE_STEP
      expect(Math.abs(steps - Math.round(steps))).toBeLessThan(1e-9)
    }
  })
})
