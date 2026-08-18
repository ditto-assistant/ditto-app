import { cleanup, fireEvent, render, screen } from "@solidjs/testing-library"
import { afterEach, describe, expect, it } from "vitest"
import { V2ResponseActions } from "./V2ResponseActions"

describe("V2ResponseActions", () => {
  afterEach(cleanup)

  it("keeps the action rail collapsed behind an accessible mobile trigger", () => {
    render(() => (
      <V2ResponseActions>
        <button type="button">Copy</button>
      </V2ResponseActions>
    ))

    const trigger = screen.getByRole("button", {
      name: "Show message actions",
    })
    const rail = screen.getByText("Copy").parentElement

    expect(trigger).toHaveAttribute("aria-expanded", "false")
    expect(rail).toHaveAttribute("data-expanded", "false")

    fireEvent.click(trigger)

    expect(trigger).toHaveAttribute("aria-expanded", "true")
    expect(trigger).toHaveAccessibleName("Hide message actions")
    expect(rail).toHaveAttribute("data-expanded", "true")
  })

  it("collapses after a message action is selected", () => {
    render(() => (
      <V2ResponseActions>
        <button type="button">Copy</button>
      </V2ResponseActions>
    ))

    const trigger = screen.getByRole("button", {
      name: "Show message actions",
    })
    const copyButton = screen.getByRole("button", { name: "Copy" })
    const rail = copyButton.parentElement

    fireEvent.click(trigger)
    fireEvent.click(copyButton)

    expect(trigger).toHaveAttribute("aria-expanded", "false")
    expect(rail).toHaveAttribute("data-expanded", "false")
  })

  it("collapses when pointer input lands outside the action group", () => {
    render(() => (
      <V2ResponseActions>
        <button type="button">Copy</button>
      </V2ResponseActions>
    ))

    const trigger = screen.getByRole("button", {
      name: "Show message actions",
    })
    const rail = screen.getByRole("button", { name: "Copy" }).parentElement

    fireEvent.click(trigger)
    fireEvent.pointerDown(document.body)

    expect(trigger).toHaveAttribute("aria-expanded", "false")
    expect(rail).toHaveAttribute("data-expanded", "false")
  })

  it("keeps the action rail open for its nested overflow trigger", () => {
    render(() => (
      <V2ResponseActions>
        <button type="button" data-v2-response-actions-overflow-trigger>
          More
        </button>
      </V2ResponseActions>
    ))

    const trigger = screen.getByRole("button", {
      name: "Show message actions",
    })

    fireEvent.click(trigger)
    fireEvent.click(screen.getByRole("button", { name: "More" }))

    expect(trigger).toHaveAttribute("aria-expanded", "true")
  })

  it("collapses on Escape and restores focus to the trigger", () => {
    render(() => (
      <V2ResponseActions>
        <button type="button">Copy</button>
      </V2ResponseActions>
    ))

    const trigger = screen.getByRole("button", {
      name: "Show message actions",
    })

    fireEvent.click(trigger)
    fireEvent.keyDown(document, { key: "Escape" })

    expect(trigger).toHaveAttribute("aria-expanded", "false")
    expect(trigger).toHaveFocus()
  })
})
