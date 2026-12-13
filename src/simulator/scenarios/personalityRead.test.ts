import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import type { InstructionView } from "@/api/instructionExtensions"
import { resetSimulatorScenarioCache } from "../simulatorScenario"
import {
  bigFiveResults,
  discResults,
  isPersonalityReadScenario,
  mbtiResults,
  PERSONALITY_READ_JOB_MS,
  PERSONALITY_READ_REPLY,
  personalityReadAssessments,
  personalityReadJobStatus,
  personalityReadRateLimit,
  personalityReadTurn,
  startPersonalityReadJob,
  withPersonalityReadExtension,
} from "./personalityRead"
import type { PromptOptions } from "../streams/simulatePrompt"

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

  it("runs a job from none to processing to completed", async () => {
    expect(isPersonalityReadScenario()).toBe(true)
    vi.useFakeTimers()
    vi.setSystemTime(new Date("2026-12-07T10:00:00Z"))
    expect(personalityReadJobStatus("u").status.status).toBe("none")
    expect(personalityReadRateLimit().rateLimit.canRun).toBe(true)
    expect(personalityReadAssessments()).toEqual([])
    expect(
      withPersonalityReadExtension(emptyView()).settings.extensions
    ).toEqual([])
    const launchPrompt = "Should we launch Friday or run a beta first?"
    const fakeOpts = {
      input: [{ type: "text", content: launchPrompt }],
      sessionId: "s",
    } as unknown as PromptOptions
    expect(
      await personalityReadTurn(fakeOpts, launchPrompt, () => ({ id: "p-0" }))
    ).toBeUndefined()

    startPersonalityReadJob()
    expect(personalityReadJobStatus("u").status.status).toBe("processing")
    expect(personalityReadRateLimit().rateLimit).toMatchObject({
      canRun: false,
      hoursRemaining: 0,
    })

    vi.advanceTimersByTime(PERSONALITY_READ_JOB_MS)
    expect(personalityReadJobStatus("u").status.status).toBe("completed")
    expect(personalityReadRateLimit().rateLimit.hoursRemaining).toBeCloseTo(24)
    expect(startPersonalityReadJob()).toMatchObject({
      success: false,
      status: "rate_limited",
    })
    expect(personalityReadJobStatus("u").status.status).toBe("completed")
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

    const replyPromise = personalityReadTurn(fakeOpts, launchPrompt, () => ({
      id: "p-1",
    }))
    await vi.runAllTimersAsync()
    expect(await replyPromise).toBe(PERSONALITY_READ_REPLY)

    vi.advanceTimersByTime(24 * 3600_000 + 1000)
    expect(personalityReadRateLimit().rateLimit).toMatchObject({
      canRun: true,
      hoursRemaining: 0,
    })
    expect(startPersonalityReadJob()).toMatchObject({
      success: true,
      status: "processing",
    })
  })
})
