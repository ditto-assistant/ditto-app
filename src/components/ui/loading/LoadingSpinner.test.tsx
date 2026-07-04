import { render, screen } from "@solidjs/testing-library"
import { describe, expect, it } from "vitest"
import FullScreenSpinner from "@/components/ui/loading/LoadingSpinner"

describe("FullScreenSpinner", () => {
  it("renders the fullscreen spinner directly without a boxed card", () => {
    const { container } = render(() => <FullScreenSpinner text="Loading" />)

    expect(screen.getByRole("status")).toBeInTheDocument()
    expect(container.querySelector(".loading-spinner-card")).toBeNull()
    expect(container.querySelector(".loading-spinner-container")).toHaveStyle({
      "--spinner-size": "100px",
    })
  })
})
