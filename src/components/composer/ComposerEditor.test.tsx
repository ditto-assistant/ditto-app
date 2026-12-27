import { fireEvent, render, screen, waitFor } from "@solidjs/testing-library"
import { flush } from "solid-js"
import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest"

import type { ComposerTextElement } from "@/lib/chat/composerField"
import { createComposerField } from "@/lib/chat/composerField"
import * as composerEditorModule from "./ComposerEditor"
import type { ComposerRichEditorProps } from "./ComposerRichEditor"

let { ComposerEditor, preloadComposerRichEditor } = composerEditorModule
const gate = {
  open: () => {},
  fail: (_error: Error) => {},
}

let loads = 0
/**
 * A copy of the module that has not loaded the rich editor, as at app start.
 * `vi.resetModules()` would also give it a second copy of Solid.
 */
async function freshModule() {
  const wait = new Promise<void>((resolve, reject) => {
    gate.open = resolve
    gate.fail = reject
  })
  wait.catch(() => {})
  vi.doMock("./ComposerRichEditor", async (importActual) => {
    await wait
    return importActual()
  })
  loads += 1
  const module = (await import(
    /* @vite-ignore */ `./ComposerEditor.tsx?load=${loads}`
  )) as typeof composerEditorModule
  ;({ ComposerEditor, preloadComposerRichEditor } = module)
}

const TEST_ID = "chat-composer-textarea"
const field = () => screen.getByTestId(TEST_ID) as ComposerTextElement
const isPlain = () => field() instanceof HTMLTextAreaElement

/** SendMessage's side of the contract: one draft, one field owner. */
function mountComposer(props: Partial<ComposerRichEditorProps> = {}) {
  const owner = createComposerField()
  const state = { draft: "", adopted: [] as ComposerTextElement[] }
  const view = render(() => (
    <ComposerEditor
      data-testid={TEST_ID}
      aria-label="Message Ditto"
      placeholder="Ask anything"
      ref={(element) => {
        state.adopted.push(element)
        owner.attach(element, state.draft)
      }}
      {...props}
      onInput={(event) => {
        state.draft = event.currentTarget.value
        props.onInput?.(event)
      }}
    />
  ))
  return { view, state }
}

const type = (text: string) => {
  const element = field() as unknown as HTMLTextAreaElement
  element.value = text
  element.setSelectionRange(text.length, text.length)
  fireEvent.input(element)
}

/** Let every already-settled promise and queued task run. */
const settle = async () => {
  await new Promise((resolve) => setTimeout(resolve, 20))
  flush()
}

describe("ComposerEditor", () => {
  beforeEach(freshModule)

  // jsdom has no layout, and ProseMirror measures the selection it scrolls to.
  beforeAll(() => {
    Range.prototype.getClientRects = () => [] as unknown as DOMRectList
    Range.prototype.getBoundingClientRect = () => new DOMRect()
  })

  it("inserts a modified Enter in a formatted selection with undo", async () => {
    const { state } = mountComposer({
      onKeyDown(event) {
        if (event.key === "Enter" && event.ctrlKey) {
          event.preventDefault()
          field().insertLineBreak?.()
        }
      },
    })
    type("**alphaxbeta**")
    gate.open()
    await waitFor(() => expect(isPlain()).toBe(false))
    field().focus()
    field().setSelectionRange(7, 8)
    fireEvent.keyDown(field(), { key: "Enter", ctrlKey: true })
    expect(state.draft).toBe("**alpha**\n**beta**")
    fireEvent.keyDown(field(), { key: "z", ctrlKey: true })
    expect(state.draft).toBe("**alphaxbeta**")
  })

  it("takes typing before the rich editor loads, then carries it over", async () => {
    const { state } = mountComposer()
    expect(isPlain()).toBe(true)
    field().focus()
    type("hello there")
    field().setSelectionRange(2, 5)

    gate.open()
    await waitFor(() => expect(isPlain()).toBe(false))

    expect(screen.getAllByTestId(TEST_ID)).toHaveLength(1)
    expect(field().value).toBe("hello there")
    expect(field()).toHaveFocus()
    expect([field().selectionStart, field().selectionEnd]).toEqual([2, 5])
    expect(state.draft).toBe("hello there")
    expect(state.adopted).toHaveLength(2)
  })

  it("does not take focus it did not have, or report a blur", async () => {
    const onBlur = vi.fn()
    mountComposer({ onBlur })
    gate.open()
    await waitFor(() => expect(isPlain()).toBe(false))
    expect(field()).not.toHaveFocus()
    expect(onBlur).not.toHaveBeenCalled()
  })

  it("does not report the handover as leaving the composer", async () => {
    const onBlur = vi.fn()
    mountComposer({ onBlur })
    field().focus()
    gate.open()
    await waitFor(() => expect(isPlain()).toBe(false))
    expect(field()).toHaveFocus()
    expect(onBlur).not.toHaveBeenCalled()
  })

  it("waits for an open composition to end", async () => {
    mountComposer()
    field().focus()
    fireEvent.compositionStart(field())
    type("にほ")
    gate.open()
    await settle()
    expect(isPlain()).toBe(true)

    type("日本")
    fireEvent.compositionEnd(field())
    await waitFor(() => expect(isPlain()).toBe(false))
    expect(field().value).toBe("日本")
  })

  it("leaves a phone's focused field alone until it loses focus", async () => {
    mountComposer({ isMobile: true })
    field().focus()
    type("on my way")
    gate.open()
    await settle()
    expect(isPlain()).toBe(true)

    field().blur()
    await waitFor(() => expect(isPlain()).toBe(false))
    expect(field().value).toBe("on my way")
  })

  it("keeps the plain field when the editor cannot load", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => {})
    const { state } = mountComposer()
    gate.fail(new Error("offline"))
    await settle()
    expect(isPlain()).toBe(true)
    type("still works")
    expect(state.draft).toBe("still works")
  })

  it("sends on Enter, and leaves line breaks to the field", async () => {
    const onKeyDown = vi.fn()
    mountComposer({ onKeyDown })
    fireEvent.keyDown(field(), { key: "Enter", shiftKey: true })
    expect(onKeyDown).not.toHaveBeenCalled()
    fireEvent.keyDown(field(), { key: "Enter" })
    expect(onKeyDown).toHaveBeenCalledTimes(1)
  })

  it("renders the rich editor at once when it is already loaded", async () => {
    gate.open()
    await preloadComposerRichEditor()
    mountComposer()
    flush()
    expect(isPlain()).toBe(false)
  })
})
