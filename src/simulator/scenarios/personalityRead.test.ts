import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import type { InstructionView } from "@/api/instructionExtensions"
import { resetSimulatorScenarioCache } from "../simulatorScenario"
import {
  bigFiveResults,
  discResults,
  isPersonalityReadScenario,
  mbtiResults,
  PERSONALITY_READ_JOB_MS,
  personalityReadAssessments,
  personalityReadJobStatus,
  personalityReadRateLimit,
  startPersonalityReadJob,
  withPersonalityReadExtension,
} from "./personalityRead"

const setSearch = (search: string) => {
  window.sessionStorage.clear()
  window.history.replaceState(null, "", `/${search}`)
  resetSimulatorScenarioCache()
}

const emptyView = (): InstructionView =>
  ({
    scope: { userId: "u" },
    revision: 1,
    eligible: true,
    status: "pending",
    nextSyncAt: "",
    effective: [],
    effectivePrompt: "",
    settings: {
      enabled: true,
      syncEnabled: true,
      cadence: "weekly",
      extensions: [],
    },
  }) as InstructionView

describe("personality-read scenario", () => {
  beforeEach(() => setSearch("?scenario=personality-read"))
  afterEach(() => {
    vi.useRealTimers()
    setSearch("")
  })

  it("scores a high-conscientiousness, low-agreeableness ISTJ", () => {
    const big = bigFiveResults().dimension_scores
    expect(big.conscientiousness).toMatchObject({ score: 4.75, level: "high" })
    expect(big.agreeableness).toMatchObject({ score: 2, level: "low" })
    expect(mbtiResults().personality_type).toBe("ISTJ")
    expect(discResults().primary_style.name).toBe("Conscientiousness")
    expect(discResults().secondary_style.name).toBe("Dominance")
  })

  it("runs a job from none to processing to completed", () => {
    expect(isPersonalityReadScenario()).toBe(true)
    vi.useFakeTimers()
    vi.setSystemTime(new Date("2026-12-07T10:00:00Z"))
    expect(personalityReadJobStatus("u").status.status).toBe("none")
    expect(personalityReadRateLimit().rateLimit.canRun).toBe(true)
    expect(personalityReadAssessments()).toEqual([])
    expect(
      withPersonalityReadExtension(emptyView()).settings.extensions
    ).toEqual([])

    startPersonalityReadJob()
    expect(personalityReadJobStatus("u").status.status).toBe("processing")
    expect(personalityReadRateLimit().rateLimit).toMatchObject({
      canRun: false,
      hoursRemaining: 0,
    })

    vi.advanceTimersByTime(PERSONALITY_READ_JOB_MS)
    expect(personalityReadJobStatus("u").status.status).toBe("completed")
    expect(personalityReadRateLimit().rateLimit.hoursRemaining).toBeCloseTo(24)
    const results = personalityReadAssessments()
    expect(results.map((r) => r.assessmentId)).toEqual([
      "big-five",
      "disc",
      "mbti",
    ])
    expect(results[0].data.answers[0].question).toBe(
      "I am the life of the party."
    )
    const view = withPersonalityReadExtension(emptyView())
    expect(view.settings.extensions[0]).toMatchObject({
      key: "personality",
      title: "Personality profile",
      origin: "personality",
    })
    expect(view.effectivePrompt).toContain('"personalityType":"ISTJ"')
  })
})
