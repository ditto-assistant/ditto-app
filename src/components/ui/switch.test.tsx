/// <reference lib="dom" />
import { cleanup, render } from "@solidjs/testing-library"
import { createSignal } from "solid-js"
import { afterEach, describe, expect, it } from "vitest"
import { Switch } from "./switch"

/**
 * One tap must be one change.
 *
 * A Switch is normally placed inside a `<label>` next to its text. A click on
 * the switch is also a click inside that label, and a label's *activation
 * behavior* forwards a second click to the control it labels — Kobalte's
 * hidden input. That made one tap emit `onChange` twice, and because our
 * switches are controlled by asynchronously saved state, the second call
 * reverted the first: the "All keys" key toggle snapped back to its old value
 * (nondeterministically, depending on which save landed last).
 */

afterEach(() => cleanup())

const click = (el: Element) =>
  el.dispatchEvent(
    new MouseEvent("click", { bubbles: true, cancelable: true, composed: true })
  )

function harness(initial: boolean) {
  const calls: boolean[] = []
  const [checked, setChecked] = createSignal(initial)
  const rendered = render(() => (
    <label class="flex items-center justify-between">
      <span data-testid="switch-text">All keys</span>
      <span data-testid="switch-slot">
        <Switch
          checked={checked()}
          onChange={(next) => {
            calls.push(next)
            // Saves are a round trip: the controlled value lands later.
            setTimeout(() => setChecked(next), 0)
          }}
          aria-label="use all keys"
        />
      </span>
    </label>
  ))
  const settle = () => new Promise((resolve) => setTimeout(resolve, 30))
  return { ...rendered, calls, checked, settle }
}

describe("Switch inside a label", () => {
  it("emits one change when the switch itself is clicked", async () => {
    const h = harness(true)
    click(h.container.querySelector('[id$="-control"]')!)
    await h.settle()
    expect(h.calls).toEqual([false])
    expect(h.checked()).toBe(false)
  })

  it("still toggles from a click on the label's text", async () => {
    const h = harness(true)
    click(h.getByTestId("switch-text"))
    await h.settle()
    expect(h.calls).toEqual([false])
  })

  it("still toggles from keyboard activation (a click on the input)", async () => {
    // Space on a focused switch dispatches a click on the input itself.
    const h = harness(false)
    click(h.container.querySelector("[role='switch']")!)
    await h.settle()
    expect(h.calls).toEqual([true])
  })

  it("stays controlled: an ignored change does not stick", async () => {
    const calls: boolean[] = []
    const [checked] = createSignal(true)
    const { container } = render(() => (
      <Switch
        checked={checked()}
        onChange={(next) => calls.push(next)}
        aria-label="ignored"
      />
    ))
    click(container.querySelector('[id$="-control"]')!)
    await new Promise((resolve) => setTimeout(resolve, 30))
    expect(calls).toEqual([false])
    expect(
      container.querySelector("[role='switch']")?.getAttribute("aria-checked")
    ).toBe("true")
  })
})
