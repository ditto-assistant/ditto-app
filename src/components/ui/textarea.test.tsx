import { fireEvent, render } from "@solidjs/testing-library"
import { createSignal } from "solid-js"
import { describe, expect, it } from "vitest"

import { Textarea } from "./textarea"

const tick = () => Promise.resolve()

describe("Textarea", () => {
  it("reflects the controlled value into the DOM", async () => {
    const [value, setValue] = createSignal("hello")
    const { container } = render(() => <Textarea value={value()} />)
    const el = container.querySelector("textarea")!

    expect(el.value).toBe("hello")

    setValue("hello world")
    await tick()
    expect(el.value).toBe("hello world")
  })

  it("forwards the ref to the underlying textarea", () => {
    let captured: HTMLTextAreaElement | undefined
    render(() => (
      <Textarea
        ref={(el: HTMLTextAreaElement) => {
          captured = el
        }}
      />
    ))
    expect(captured).toBeInstanceOf(HTMLTextAreaElement)
  })

  // Regression: voice typing / IME dictation must not lose focus.
  // Writing to `el.value` mid-composition aborts the dictation session, which
  // drops focus and dismisses the soft keyboard on iOS/Android.
  it("does not overwrite the textarea value during an IME/voice composition", async () => {
    const [value, setValue] = createSignal("")
    const { container } = render(() => <Textarea value={value()} />)
    const el = container.querySelector("textarea")!

    fireEvent.compositionStart(el)

    // Simulate dictation inserting an interim result directly into the element,
    // followed by the onInput -> setMessage round trip updating the signal.
    el.value = "speaking"
    setValue("speaking")
    await tick()
    expect(el.value).toBe("speaking")

    // A further interim result — still no value write-back from the effect.
    el.value = "speaking now"
    setValue("speaking now")
    await tick()
    expect(el.value).toBe("speaking now")

    // Once the composition commits, the controlled value re-syncs cleanly.
    fireEvent.compositionEnd(el)
    await tick()
    expect(el.value).toBe("speaking now")
  })

  it("re-syncs the DOM value when state diverges after composition ends", async () => {
    const [value, setValue] = createSignal("draft")
    const { container } = render(() => <Textarea value={value()} />)
    const el = container.querySelector("textarea")!
    expect(el.value).toBe("draft")

    fireEvent.compositionStart(el)
    // State is programmatically cleared mid-composition (e.g. message sent).
    setValue("")
    await tick()

    // The clear is deferred until the composition ends, then applied.
    fireEvent.compositionEnd(el)
    await tick()
    expect(el.value).toBe("")
  })

  it("still calls a consumer's composition handlers", () => {
    let started = 0
    let ended = 0
    const { container } = render(() => (
      <Textarea
        onCompositionStart={() => {
          started += 1
        }}
        onCompositionEnd={() => {
          ended += 1
        }}
      />
    ))
    const el = container.querySelector("textarea")!

    fireEvent.compositionStart(el)
    fireEvent.compositionEnd(el)

    expect(started).toBe(1)
    expect(ended).toBe(1)
  })
})
