import { afterEach, describe, expect, it, vi } from "vitest"
import { createComposerField } from "./composerField"

/**
 * jsdom has no IME, so a composition is the event pair a browser dispatches
 * around one. What these tests pin is the field's own rule: no script write
 * while a composition is open, and the held write lands at compositionend.
 */
function mount() {
  const textarea = document.createElement("textarea")
  document.body.append(textarea)
  const composing: boolean[] = []
  const field = createComposerField({
    onComposingChange: (next) => composing.push(next),
  })
  field.attach(textarea, "")
  const writes: string[] = []
  const descriptor = Object.getOwnPropertyDescriptor(
    HTMLTextAreaElement.prototype,
    "value"
  )!
  Object.defineProperty(textarea, "value", {
    configurable: true,
    get: () => descriptor.get!.call(textarea),
    set: (value: string) => {
      writes.push(value)
      descriptor.set!.call(textarea, value)
    },
  })
  // What a keystroke does: the browser sets the value and fires input, and
  // the composer's input handler moves the draft to it.
  const type = (value: string) => {
    descriptor.set!.call(textarea, value)
    textarea.dispatchEvent(new Event("input"))
    field.write(value)
  }
  const start = () =>
    textarea.dispatchEvent(new CompositionEvent("compositionstart"))
  const end = () =>
    textarea.dispatchEvent(new CompositionEvent("compositionend"))
  return { textarea, field, writes, composing, type, start, end }
}

afterEach(() => {
  document.body.replaceChildren()
  vi.useRealTimers()
})

describe("createComposerField", () => {
  it("replaces touched text when switching accounts, but waits for composition to end", () => {
    const { textarea, field, type, start, end } = mount()
    type("previous account")
    start()
    field.write("", { replace: true })
    expect(textarea.value).toBe("previous account")
    end()
    expect(textarea.value).toBe("")
  })

  it("replaces a touched field even if the new account has the same empty draft", () => {
    const { textarea, field } = mount()
    textarea.value = "previous account"
    textarea.dispatchEvent(new Event("input"))
    field.write("", { replace: true })
    expect(textarea.value).toBe("")
  })
  it("keeps what was typed when a stale, unchanged draft is written", () => {
    // The draft signal lags the DOM by a flush; a write of the old draft
    // must not erase the keystroke that is about to update it.
    const { textarea, field, writes } = mount()
    textarea.value = "Make a"
    writes.length = 0
    textarea.dispatchEvent(new Event("input"))
    field.write("")
    expect(writes).toEqual([])
    expect(textarea.value).toBe("Make a")
  })

  it("brings an untouched field back to the draft", () => {
    const { textarea, field } = mount()
    field.attach(textarea, "restored draft")
    // Something else (the wrapper's initial value) wrote over it.
    textarea.value = ""
    field.write("restored draft")
    expect(textarea.value).toBe("restored draft")
  })

  it("writes only when the field disagrees with the draft", () => {
    const { field, writes, type } = mount()
    type("hello")
    field.write("hello")
    expect(writes).toEqual([])
    field.write("")
    expect(writes).toEqual([""])
  })

  it("holds a write while a composition is open and applies it at compositionend", () => {
    const { textarea, field, writes, composing, type, start, end } = mount()
    type("Gboard keeps wor")
    start()
    expect(field.composing()).toBe(true)
    field.write("")
    // Not now: the keyboard still owns "wor".
    expect(writes).toEqual([])
    expect(textarea.value).toBe("Gboard keeps wor")
    end()
    expect(writes).toEqual([""])
    expect(textarea.value).toBe("")
    expect(composing).toEqual([true, false])
  })

  it("drops a held write when typing in the composition catches the draft up", () => {
    const { textarea, field, writes, type, start, end } = mount()
    type("sent text")
    start()
    field.write("")
    // The user keeps composing; the draft follows the field.
    textarea.value = "newer"
    textarea.dispatchEvent(new Event("input"))
    writes.length = 0
    field.write("newer")
    end()
    expect(writes).toEqual([])
    expect(textarea.value).toBe("newer")
  })

  it("keeps only the newest held write", () => {
    const { textarea, field, writes, start, end } = mount()
    start()
    field.write("first")
    field.write("second")
    end()
    expect(writes).toEqual(["second"])
    expect(textarea.value).toBe("second")
  })

  it("drops a held write superseded by a write after the composition", () => {
    const { textarea, field, writes, type, start, end } = mount()
    type("sent text")
    start()
    field.write("")
    end()
    type("typed after")
    field.write("typed after")
    expect(writes).toEqual([""])
    expect(textarea.value).toBe("typed after")
  })

  it("commits an open composition by moving focus out and back", async () => {
    const { textarea, field, start, end } = mount()
    textarea.focus()
    start()
    // Browsers finish a composition when focus leaves the field.
    textarea.addEventListener("blur", () => end(), { once: true })
    await field.commitComposition()
    expect(field.composing()).toBe(false)
    expect(document.activeElement).toBe(textarea)
  })

  it("does not wait forever when the browser leaves a composition open", async () => {
    vi.useFakeTimers()
    const { field, writes, textarea, type, start, end } = mount()
    type("Gboard keeps wor")
    textarea.focus()
    start()
    const committed = field.commitComposition()
    await vi.advanceTimersByTimeAsync(200)
    await committed
    // Still composing, so a clear is still held, not applied.
    field.write("")
    expect(writes).toEqual([])
    end()
    expect(writes).toEqual([""])
  })

  it("is a no-op with nothing composing", async () => {
    const { field, textarea } = mount()
    const blur = vi.fn()
    textarea.addEventListener("blur", blur)
    textarea.focus()
    await field.commitComposition()
    expect(blur).not.toHaveBeenCalled()
  })

  it("reports hasHeldClear only while an empty clear is held behind an open composition", () => {
    const { textarea, field, type, start, end } = mount()
    type("Gboard keeps wor")
    expect(field.hasHeldClear()).toBe(false)
    start()
    field.write("")
    expect(field.hasHeldClear()).toBe(true)
    expect(textarea.value).toBe("Gboard keeps wor")
    // A raw input event during the open composition supersedes the held clear
    // immediately, even before draft synchronization calls write().
    textarea.value = "typed before sync"
    textarea.dispatchEvent(new Event("input", { bubbles: true }))
    expect(field.hasHeldClear()).toBe(false)
    // Typing synced text keeps hasHeldClear false.
    type("fresh follow-up")
    expect(field.hasHeldClear()).toBe(false)
    // Clearing again holds once more until compositionend drains it.
    field.write("")
    expect(field.hasHeldClear()).toBe(true)
    end()
    expect(field.hasHeldClear()).toBe(false)
    expect(textarea.value).toBe("")
  })
})
