import { render, screen } from "@solidjs/testing-library"
import { describe, expect, it } from "vitest"
import PageLoader from "./PageLoader"

describe("PageLoader", () => {
  it("uses the canonical Ditto smile sweep instead of the retired ring wheel", () => {
    const { container } = render(() => <PageLoader />)

    expect(screen.getByRole("status", { name: "Loading" })).toBeInTheDocument()
    expect(container.querySelector(".ditto-spinner")).toBeInTheDocument()
    expect(container.querySelector(".spinner-ring")).not.toBeInTheDocument()
  })

  it("keeps an optional page-loading label accessible", () => {
    render(() => <PageLoader text="Loading your workspace…" />)

    expect(
      screen.getByRole("status", { name: "Loading your workspace…" })
    ).toBeInTheDocument()
  })
})
