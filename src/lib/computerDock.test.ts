import { describe, expect, it } from "vitest"
import { clampComputerDockWidth, placeComputer } from "./computerDock"

describe("placeComputer", () => {
  it("sits beside the chat on a wide stage and always leaves the chat 400px", () => {
    expect(placeComputer({ width: 1120, height: 844 })).toEqual({
      kind: "side",
      width: 627,
    })
    expect(placeComputer({ width: 1120, height: 844 }, 5000)).toEqual({
      kind: "side",
      width: 720,
    })
    expect(clampComputerDockWidth(10, 1120)).toBe(420)
  })

  it("stacks above the chat when side by side would squeeze both", () => {
    const at = placeComputer({ width: 820, height: 940 })
    expect(at).toEqual({ kind: "top", height: 612 })
  })

  it("caps a stacked view so the chat keeps 320px", () => {
    expect(placeComputer({ width: 820, height: 700 })).toEqual({
      kind: "top",
      height: 372,
    })
  })

  it("takes the screen on phones, upright or on their side", () => {
    expect(placeComputer({ width: 390, height: 784 })).toEqual({ kind: "full" })
    expect(placeComputer({ width: 844, height: 330 })).toEqual({ kind: "full" })
  })
})
