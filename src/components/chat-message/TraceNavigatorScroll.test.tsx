import { flush } from "solid-js"
import { fireEvent, render, screen, within } from "@solidjs/testing-library"
import { afterEach, describe, expect, it, vi } from "vitest"
import { TracePage } from "./TraceNavigator"

afterEach(() => vi.restoreAllMocks())

describe("trace page scroll", () => {
  it("avoids a mount reset but resets after an explicit page change", () => {
    const setter = vi.spyOn(Element.prototype, "scrollTop", "set")
    const { container } = render(() => (
      <TracePage
        items={Array.from({ length: 55 }, (_, index) => index)}
        label="Activity"
      >
        {(item) => <span>{item}</span>}
      </TracePage>
    ))
    flush()
    expect(setter).not.toHaveBeenCalled()
    const rows = container.querySelector<HTMLElement>(".max-h-80")!
    rows.scrollTop = 100
    setter.mockClear()
    fireEvent.click(
      within(screen.getByRole("navigation", { name: "Activity pages" })).getByText(
        "Next"
      )
    )
    flush()
    expect(rows.scrollTop).toBe(0)
    expect(setter).toHaveBeenCalledWith(0)
  })
})
