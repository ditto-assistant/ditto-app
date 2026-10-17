/// <reference lib="dom" />
import { cleanup, fireEvent, render, screen } from "@solidjs/testing-library"
import { afterEach, describe, expect, it, vi } from "vitest"
import GuideStep from "./GuideStep"

describe("GuideStep", () => {
  afterEach(() => cleanup())

  const renderStep = () => {
    const onDone = vi.fn()
    const onSkip = vi.fn()
    render(() => (
      <GuideStep eyebrow="Step 4 of 5" onDone={onDone} onSkip={onSkip} />
    ))
    return { onDone, onSkip }
  }

  it("names every building block and nests the Space's contents under it", () => {
    renderStep()
    const items = screen
      .getByTestId("onboarding-guide-concepts")
      .querySelectorAll<HTMLElement>("[data-concept]")
    expect([...items].map((item) => item.dataset.concept)).toEqual([
      "space",
      "agent",
      "chat",
      "memory",
      "workflow",
      "connected-chat",
    ])
    expect(screen.getAllByText("inside a Space")).toHaveLength(3)
  })

  it("recommends starting in Main until a goal is picked", () => {
    renderStep()
    expect(
      screen.getByTestId("onboarding-guide-recommendation")
    ).toHaveTextContent("Start by chatting with Main")
  })

  it("answers “what should I create?” and highlights the matching block", () => {
    renderStep()
    const separate = screen.getByRole("radio", {
      name: "Keep separate projects apart",
    })
    fireEvent.click(separate)
    expect(separate).toHaveAttribute("aria-checked", "true")
    expect(
      screen.getByTestId("onboarding-guide-recommendation")
    ).toHaveTextContent("Make one Space per project")
    const highlighted = document.querySelectorAll(
      "[data-concept][data-highlighted='true']"
    )
    expect(
      [...highlighted].map((el) => (el as HTMLElement).dataset.concept)
    ).toEqual(["space"])

    fireEvent.click(
      screen.getByRole("radio", { name: "Have something happen on a schedule" })
    )
    expect(separate).toHaveAttribute("aria-checked", "false")
    expect(document.querySelector("[data-concept='workflow']")).toHaveAttribute(
      "data-highlighted",
      "true"
    )
  })

  it("continues or skips without requiring a goal", () => {
    const { onDone, onSkip } = renderStep()
    fireEvent.click(screen.getByTestId("onboarding-guide-continue"))
    expect(onDone).toHaveBeenCalledOnce()
    fireEvent.click(screen.getByRole("button", { name: "Skip for now" }))
    expect(onSkip).toHaveBeenCalledOnce()
  })
})
