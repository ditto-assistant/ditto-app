import { fireEvent, render, screen } from "@solidjs/testing-library"
import { describe, expect, it } from "vitest"
import { V2ResponseActions } from "./V2ResponseActions"

describe("V2ResponseActions", () => {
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
})
