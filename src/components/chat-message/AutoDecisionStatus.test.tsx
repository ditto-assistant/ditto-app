import { cleanup, render, screen } from "@solidjs/testing-library"
import { createSignal } from "solid-js"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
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

const status = () => screen.queryByTestId("auto-decision-status")
const filledBars = () =>
  screen
    .getByTestId("auto-decision-effort")
    .querySelectorAll(".chat-auto-decision-bar[data-filled]").length

describe("AutoDecisionStatus", () => {
  beforeEach(() => vi.useFakeTimers())
  afterEach(() => {
    cleanup()
    vi.useRealTimers()
  })

  it("tunes, then names the model beside the reasoning meter", () => {
    setReducedMotion(false)
    render(() => <AutoDecisionStatus decision={decision} started={false} />)
    const row = () => status()!.querySelector(".chat-auto-decision-row")
    expect(row()).toHaveTextContent("Tuning")
    expect(row()).not.toHaveTextContent("GPT-6 Luna")
    vi.advanceTimersByTime(360)
    expect(status()).toHaveAttribute("data-tuned")
    expect(row()).toHaveTextContent("Tuned")
    expect(
      status()?.querySelector(".chat-auto-decision-model")
    ).toHaveTextContent(/^GPT-6 Luna$/)
    expect(filledBars()).toBe(1)
    expect(screen.getByRole("status")).toHaveTextContent(
      "Tuned by Auto: Fast · GPT-6 Luna · Low reasoning"
    )
  })

  it("names the rung in a chip that gains weight with capability", () => {
    setReducedMotion(true)
    const tiers = ["fast", "capable", "strong", "strongest"]
    tiers.forEach((tier, index) => {
      render(() => (
        <AutoDecisionStatus decision={{ ...decision, tier }} started={false} />
      ))
      const chip = screen.getByTestId("auto-decision-tier")
      expect(chip).toHaveAttribute("data-tier", String(index))
      expect(chip).toHaveTextContent(/^(Fast|Capable|Strong|Strongest)$/)
      expect(chip.style.getPropertyValue("--tier-index")).toBe(String(index))
      // Strongest's inverted layer repeats the label from this attribute.
      expect(chip).toHaveAttribute("data-label", chip.textContent!)
      cleanup()
    })
  })

  it.each([
    ["level", { level: "" }],
    ["tier", { tier: "galaxy-brain" }],
    ["effort", { effort: undefined }],
  ])("draws no sliders when the %s is unknown", (_, change) => {
    setReducedMotion(true)
    render(() => (
      <AutoDecisionStatus
        decision={{ ...decision, ...change }}
        started={false}
      />
    ))
    expect(status()!.querySelector(".chat-auto-decision-glyph")).toBeNull()
    expect(status()).toHaveTextContent("Tuned")
  })

  it("draws the sliders when every setting is known", () => {
    setReducedMotion(true)
    render(() => <AutoDecisionStatus decision={decision} started={false} />)
    expect(status()!.querySelector(".chat-auto-decision-glyph")).not.toBeNull()
  })

  it("leaves out the chip for a rung it does not know", () => {
    setReducedMotion(true)
    render(() => (
      <AutoDecisionStatus
        decision={{ ...decision, tier: "galaxy-brain" }}
        started={false}
      />
    ))
    expect(screen.queryByTestId("auto-decision-tier")).toBeNull()
    expect(screen.getByRole("status")).toHaveTextContent(
      "Tuned by Auto: GPT-6 Luna · Low reasoning"
    )
  })

  it("sets the sliders to Auto's level, rung and reasoning", () => {
    setReducedMotion(false)
    render(() => (
      <AutoDecisionStatus
        decision={{
          ...decision,
          level: "thorough",
          tier: "strongest",
          effort: "high",
        }}
        started={false}
      />
    ))
    const knobs = [
      ...status()!.querySelectorAll<SVGRectElement>(".chat-auto-decision-knob"),
    ].map((knob) => knob.style.getPropertyValue("--knob-x"))
    expect(knobs).toEqual(["9.5px", "9.5px", "7.5px"])
  })

  it("stays until the agent starts, then collapses away", () => {
    setReducedMotion(false)
    const [started, setStarted] = createSignal(false)
    render(() => <AutoDecisionStatus decision={decision} started={started()} />)
    vi.advanceTimersByTime(5000)
    expect(status()).not.toHaveAttribute("data-leaving")
    setStarted(true)
    vi.advanceTimersByTime(0)
    expect(status()).toHaveAttribute("data-leaving")
    vi.advanceTimersByTime(240)
    expect(status()).toBeNull()
  })

  it("finishes the tune before leaving when the agent starts at once", () => {
    setReducedMotion(false)
    render(() => <AutoDecisionStatus decision={decision} started />)
    vi.advanceTimersByTime(1000)
    expect(status()).toHaveAttribute("data-tuned")
    expect(status()).not.toHaveAttribute("data-leaving")
    vi.advanceTimersByTime(400)
    expect(status()).toHaveAttribute("data-leaving")
    vi.advanceTimersByTime(240)
    expect(status()).toBeNull()
  })

  it("under reduced motion shows the result at once and leaves at once", () => {
    setReducedMotion(true)
    const [started, setStarted] = createSignal(false)
    render(() => <AutoDecisionStatus decision={decision} started={started()} />)
    expect(status()).toHaveAttribute("data-tuned")
    expect(status()).not.toHaveAttribute("data-animate")
    setStarted(true)
    vi.advanceTimersByTime(0)
    expect(status()).toBeNull()
  })

  it("draws no meter for an effort it does not know", () => {
    setReducedMotion(true)
    render(() => (
      <AutoDecisionStatus
        decision={{ ...decision, effort: undefined }}
        started={false}
      />
    ))
    expect(screen.queryByTestId("auto-decision-effort")).toBeNull()
    expect(screen.getByRole("status")).toHaveTextContent(
      /^Tuned by Auto: Fast · GPT-6 Luna$/
    )
  })
})
