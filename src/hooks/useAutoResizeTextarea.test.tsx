/// <reference lib="dom" />
import { cleanup, render } from "@solidjs/testing-library"
import { createSignal, flush } from "solid-js"
import { afterEach, describe, expect, it, vi } from "vitest"

import { useAutoResizeTextarea } from "./useAutoResizeTextarea"

// WebKit before 26 has no `field-sizing: content`, so this hook is what grows
// the composer there (DITTO-2180). It once read the draft as a plain value at
// setup and never ran again after the first keystroke.
describe("useAutoResizeTextarea", () => {
  afterEach(() => {
    cleanup()
    vi.useRealTimers()
    vi.unstubAllGlobals()
  })

  const mount = (
    fieldSizing: boolean,
    onResize?: (textarea: HTMLTextAreaElement) => void
  ) => {
    vi.useFakeTimers()
    vi.stubGlobal("CSS", {
      supports: (property: string) =>
        fieldSizing && property === "field-sizing",
    })
    const [value, setValue] = createSignal("")
    let textarea!: HTMLTextAreaElement
    let contentHeight = 42
    function Field() {
      useAutoResizeTextarea(() => textarea, {
        value,
        maxHeight: 300,
        debounceMs: 100,
        onResize,
      })
      return (
        <textarea
          ref={(element) => {
            textarea = element
            Object.defineProperty(element, "scrollHeight", {
              get: () => contentHeight,
            })
          }}
        />
      )
    }
    const mounted = render(() => <Field />)
    const settle = () => {
      flush()
      vi.advanceTimersByTime(100)
      vi.runOnlyPendingTimers()
    }
    return {
      textarea: () => textarea,
      type: (text: string, height: number) => {
        contentHeight = height
        setValue(text)
        settle()
      },
      settle,
      unmount: mounted.unmount,
    }
  }

  it("grows the field with every change of the draft", () => {
    const field = mount(false)
    field.settle()
    expect(field.textarea().style.height).toBe("42px")

    field.type("one line\ntwo\nthree", 86)
    expect(field.textarea().style.height).toBe("86px")

    field.type("a draft past the cap", 420)
    expect(field.textarea().style.height).toBe("300px")

    field.type("", 42)
    expect(field.textarea().style.height).toBe("42px")
  })

  it("reports each height it writes, after writing it", () => {
    const heights: string[] = []
    const field = mount(false, (textarea) =>
      heights.push(textarea.style.height)
    )
    field.settle()
    field.type("one line\ntwo\nthree", 86)
    expect(heights).toEqual(["42px", "86px"])
  })

  it("leaves the field to CSS where field-sizing is supported", () => {
    const field = mount(true)
    field.type("one line\ntwo\nthree", 86)
    expect(field.textarea().style.height).toBe("")
  })

  it("cancels a pending resize on unmount", () => {
    const onResize = vi.fn()
    const field = mount(false, onResize)
    flush()
    field.unmount()
    vi.runAllTimers()
    expect(onResize).not.toHaveBeenCalled()
  })
})
