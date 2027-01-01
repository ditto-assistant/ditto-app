import { flush } from "solid-js"
import { cleanup, fireEvent, render, screen } from "@solidjs/testing-library"
import { createSignal } from "solid-js"
import { afterEach, describe, expect, it, vi } from "vitest"
import type { AutoLevel } from "@/lib/autoModel"
import { AutoModelControl } from "./AutoModelControl"

vi.mock("@/lib/haptics", () => ({
  triggerHaptic: vi.fn(),
  VibrationPatterns: { Success: "success" },
}))

afterEach(cleanup)

describe("AutoModelControl", () => {
  it("keeps the selected disabled radio focusable without permitting writes", () => {
    const onChange = vi.fn()
    render(() => (
      <AutoModelControl level="quick" disabled onChange={onChange} />
    ))
    flush()
    const selected = screen.getByRole("radio", { name: "Quick" })
    expect(selected).toHaveAttribute("aria-disabled", "true")
    expect(selected).not.toBeDisabled()
    expect(selected).toHaveAttribute("tabindex", "0")
    selected.focus()
    expect(selected).toHaveFocus()
    const arrow = new KeyboardEvent("keydown", {
      key: "ArrowDown",
      bubbles: true,
      cancelable: true,
    })
    selected.dispatchEvent(arrow)
    expect(arrow.defaultPrevented).toBe(true)
    fireEvent.click(screen.getByRole("radio", { name: "Thorough" }))
    flush()
    expect(onChange).not.toHaveBeenCalled()
    expect(selected).toHaveFocus()
  })
  it("disables writes while access is pending without claiming a plan lock", () => {
    const change = vi.fn()
    render(() => <AutoModelControl level="quick" disabled onChange={change} />)
    flush()
    const toggle = screen.getByRole("button", { name: "Auto" })
    expect(toggle).toHaveAttribute("aria-disabled", "true")
    expect(screen.queryByText("Auto stays enabled on your plan.")).toBeNull()
    const balanced = screen.getByRole("radio", { name: "Balanced" })
    expect(balanced).toHaveAttribute("aria-disabled", "true")
    fireEvent.click(toggle)
    flush()
    fireEvent.click(balanced)
    flush()
    fireEvent.keyDown(screen.getByRole("radio", { name: "Quick" }), {
      key: "ArrowRight",
    })
    flush()
    expect(change).not.toHaveBeenCalled()
  })
  it("turns on at the balanced default level", () => {
    const onChange = vi.fn()
    render(() => <AutoModelControl level={undefined} onChange={onChange} />)
    flush()

    // Named by its visible label (WCAG 2.5.3), described by the line under it.
    const toggle = screen.getByRole("button", { name: "Auto" })
    expect(toggle).toHaveAccessibleDescription(
      "Ditto picks the model for each message"
    )
    expect(toggle).toHaveAttribute("aria-pressed", "false")
    // Every level is one tap away too, and none claims to be in use.
    for (const radio of screen.getAllByRole("radio"))
      expect(radio).toHaveAttribute("aria-checked", "false")
    expect(screen.getByRole("radio", { name: "Balanced" })).toHaveAttribute(
      "tabindex",
      "0"
    )

    fireEvent.click(toggle)
    flush()

    expect(onChange).toHaveBeenCalledExactlyOnceWith("balanced")
  })

  it("offers three levels and says what the selected one does", () => {
    const [level, setLevel] = createSignal<AutoLevel | undefined>("quick")
    const onChange = vi.fn((next: AutoLevel | undefined) => setLevel(next))
    render(() => <AutoModelControl level={level()} onChange={onChange} />)
    flush()

    expect(
      screen.getAllByRole("radio").map((radio) => radio.textContent)
    ).toEqual(["Quick", "Balanced", "Thorough"])
    expect(screen.getByRole("radio", { name: "Quick" })).toHaveAttribute(
      "aria-checked",
      "true"
    )
    expect(screen.getByText(/Fastest replies at the lowest cost/)).toBeVisible()

    fireEvent.click(screen.getByRole("radio", { name: "Thorough" }))
    flush()

    expect(onChange).toHaveBeenLastCalledWith("thorough")
    expect(screen.getByRole("radio", { name: "Thorough" })).toHaveAttribute(
      "aria-checked",
      "true"
    )
    expect(screen.getByText(/Slowest, and costs the most/)).toBeVisible()

    // Choosing the level already selected changes nothing.
    onChange.mockClear()
    fireEvent.click(screen.getByRole("radio", { name: "Thorough" }))
    flush()
    expect(onChange).not.toHaveBeenCalled()
  })

  it("moves between levels with the arrow keys, wrapping, and keeps one tab stop", () => {
    const [level, setLevel] = createSignal<AutoLevel | undefined>("quick")
    const onChange = vi.fn((next: AutoLevel | undefined) => setLevel(next))
    render(() => <AutoModelControl level={level()} onChange={onChange} />)
    flush()
    const radio = (name: string) => screen.getByRole("radio", { name })
    const tabStops = () =>
      screen
        .getAllByRole("radio")
        .filter((el) => el.getAttribute("tabindex") === "0")
        .map((el) => el.textContent)

    // Tab reaches only the selected level.
    expect(tabStops()).toEqual(["Quick"])
    expect(radio("Balanced")).toHaveAttribute("tabindex", "-1")

    radio("Quick").focus()
    fireEvent.keyDown(radio("Quick"), { key: "ArrowRight" })
    flush()
    expect(onChange).toHaveBeenLastCalledWith("balanced")
    expect(radio("Balanced")).toHaveFocus()
    expect(tabStops()).toEqual(["Balanced"])

    fireEvent.keyDown(radio("Balanced"), { key: "ArrowDown" })
    flush()
    expect(onChange).toHaveBeenLastCalledWith("thorough")
    expect(radio("Thorough")).toHaveFocus()

    // Past the last level it wraps to the first, and back again.
    fireEvent.keyDown(radio("Thorough"), { key: "ArrowRight" })
    flush()
    expect(onChange).toHaveBeenLastCalledWith("quick")
    expect(radio("Quick")).toHaveFocus()

    fireEvent.keyDown(radio("Quick"), { key: "ArrowUp" })
    flush()
    expect(onChange).toHaveBeenLastCalledWith("thorough")
    expect(radio("Thorough")).toHaveFocus()

    fireEvent.keyDown(radio("Thorough"), { key: "ArrowLeft" })
    flush()
    expect(onChange).toHaveBeenLastCalledWith("balanced")
    expect(radio("Balanced")).toHaveFocus()
    expect(tabStops()).toEqual(["Balanced"])

    // Other keys leave the selection alone.
    onChange.mockClear()
    fireEvent.keyDown(radio("Balanced"), { key: "a" })
    flush()
    expect(onChange).not.toHaveBeenCalled()
  })

  it("goes straight to a level while a model is in use", () => {
    const onChange = vi.fn()
    const onPick = vi.fn()
    render(() => (
      <AutoModelControl level={undefined} onChange={onChange} onPick={onPick} />
    ))
    flush()

    fireEvent.click(screen.getByRole("radio", { name: "Thorough" }))
    flush()

    expect(onChange).toHaveBeenCalledExactlyOnceWith("thorough")
    expect(onPick).toHaveBeenCalledOnce()
  })

  it("is done after one tap, also when Auto was already in use, but never turns off", () => {
    const onChange = vi.fn()
    const onPick = vi.fn()
    render(() => (
      <AutoModelControl level="quick" onChange={onChange} onPick={onPick} />
    ))
    flush()
    const auto = screen.getByRole("button", { name: "Auto" })
    expect(auto).toHaveAttribute("aria-pressed", "true")

    fireEvent.click(auto)
    flush()
    expect(onPick).toHaveBeenCalledOnce()
    expect(onChange).not.toHaveBeenCalled()

    // Arrow keys try levels on the way to one, so they are not the last word.
    fireEvent.keyDown(screen.getByRole("radio", { name: "Quick" }), {
      key: "ArrowRight",
    })
    flush()
    expect(onChange).toHaveBeenCalledExactlyOnceWith("balanced")
    expect(onPick).toHaveBeenCalledOnce()
  })

  it("goes back to the saved level, not the default, when Auto was set aside", () => {
    const onChange = vi.fn()
    render(() => (
      <AutoModelControl
        level={undefined}
        savedLevel="quick"
        onChange={onChange}
      />
    ))
    flush()
    const auto = screen.getByRole("button", { name: "Auto" })
    expect(auto).toHaveAttribute("aria-pressed", "false")
    fireEvent.click(auto)
    flush()
    expect(onChange).toHaveBeenCalledExactlyOnceWith("quick")
  })

  it("does not finish a pick while access is pending", () => {
    const onPick = vi.fn()
    render(() => (
      <AutoModelControl
        level={undefined}
        disabled
        onChange={vi.fn()}
        onPick={onPick}
      />
    ))
    flush()
    fireEvent.click(screen.getByRole("button", { name: "Auto" }))
    fireEvent.click(screen.getByRole("radio", { name: "Quick" }))
    flush()
    expect(onPick).not.toHaveBeenCalled()
  })

  it("leaves the explanations out when compact, except what TEE-only mode means", () => {
    const [teeOnly, setTeeOnly] = createSignal(false)
    render(() => (
      <AutoModelControl
        level="quick"
        compact
        teeOnly={teeOnly()}
        onChange={vi.fn()}
      />
    ))
    flush()
    expect(screen.queryByText("How Auto works")).toBeNull()
    setTeeOnly(true)
    flush()
    expect(screen.getByText(/TEE-only mode is active/)).toBeInTheDocument()
  })

  it("describes what it picks a model for when that is not a chat message", () => {
    render(() => (
      <AutoModelControl
        level={undefined}
        onChange={vi.fn()}
        description="Ditto picks the model each time this step runs"
      />
    ))
    flush()

    expect(
      screen.getByRole("button", { name: "Auto" })
    ).toHaveAccessibleDescription(
      "Ditto picks the model each time this step runs"
    )
  })

  it("explains how Auto works once it is on", () => {
    render(() => <AutoModelControl level="quick" onChange={vi.fn()} />)
    flush()

    expect(screen.getByText("How Auto works")).toBeInTheDocument()
    expect(
      screen.getByText(/answers with the fastest model that can handle it/)
    ).toBeInTheDocument()
    expect(
      screen.getByText(/You pay for the model that answered/)
    ).toBeInTheDocument()
  })
})
