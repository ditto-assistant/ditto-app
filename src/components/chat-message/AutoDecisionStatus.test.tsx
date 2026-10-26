import { cleanup, render, screen } from "@solidjs/testing-library"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import type { AutoDecision } from "@/lib/autoDecision"
import AutoDecisionStatus, { rollSequence } from "./AutoDecisionStatus"

const decision: AutoDecision = {
  model: "openai/gpt-6-luna",
  effort: "low",
  candidates: [
    "openai/gpt-6-luna",
    "openai/gpt-6.1-sol",
    "anthropic/claude-sonnet-5.5",
  ],
  level: "balanced",
  tier: "fast",
  reason: "simple",
}

const setReducedMotion = (reduce: boolean) => {
  window.matchMedia = vi.fn().mockImplementation((query: string) => ({
    matches: reduce && query.includes("reduce"),
    media: query,
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
  }))
}

describe("rollSequence", () => {
  it("rolls through the real candidates and ends on the chosen model", () => {
    const steps = rollSequence(decision)
    expect(steps.length).toBeGreaterThanOrEqual(5)
    expect(steps.at(-1)).toBe(decision.model)
    expect(new Set(steps)).toEqual(new Set(decision.candidates))
  })

  it("does not roll when there was nothing to choose between", () => {
    expect(rollSequence({ ...decision, candidates: [decision.model] })).toEqual(
      [decision.model]
    )
  })
})

describe("AutoDecisionStatus", () => {
  beforeEach(() => vi.useFakeTimers())
  afterEach(() => {
    cleanup()
    vi.useRealTimers()
  })

  it("rolls, then settles on the chosen model and its reasoning", () => {
    setReducedMotion(false)
    render(() => <AutoDecisionStatus decision={decision} animate />)
    const status = screen.getByTestId("auto-decision-status")
    expect(status).not.toHaveAttribute("data-settled")
    expect(screen.queryByText(/Low reasoning/)).toBeNull()

    vi.advanceTimersByTime(85 * rollSequence(decision).length)
    expect(status).toHaveAttribute("data-settled")
    expect(status).toHaveTextContent("GPT-6 Luna")
    expect(status).toHaveTextContent("· Low reasoning")
    expect(screen.getByRole("status")).toHaveTextContent(
      "Auto chose GPT-6 Luna · Low reasoning"
    )
  })

  it("shows the choice at once on a finished reply", () => {
    setReducedMotion(false)
    render(() => <AutoDecisionStatus decision={decision} />)
    expect(screen.getByTestId("auto-decision-status")).toHaveAttribute(
      "data-settled"
    )
  })

  it("shows the choice at once under reduced motion", () => {
    setReducedMotion(true)
    render(() => <AutoDecisionStatus decision={decision} animate />)
    expect(screen.getByTestId("auto-decision-status")).toHaveAttribute(
      "data-settled"
    )
    expect(screen.getByRole("status")).toHaveTextContent(
      "Auto chose GPT-6 Luna"
    )
  })
})
