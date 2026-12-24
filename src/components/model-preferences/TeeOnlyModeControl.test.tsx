import { fireEvent, render } from "@solidjs/testing-library"
import { describe, expect, it, vi } from "vitest"
import { TeeOnlyModeControl } from "./TeeOnlyModeControl"

describe("TeeOnlyModeControl", () => {
  it("renders as an advanced switch and toggles when clicked", () => {
    const onToggle = vi.fn()
    const { getByRole, getByText } = render(() => (
      <TeeOnlyModeControl enabled={false} onToggle={onToggle} />
    ))

    expect(getByText("Advanced")).toBeTruthy()
    const toggle = getByRole("switch", { name: "TEE-only mode" })
    expect(toggle.getAttribute("aria-checked")).toBe("false")

    fireEvent.click(toggle)
    expect(onToggle).toHaveBeenCalledTimes(1)
  })

  it("reflects enabled state and blocks toggle when disabled", () => {
    const onToggle = vi.fn()
    const { getByRole, getByText } = render(() => (
      <TeeOnlyModeControl
        enabled
        disabled
        disabledReason="Read-only workspace"
        onToggle={onToggle}
      />
    ))

    const toggle = getByRole("switch", { name: "TEE-only mode" })
    expect(toggle.getAttribute("aria-checked")).toBe("true")
    expect(toggle.getAttribute("aria-disabled")).toBe("true")
    expect(getByText("Read-only workspace")).toBeTruthy()

    fireEvent.click(toggle)
    expect(onToggle).not.toHaveBeenCalled()
  })
})
