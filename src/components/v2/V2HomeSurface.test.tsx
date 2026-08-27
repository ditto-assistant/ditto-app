import { fireEvent, render, screen } from "@solidjs/testing-library"
import { beforeEach, describe, expect, it, vi } from "vitest"
import { V2ThreadEmptyState } from "./V2HomeSurface"
import {
  activateV2Onboarding,
  skipRemainingV2OnboardingCards,
} from "./v2OnboardingState"

vi.mock("@/hooks/useAuth", () => ({
  useAuth: () => ({ user: () => ({ uid: "empty-state-user" }) }),
}))

describe("V2ThreadEmptyState", () => {
  beforeEach(() => {
    window.localStorage.clear()
  })

  it("renders the idle Ditto surface without the retired product tour", () => {
    render(() => <V2ThreadEmptyState />)

    expect(
      screen.getByRole("heading", { name: "Start with what you need" })
    ).toBeInTheDocument()
    expect(
      screen.queryByTestId("ditto-pixel-water-grid")
    ).not.toBeInTheDocument()
    expect(
      screen.queryByRole("heading", { name: "Start with the work, not setup" })
    ).not.toBeInTheDocument()
    expect(
      screen.queryByRole("navigation", { name: "Product tour steps" })
    ).not.toBeInTheDocument()
    expect(
      screen.queryByRole("button", { name: "Show the product tour" })
    ).not.toBeInTheDocument()
  })

  it("does not offer to resume setup an account never started or never skipped", () => {
    render(() => <V2ThreadEmptyState />)
    expect(
      screen.queryByRole("button", { name: "Finish setting up Ditto" })
    ).not.toBeInTheDocument()
  })

  it("offers skipped setup back, and takes the offer away once resumed", async () => {
    activateV2Onboarding("empty-state-user")
    skipRemainingV2OnboardingCards("empty-state-user")
    render(() => <V2ThreadEmptyState />)

    const resume = screen.getByRole("button", {
      name: "Finish setting up Ditto",
    })
    await fireEvent.click(resume)

    expect(
      screen.queryByRole("button", { name: "Finish setting up Ditto" })
    ).not.toBeInTheDocument()
  })
})
