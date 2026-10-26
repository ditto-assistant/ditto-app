import { cleanup, fireEvent, render, screen } from "@solidjs/testing-library"
import { afterEach, describe, expect, it, vi } from "vitest"
import type { AutoDecision } from "@/lib/autoDecision"
import AutoDecisionStatus from "./AutoDecisionStatus"

const decision: AutoDecision = {
  model: "openai/gpt-6-luna",
  effort: "low",
  candidates: ["openai/gpt-6-luna", "openai/gpt-6.1-sol"],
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

const filledBars = () =>
  screen
    .getByTestId("auto-decision-effort")
    .querySelectorAll(".chat-auto-decision-bar[data-filled]").length

describe("AutoDecisionStatus", () => {
  afterEach(cleanup)

  it("shows just the model and a reasoning meter", () => {
    setReducedMotion(false)
    render(() => <AutoDecisionStatus decision={decision} animate />)
    const status = screen.getByTestId("auto-decision-status")
    expect(status).toHaveAttribute("data-animate")
    expect(status.querySelector(".chat-auto-decision-model")).toHaveTextContent(
      /^GPT-6 Luna$/
    )
    // No "Auto" label and no reasoning words on screen: the meter says it.
    expect(status.querySelector(":not(.sr-only) > svg")).toBeNull()
    expect(screen.getByTestId("auto-decision-trigger")).toHaveAccessibleName(
      "Auto chose GPT-6 Luna · Low reasoning"
    )
    expect(filledBars()).toBe(1)
    expect(screen.getByRole("status")).toHaveTextContent(
      "Auto chose GPT-6 Luna · Low reasoning"
    )
  })

  it("fills the meter with the effort", () => {
    setReducedMotion(false)
    render(() => (
      <AutoDecisionStatus decision={{ ...decision, effort: "high" }} />
    ))
    expect(filledBars()).toBe(3)
    cleanup()
    render(() => (
      <AutoDecisionStatus decision={{ ...decision, effort: "none" }} />
    ))
    expect(filledBars()).toBe(0)
  })

  it("spells the choice out when tapped", async () => {
    setReducedMotion(false)
    render(() => <AutoDecisionStatus decision={decision} />)
    expect(screen.queryByTestId("auto-decision-details")).toBeNull()
    fireEvent.click(screen.getByTestId("auto-decision-trigger"))
    const details = await screen.findByTestId("auto-decision-details")
    expect(details).toHaveTextContent("Chosen by Auto")
    expect(details).toHaveTextContent("ModelGPT-6 Luna")
    expect(details).toHaveTextContent("ReasoningLow")
  })

  it("names no reasoning in the details too", async () => {
    setReducedMotion(false)
    render(() => (
      <AutoDecisionStatus decision={{ ...decision, effort: "none" }} />
    ))
    fireEvent.click(screen.getByTestId("auto-decision-trigger"))
    expect(
      await screen.findByTestId("auto-decision-details")
    ).toHaveTextContent("ReasoningNone")
  })

  it("draws no meter for an effort it does not know", () => {
    setReducedMotion(false)
    render(() => (
      <AutoDecisionStatus decision={{ ...decision, effort: undefined }} />
    ))
    expect(screen.queryByTestId("auto-decision-effort")).toBeNull()
    expect(screen.getByRole("status")).toHaveTextContent(
      "Auto chose GPT-6 Luna"
    )
  })

  it("draws no motion on a finished reply or under reduced motion", () => {
    setReducedMotion(false)
    render(() => <AutoDecisionStatus decision={decision} />)
    expect(screen.getByTestId("auto-decision-status")).not.toHaveAttribute(
      "data-animate"
    )
    cleanup()
    setReducedMotion(true)
    render(() => <AutoDecisionStatus decision={decision} animate />)
    expect(screen.getByTestId("auto-decision-status")).not.toHaveAttribute(
      "data-animate"
    )
  })
})
