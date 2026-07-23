import { render, screen } from "@solidjs/testing-library"
import { describe, expect, it } from "vitest"
import { V2ThreadEmptyState } from "./V2HomeSurface"

describe("V2ThreadEmptyState", () => {
  it("renders the idle Ditto surface without the retired product tour", () => {
    render(() => <V2ThreadEmptyState />)

    expect(
      screen.getByRole("heading", { name: "What should Ditto work on?" })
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
})
