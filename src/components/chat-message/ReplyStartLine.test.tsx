import { cleanup, render, screen } from "@solidjs/testing-library"
import { createSignal, flush } from "solid-js"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import type { AutoDecision } from "@/lib/autoDecision"
import ReplyStartLine from "./ReplyStartLine"
import { ThinkingAgentNameContext } from "./thinkingAgentContext"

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

const line = () => screen.queryByTestId("reply-start-line")
const row = () => line()!.querySelector(".chat-reply-start-row")
const filledBars = () =>
  screen
    .getByTestId("auto-decision-effort")
    .querySelectorAll(".chat-auto-decision-bar[data-filled]").length

describe("ReplyStartLine", () => {
  beforeEach(() => vi.useFakeTimers())
  afterEach(() => {
    cleanup()
    vi.useRealTimers()
  })

  it("starts with typing dots and who is thinking, before Auto's notice", () => {
    setReducedMotion(false)
    render(() => <ReplyStartLine started={false} />)
    expect(screen.getByTestId("reply-start-dots")).toBeInTheDocument()
    expect(row()).not.toHaveTextContent("Tuning")
    // Outside a chat feed nothing names the agent, so Ditto is thinking.
    expect(screen.getByRole("status")).toHaveTextContent("Ditto is thinking…")
    expect(screen.getByRole("status")).not.toHaveClass("sr-only")
  })

  it("names the chat's agent while it thinks (DITTO-1996)", () => {
    setReducedMotion(false)
    render(() => (
      <ThinkingAgentNameContext value={() => "Research Bot"}>
        <ReplyStartLine started={false} />
      </ThinkingAgentNameContext>
    ))
    expect(row()).toHaveTextContent("Research Bot is thinking…")
  })

  it("tunes, then the dots sit beside the rung, model and meter", () => {
    setReducedMotion(false)
    const [choice, setChoice] = createSignal<AutoDecision>()
    render(() => <ReplyStartLine decision={choice()} started={false} />)
    vi.advanceTimersByTime(2000)
    flush()
    setChoice(decision)
    flush()
    expect(row()).toHaveTextContent("Tuning…")
    expect(line()!.querySelector(".chat-auto-decision-model")).toBeNull()
    vi.advanceTimersByTime(600)
    flush()
    // "Tuning…" gives way to the choice; the dots stay at the head.
    expect(row()).not.toHaveTextContent("Tuning")
    expect(screen.getByTestId("reply-start-dots")).toBeInTheDocument()
    expect(screen.getByTestId("auto-decision-tier")).toHaveTextContent(/^Fast$/)
    expect(
      line()?.querySelector(".chat-auto-decision-model")
    ).toHaveTextContent(/^GPT-6 Luna$/)
    expect(filledBars()).toBe(1)
    expect(screen.getAllByRole("status")).toHaveLength(1)
    expect(screen.getByRole("status")).toHaveTextContent(
      "Tuned by Auto: Fast · GPT-6 Luna · Low reasoning"
    )
  })

  it("names the rung in a chip that gains weight with capability", () => {
    setReducedMotion(true)
    const tiers = ["fast", "capable", "strong", "strongest"]
    tiers.forEach((tier, index) => {
      render(() => (
        <ReplyStartLine decision={{ ...decision, tier }} started={false} />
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

  it("leaves out the chip for a rung it does not know", () => {
    setReducedMotion(true)
    render(() => (
      <ReplyStartLine
        decision={{ ...decision, tier: "galaxy-brain" }}
        started={false}
      />
    ))
    expect(screen.queryByTestId("auto-decision-tier")).toBeNull()
    expect(screen.getByRole("status")).toHaveTextContent(
      "Tuned by Auto: GPT-6 Luna · Low reasoning"
    )
  })

  it("draws no meter for an effort it does not know", () => {
    setReducedMotion(true)
    render(() => (
      <ReplyStartLine
        decision={{ ...decision, effort: undefined }}
        started={false}
      />
    ))
    expect(screen.queryByTestId("auto-decision-effort")).toBeNull()
    expect(screen.getByRole("status")).toHaveTextContent(
      /^Tuned by Auto: Fast · GPT-6 Luna$/
    )
  })

  it("stays until the agent starts, then collapses away", () => {
    setReducedMotion(false)
    const [started, setStarted] = createSignal(false)
    render(() => <ReplyStartLine decision={decision} started={started()} />)
    vi.advanceTimersByTime(5000)
    flush()
    expect(line()).not.toHaveAttribute("data-leaving")
    setStarted(true)
    flush()
    vi.advanceTimersByTime(0)
    flush()
    expect(line()).toHaveAttribute("data-leaving")
    vi.advanceTimersByTime(240)
    flush()
    expect(line()).toBeNull()
  })

  it("gives Auto's choice its moment when the agent starts at once", () => {
    setReducedMotion(false)
    render(() => <ReplyStartLine decision={decision} started />)
    vi.advanceTimersByTime(1000)
    flush()
    expect(line()).not.toHaveAttribute("data-leaving")
    vi.advanceTimersByTime(400)
    flush()
    expect(line()).toHaveAttribute("data-leaving")
    vi.advanceTimersByTime(240)
    flush()
    expect(line()).toBeNull()
  })

  it("gives a choice that lands after the agent started its moment", () => {
    setReducedMotion(false)
    const [choice, setChoice] = createSignal<AutoDecision>()
    render(() => <ReplyStartLine decision={choice()} started />)
    setChoice(decision)
    flush()
    vi.advanceTimersByTime(1000)
    flush()
    expect(line()).not.toHaveAttribute("data-leaving")
    expect(screen.getByRole("status")).toHaveTextContent("Tuned by Auto")
    vi.advanceTimersByTime(400)
    flush()
    expect(line()).toHaveAttribute("data-leaving")
    vi.advanceTimersByTime(240)
    flush()
    expect(line()).toBeNull()
  })

  it("does not bring the line back for a choice that lands after it went", () => {
    setReducedMotion(false)
    const [choice, setChoice] = createSignal<AutoDecision>()
    render(() => <ReplyStartLine decision={choice()} started />)
    vi.advanceTimersByTime(240)
    flush()
    expect(line()).toBeNull()
    setChoice(decision)
    flush()
    vi.advanceTimersByTime(2000)
    flush()
    expect(line()).toBeNull()
  })

  it("lets the dots go as soon as a hand-picked model starts", () => {
    setReducedMotion(false)
    const [started, setStarted] = createSignal(false)
    render(() => <ReplyStartLine started={started()} />)
    setStarted(true)
    flush()
    vi.advanceTimersByTime(0)
    flush()
    expect(line()).toHaveAttribute("data-leaving")
    vi.advanceTimersByTime(240)
    flush()
    expect(line()).toBeNull()
  })

  it("under reduced motion shows the choice at once and leaves at once", () => {
    setReducedMotion(true)
    const [started, setStarted] = createSignal(false)
    render(() => <ReplyStartLine decision={decision} started={started()} />)
    expect(row()).not.toHaveTextContent("Tuning")
    expect(line()).not.toHaveAttribute("data-animate")
    setStarted(true)
    flush()
    vi.advanceTimersByTime(0)
    flush()
    expect(line()).toBeNull()
  })
})
