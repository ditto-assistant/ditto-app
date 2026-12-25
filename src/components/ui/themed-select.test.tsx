/// <reference lib="dom" />
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@solidjs/testing-library"
import { createSignal, flush } from "solid-js"
import { afterEach, describe, expect, it, vi } from "vitest"
import { ThemedSelect } from "./themed-select"

afterEach(cleanup)

describe("ThemedSelect disabled state", () => {
  it("closes an open select when disabled and does not change its value", async () => {
    const [disabled, setDisabled] = createSignal(false)
    const change = vi.fn()
    render(() => (
      <ThemedSelect
        aria-label="QA choice"
        value="first"
        options={[
          { value: "first", label: "First" },
          { value: "second", label: "Second" },
        ]}
        disabled={disabled()}
        onChange={change}
      />
    ))
    const trigger = screen.getByRole("button", { name: "QA choice First" })
    trigger.focus()
    await fireEvent.keyDown(trigger, { key: "ArrowDown" })
    await screen.findByRole("menuitemradio", { name: "Second" })
    setDisabled(true)
    await waitFor(() => {
      expect(trigger).toBeDisabled()
      expect(trigger).toHaveAttribute("aria-expanded", "false")
      expect(screen.queryByRole("menuitemradio", { name: "Second" })).toBeNull()
    })
    expect(change).not.toHaveBeenCalled()
    setDisabled(false)
    flush()
    trigger.focus()
    await fireEvent.keyDown(trigger, { key: "ArrowDown" })
    const option = await screen.findByRole("menuitemradio", { name: "Second" })
    option.focus()
    await fireEvent.keyDown(option, { key: "Enter" })
    await waitFor(() =>
      expect(change).toHaveBeenCalledExactlyOnceWith("second")
    )
  })
})

describe("ThemedSelect name", () => {
  const options = [
    { value: "first", label: "First" },
    { value: "second", label: "Second" },
  ]
  it("has the label and the current value, and follows the value", () => {
    const [value, setValue] = createSignal("first")
    render(() => (
      <>
        <span id="outside-label">Order</span>
        <ThemedSelect
          aria-labelledby="outside-label"
          value={value()}
          options={options}
          onChange={setValue}
        />
        <ThemedSelect
          id="own-id"
          aria-label="Size"
          value=""
          placeholder="Choose one"
          options={options}
          onChange={() => {}}
        />
      </>
    ))
    expect(screen.getByRole("button", { name: "Order First" })).toBeVisible()
    expect(screen.getByRole("button", { name: "Size Choose one" }).id).toBe(
      "own-id"
    )
    setValue("second")
    flush()
    expect(screen.getByRole("button", { name: "Order Second" })).toBeVisible()
  })
})
