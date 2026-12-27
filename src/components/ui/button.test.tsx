/// <reference lib="dom" />
import { cleanup, fireEvent, render, screen } from "@solidjs/testing-library"
import { createSignal, flush } from "solid-js"
import { afterEach, describe, expect, it, vi } from "vitest"
import { Button } from "./button"

describe("Button", () => {
  afterEach(() => cleanup())

  it("identifies icon buttons explicitly without inferring from their children", () => {
    render(() => (
      <div>
        <Button>Continue</Button>
        <Button size="icon" aria-label="Open menu">
          <svg aria-hidden="true" />
        </Button>
      </div>
    ))

    expect(screen.getByRole("button", { name: "Continue" })).toHaveAttribute(
      "data-button-size",
      "default"
    )
    expect(screen.getByRole("button", { name: "Open menu" })).toHaveAttribute(
      "data-button-size",
      "icon"
    )
  })

  it("keeps an unfocused disabled button natively disabled", () => {
    render(() => <Button disabled>Save</Button>)
    expect(screen.getByRole("button", { name: "Save" })).toBeDisabled()
  })

  it("keeps a focused button focusable while it becomes disabled", async () => {
    const onClick = vi.fn()
    const [disabled, setDisabled] = createSignal(false)
    render(() => (
      <Button disabled={disabled()} onClick={onClick}>
        Save
      </Button>
    ))
    const button = screen.getByRole("button", { name: "Save" })
    button.focus()
    expect(button).toHaveFocus()

    setDisabled(true)
    flush()
    expect(button).not.toBeDisabled()
    expect(button).toHaveAttribute("aria-disabled", "true")
    expect(button).toHaveFocus()

    await fireEvent.click(button)
    expect(onClick).not.toHaveBeenCalled()
  })

  it("keeps a focused as=button control focusable while it becomes disabled", () => {
    const [disabled, setDisabled] = createSignal(false)
    render(() => (
      <Button as="button" disabled={disabled()}>
        Save
      </Button>
    ))
    const button = screen.getByRole("button", { name: "Save" })
    button.focus()
    expect(button).toHaveFocus()

    setDisabled(true)
    flush()
    expect(button).not.toBeDisabled()
    expect(button).toHaveAttribute("aria-disabled", "true")
    expect(button).toHaveFocus()
  })
})
