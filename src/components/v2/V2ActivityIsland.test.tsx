import { fireEvent, render, screen } from "@solidjs/testing-library"
import { afterEach, describe, expect, it, vi } from "vitest"
import V2ActivityIsland from "./V2ActivityIsland"
import {
  setV2CardAttentionCount,
  showV2Chat,
  v2CardSurfaceView,
} from "./v2CardSurfaceState"

const mocks = vi.hoisted(() => ({
  genUIEnabled: vi.fn(() => true),
}))

vi.mock("@/hooks/useFeatures", () => ({
  useFeature: () => mocks.genUIEnabled,
}))

afterEach(() => {
  showV2Chat()
  setV2CardAttentionCount(0)
  mocks.genUIEnabled.mockReturnValue(true)
})

describe("V2ActivityIsland", () => {
  it("renders the checked card stack as a quiet icon when no cards exist", () => {
    const { container } = render(() => <V2ActivityIsland />)

    const toggle = screen.getByRole("button", { name: "No cards available" })
    expect(toggle).toBeDisabled()
    expect(toggle).not.toHaveClass("has-count")
    expect(
      container.querySelector('[data-v2-icon="card-stack-check"]')
    ).toHaveAttribute("data-v2-provided-icon", "cards-folder-stack-check")
    expect(screen.queryByText("@ditto")).not.toBeInTheDocument()
    expect(container.querySelector(".v2-island-toggle")).toBeNull()
    expect(container.querySelector(".v2-island-panel")).toBeNull()
  })

  it("grows into a count pill and toggles the real card surface", async () => {
    setV2CardAttentionCount(3)
    render(() => <V2ActivityIsland />)

    const toggle = screen.getByRole("button", {
      name: "Show 3 cards available",
    })
    expect(toggle).toHaveClass("has-count")
    expect(screen.getByText("3")).toBeInTheDocument()

    await fireEvent.click(toggle)
    expect(v2CardSurfaceView()).toBe("cards")
    expect(toggle).toHaveAccessibleName("Show chat")
    expect(toggle).toHaveClass("is-active")

    await fireEvent.click(toggle)
    expect(v2CardSurfaceView()).toBe("chat")
  })

  it("stays in the icon-only state when Gen UI is disabled", () => {
    mocks.genUIEnabled.mockReturnValue(false)
    setV2CardAttentionCount(3)

    render(() => <V2ActivityIsland />)

    expect(
      screen.getByRole("button", { name: "No cards available" })
    ).toBeDisabled()
    expect(screen.queryByText("3")).not.toBeInTheDocument()
  })
})
