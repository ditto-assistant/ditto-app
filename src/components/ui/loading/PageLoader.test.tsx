import { render, screen } from "@solidjs/testing-library"
import { describe, expect, it, vi } from "vitest"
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

it("offers an explicit reload only for a slow initial boot", async () => {
  vi.useFakeTimers()
  try {
    const { unmount } = render(() => <PageLoader boot />)
    expect(screen.queryByRole("button", { name: "Reload app" })).toBeNull()
    await vi.advanceTimersByTimeAsync(12001)
    expect(screen.getByRole("button", { name: "Reload app" })).toBeVisible()
    unmount()
    render(() => <PageLoader />)
    await vi.advanceTimersByTimeAsync(12001)
    expect(screen.queryByRole("button", { name: "Reload app" })).toBeNull()
  } finally {
    vi.useRealTimers()
  }
})
