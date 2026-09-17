import { describe, expect, it } from "vitest"
import {
  getV2MobileSidebarWaveCellFillRatio,
  getV2MobileSidebarWaveColumnCount,
  getV2MobileSidebarWaveHeight,
  getV2MobileSidebarWavePhase,
  V2_MOBILE_SIDEBAR_WAVE_LOOP_MS,
} from "./V2MobileSidebarWave"

describe("V2 mobile sidebar procedural wave", () => {
  it("keeps the original tight tile fill while preserving wave depth", () => {
    expect(getV2MobileSidebarWaveCellFillRatio(-1)).toBeCloseTo(0.79)
    expect(getV2MobileSidebarWaveCellFillRatio(0)).toBeCloseTo(0.88)
    expect(getV2MobileSidebarWaveCellFillRatio(1)).toBeCloseTo(0.97)
    expect(1 - getV2MobileSidebarWaveCellFillRatio(1)).toBeCloseTo(0.03)
  })

  it("preserves the original roughly 30px wave-grid scale", () => {
    expect(getV2MobileSidebarWaveColumnCount(320)).toBe(12)
    expect(getV2MobileSidebarWaveColumnCount(390)).toBe(13)
    expect(getV2MobileSidebarWaveColumnCount(402)).toBe(13)
    expect(getV2MobileSidebarWaveColumnCount(768)).toBe(26)

    expect(390 / getV2MobileSidebarWaveColumnCount(390)).toBe(30)
  })

  it("returns to the same mathematical field with no loop gap", () => {
    const startPhase = getV2MobileSidebarWavePhase(0)
    const loopPhase = getV2MobileSidebarWavePhase(
      V2_MOBILE_SIDEBAR_WAVE_LOOP_MS
    )

    expect(loopPhase).toBe(startPhase)
    for (const [column, row] of [
      [0, 0],
      [7, 19],
      [29, 61],
    ]) {
      expect(getV2MobileSidebarWaveHeight(column, row, 30, 65, loopPhase)).toBe(
        getV2MobileSidebarWaveHeight(column, row, 30, 65, startPhase)
      )
    }
  })

  it("advances continuously at display cadence instead of quantizing frames", () => {
    const phases = Array.from({ length: 60 }, (_, index) =>
      getV2MobileSidebarWavePhase((index * 1_000) / 60)
    )

    expect(new Set(phases).size).toBe(60)
    expect(phases[1] - phases[0]).toBeCloseTo(
      (1_000 / 60 / V2_MOBILE_SIDEBAR_WAVE_LOOP_MS) * Math.PI * 2
    )
  })
})
