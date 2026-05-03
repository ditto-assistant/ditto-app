import { render, screen } from "@solidjs/testing-library"
import { describe, expect, it } from "vitest"
import PersonalityTraitProgressBar from "./PersonalityTraitProgressBar"

describe("PersonalityTraitProgressBar", () => {
  it("exposes trait scores as a semantic progressbar", () => {
    render(() => (
      <PersonalityTraitProgressBar
        value={3.8}
        min={1}
        max={5}
        label="Agreeable: 3.8 out of 5"
        trackClass="h-2"
        fillClass="h-full"
        widthPercent={76}
      />
    ))

    const progressbar = screen.getByRole("progressbar", {
      name: "Agreeable: 3.8 out of 5",
    })

    expect(progressbar).toHaveAttribute("aria-valuenow", "3.8")
    expect(progressbar).toHaveAttribute("aria-valuemin", "1")
    expect(progressbar).toHaveAttribute("aria-valuemax", "5")
    expect(progressbar.firstElementChild).toHaveAttribute("aria-hidden", "true")
    expect(progressbar.firstElementChild).toHaveStyle({ width: "76%" })
  })
})
