import { render } from "@solidjs/testing-library"
import { describe, expect, it } from "vitest"
import BackgroundTaskIndicator from "./BackgroundTaskIndicator"

describe("BackgroundTaskIndicator", () => {
  it("renders a subtle status line with the provided label", () => {
    const { getByTestId, queryByRole } = render(() => (
      <BackgroundTaskIndicator label="Checking deployment" />
    ))
    const indicator = getByTestId("background-task-indicator")
    expect(indicator.getAttribute("role")).toBe("status")
    expect(indicator.getAttribute("aria-live")).toBe("polite")
    expect(indicator.textContent).toContain("Checking deployment")
    expect(queryByRole("button")).toBeNull()
    expect(queryByRole("list")).toBeNull()
  })

  it("falls back to generic working copy when no label is supplied", () => {
    const { getByTestId } = render(() => <BackgroundTaskIndicator label="" />)
    expect(getByTestId("background-task-indicator").textContent).toContain(
      "Working in the background"
    )
  })
})
