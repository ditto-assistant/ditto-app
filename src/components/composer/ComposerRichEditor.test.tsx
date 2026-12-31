import { cleanup, render, screen, waitFor } from "@solidjs/testing-library"
import { EditorView } from "@tiptap/pm/view"
import { createSignal, flush } from "solid-js"
import { afterEach, describe, expect, it, vi } from "vitest"

import { ComposerRichEditor } from "@/components/composer/ComposerRichEditor"
import type { ComposerTextElement } from "@/lib/chat/composerField"
import { createComposerScrollFollow } from "@/lib/chat/composerScrollFollow"
import type { ComposerContextMention } from "@/lib/contextMentions"

afterEach(() => cleanup())

describe("ComposerRichEditor", () => {
  it("splits the draft on Shift+Enter while the picker is active", () => {
    const onKeyDown = vi.fn()
    render(() => <ComposerRichEditor mentionActive onKeyDown={onKeyDown} />)
    const field = screen.getByTestId(
      "chat-composer-textarea"
    ) as ComposerTextElement
    field.value = "draft @next"
    field.setSelectionRange(7, 7)
    field.dispatchEvent(
      new KeyboardEvent("keydown", {
        key: "Enter",
        keyCode: 13,
        shiftKey: true,
        bubbles: true,
        cancelable: true,
      })
    )
    expect(onKeyDown).not.toHaveBeenCalled()
    expect(field.value).toBe("draft @\nnext")
  })
  it("inserts a single initial desktop @ with normal selection and undo", () => {
    vi.stubGlobal("dittoDesktop", { platform: "electron" })
    try {
      const onInput = vi.fn()
      render(() => <ComposerRichEditor onInput={onInput} />)
      const field = screen.getByTestId(
        "chat-composer-textarea"
      ) as ComposerTextElement
      const key = (extra: KeyboardEventInit = {}) =>
        field.dispatchEvent(
          new KeyboardEvent("keydown", {
            key: "@",
            code: "Digit2",
            shiftKey: true,
            bubbles: true,
            cancelable: true,
            ...extra,
          })
        )
      expect(key({ isComposing: true })).toBe(true)
      expect(key({ altKey: true })).toBe(true)
      expect(field.value).toBe("")
      expect(key()).toBe(false)
      expect(field.value).toBe("@")
      expect(field.selectionStart).toBe(1)
      expect(onInput).toHaveBeenCalledOnce()
      expect(key()).toBe(true)
      expect(
        key({ key: "z", code: "KeyZ", ctrlKey: true, shiftKey: false })
      ).toBe(false)
      expect(field.value).toBe("")
    } finally {
      vi.unstubAllGlobals()
    }
  })

  it("keeps native focus and skips caret hit testing only in the empty desktop paragraph", () => {
    const hit = vi
      .spyOn(EditorView.prototype, "posAtCoords")
      .mockReturnValue(null)
    const onMouseDown = vi.fn()
    vi.stubGlobal("dittoDesktop", { platform: "electron" })
    try {
      render(() => <ComposerRichEditor onMouseDown={onMouseDown} />)
      const field = screen.getByTestId(
        "chat-composer-textarea"
      ) as ComposerTextElement
      const press = () =>
        field.dispatchEvent(
          new MouseEvent("mousedown", {
            bubbles: true,
            cancelable: true,
            button: 0,
            detail: 1,
          })
        )
      expect(press()).toBe(true)
      expect(onMouseDown).toHaveBeenCalledOnce()
      expect(hit).not.toHaveBeenCalled()
      field.value = "Hello"
      press()
      expect(hit).toHaveBeenCalled()
    } finally {
      hit.mockRestore()
      vi.unstubAllGlobals()
    }
  })

  it("mounts a TipTap contenteditable textbox with textarea-compatible value/selection bridge and placeholder", async () => {
    let field: ComposerTextElement | undefined
    const onInput = vi.fn()

    render(() => (
      <ComposerRichEditor
        ref={(el) => {
          field = el
        }}
        placeholder="Message Ditto"
        aria-label="Message Ditto"
        onInput={onInput}
      />
    ))

    const textbox = screen.getByTestId("chat-composer-textarea")
    expect(textbox).toBe(field)
    expect(textbox).toHaveAttribute("role", "textbox")
    expect(textbox).toHaveAttribute("aria-multiline", "true")
    expect(textbox).toHaveAttribute("data-composer-rich-text", "true")
    expect(
      screen.getByTestId("composer-rich-editor-placeholder")
    ).toHaveTextContent("Message Ditto")

    // Programmatic write parses Markdown into rich DOM nodes and hides placeholder
    field!.value = "# Heading\n- **Bold** item\n- [ ] Task item"
    expect(field!.value).toBe("# Heading\n- **Bold** item\n- [ ] Task item")
    expect(textbox.querySelector("h1")?.textContent).toBe("Heading")
    expect(textbox.querySelector("strong")?.textContent).toBe("Bold")
    expect(textbox.querySelectorAll("li[data-checked]").length).toBe(1)
    await waitFor(() =>
      expect(
        screen.queryByTestId("composer-rich-editor-placeholder")
      ).toBeNull()
    )

    // Selection mapping works in Markdown offsets
    field!.setSelectionRange(2, 9)
    expect(field!.selectionStart).toBe(2)
    expect(field!.selectionEnd).toBe(9)

    // Clearing restores placeholder
    field!.value = ""
    expect(field!.value).toBe("")
    await waitFor(() =>
      expect(
        screen.getByTestId("composer-rich-editor-placeholder")
      ).toBeInTheDocument()
    )
  })

  it("decorates committed @ mentions inline inside the rich editor", () => {
    let field: ComposerTextElement | undefined
    const mentions: ComposerContextMention[] = [
      {
        displayToken: "@GitHub",
        mention: { type: "app", id: "github", token: "@app:github" },
      },
    ]

    render(() => (
      <ComposerRichEditor
        ref={(el) => {
          field = el
        }}
        mentions={mentions}
      />
    ))

    field!.value = "Check @GitHub issues"
    const chip = field!.querySelector("[data-composer-mention]")
    expect(chip).not.toBeNull()
    expect(chip).toHaveAttribute("data-mention-kind", "app")
    expect(chip).toHaveAttribute("data-mention-token", "@GitHub")
    expect(chip?.textContent).toBe("@GitHub")
  })

  it("delegates memory-link and oversized pastes only when the form will consume them", () => {
    const dispatchPaste = (target: ComposerTextElement, text: string) => {
      const event = new Event("paste", {
        bubbles: true,
        cancelable: true,
      }) as ClipboardEvent
      Object.defineProperty(event, "clipboardData", {
        value: {
          files: [],
          getData: (type: string) => (type === "text/plain" ? text : ""),
        },
      })
      target.dispatchEvent(event)
      return event
    }

    // 1. Enabled memory references + active long-paste threshold: both delegate
    //    to the form without inserting into ProseMirror.
    let field: ComposerTextElement | undefined
    const formPaste = vi.fn()

    const { unmount } = render(() => (
      <form onPaste={formPaste}>
        <ComposerRichEditor
          ref={(el) => {
            field = el
          }}
          maxInlinePasteLength={10}
          memoryReferencesEnabled
        />
      </form>
    ))

    const memoryPaste = dispatchPaste(field!, "ditto://memory/abc123")
    expect(memoryPaste.defaultPrevented).toBe(true)
    expect(formPaste).toHaveBeenCalledTimes(1)
    expect(field!.value).toBe("")

    const longPaste = dispatchPaste(field!, "0123456789abcdef")
    expect(longPaste.defaultPrevented).toBe(true)
    expect(formPaste).toHaveBeenCalledTimes(2)
    expect(field!.value).toBe("")

    // Replacing a selection that keeps total length below maxInlinePasteLength
    // inserts inline instead of delegating (matching SendMessage's nextTextareaValueLength).
    field!.value = "123456789"
    field!.setSelectionRange(0, 6)
    const replacingPaste = dispatchPaste(field!, "abcd")
    expect(replacingPaste.defaultPrevented).toBe(true)
    expect(field!.value).toBe("abcd789")
    unmount()

    // 2. Disabled memory references & no long-paste threshold (e.g. temporary
    //    chat or response in progress): pastes insert inline instead of dropping.
    let unlockedField: ComposerTextElement | undefined
    render(() => (
      <ComposerRichEditor
        ref={(el) => {
          unlockedField = el
        }}
        memoryReferencesEnabled={false}
      />
    ))

    dispatchPaste(unlockedField!, "ditto://memory/abc123")
    expect(unlockedField!.value).toBe("ditto://memory/abc123")

    unlockedField!.value = ""
    dispatchPaste(unlockedField!, "0123456789abcdef")
    expect(unlockedField!.value).toBe("0123456789abcdef")
  })

  it("inserts plain text when clipboard carries a string-kind image flavor, and delegates file items", () => {
    let field: ComposerTextElement | undefined
    const formPaste = vi.fn()

    render(() => (
      <form onPaste={formPaste}>
        <ComposerRichEditor
          ref={(el) => {
            field = el
          }}
        />
      </form>
    ))

    const stringImagePaste = new Event("paste", {
      bubbles: true,
      cancelable: true,
    }) as ClipboardEvent
    Object.defineProperty(stringImagePaste, "clipboardData", {
      value: {
        files: [],
        items: [
          { kind: "string", type: "text/plain" },
          { kind: "string", type: "image/svg+xml" },
        ],
        getData: (type: string) =>
          type === "text/plain" ? "copied label" : "",
      },
    })
    field!.dispatchEvent(stringImagePaste)
    expect(field!.value).toBe("copied label")

    const fileItemPaste = new Event("paste", {
      bubbles: true,
      cancelable: true,
    }) as ClipboardEvent
    Object.defineProperty(fileItemPaste, "clipboardData", {
      value: {
        files: [],
        items: [{ kind: "file", type: "image/png" }],
        getData: () => "",
      },
    })
    field!.dispatchEvent(fileItemPaste)
    expect(fileItemPaste.defaultPrevented).toBe(true)
    expect(formPaste).toHaveBeenCalledTimes(2)
    expect(field!.value).toBe("copied label")
  })

  it("inserts the text of copied cells that come with a picture of them", () => {
    let field: ComposerTextElement | undefined
    render(() => (
      <ComposerRichEditor
        ref={(el) => {
          field = el
        }}
      />
    ))
    const event = new Event("paste", { bubbles: true, cancelable: true })
    const flavors: Record<string, string> = {
      "text/plain": "Name Qty",
      "text/html": "<table><tr><td>Name</td><td>Qty</td></tr></table>",
    }
    Object.defineProperty(event, "clipboardData", {
      value: {
        files: [new File(["x"], "image.png", { type: "image/png" })],
        items: [],
        getData: (type: string) => flavors[type] ?? "",
      },
    })
    field!.dispatchEvent(event)
    expect(field!.value).toBe("Name Qty")
  })

  it("scrolls to newest dictated and end-typed text, pauses on user scroll-up, and leaves short prompts untouched", () => {
    let field: ComposerTextElement | undefined
    const scrollFollow = createComposerScrollFollow()

    render(() => (
      <ComposerRichEditor
        ref={(el) => {
          field = el
        }}
        onInput={(event) => scrollFollow.onInput(event.currentTarget)}
        onScroll={(event) => scrollFollow.onScroll(event.currentTarget)}
      />
    ))

    let clientHeight = 44
    let scrollHeight = 44
    let scrollTop = 0
    let scrollTopWrites = 0

    Object.defineProperty(field!, "clientHeight", {
      configurable: true,
      get: () => clientHeight,
    })
    Object.defineProperty(field!, "scrollHeight", {
      configurable: true,
      get: () => scrollHeight,
    })
    Object.defineProperty(field!, "scrollTop", {
      configurable: true,
      get: () => scrollTop,
      set: (next: number) => {
        scrollTopWrites += 1
        const maxScroll = Math.max(0, scrollHeight - clientHeight)
        scrollTop = Math.max(0, Math.min(maxScroll, next))
      },
    })

    // 1. Short prompt does not write scrollTop or change layout
    field!.value = "Short prompt"
    scrollFollow.onDictationText(field!)
    expect(scrollTop).toBe(0)
    expect(scrollTopWrites).toBe(0)

    // 2. Long dictated text overflows max-height and follows the last word
    clientHeight = 200
    scrollHeight = 420
    scrollFollow.preserveScrollAcrossWrite(field!, () => {
      field!.value = Array.from(
        { length: 24 },
        (_, i) => `Dictated sentence ${i + 1}.`
      ).join("\n")
    })
    scrollFollow.onDictationText(field!, { allowSilenceResume: true })
    expect(scrollTop).toBe(220)

    // 3. Deliberate user scroll-up pauses follow across subsequent setContent writes
    scrollTop = 24
    field!.dispatchEvent(new Event("scroll"))
    expect(scrollFollow.isPausedByUser()).toBe(true)

    scrollHeight = 520
    scrollFollow.preserveScrollAcrossWrite(field!, () => {
      field!.value = `${field!.value}\nDictated sentence 25.`
    })
    scrollFollow.onDictationText(field!, { allowSilenceResume: true })
    expect(scrollTop).toBe(24)

    // 4. Returning to the bottom resumes follow when typing at the end
    scrollTop = 320
    field!.dispatchEvent(new Event("scroll"))
    expect(scrollFollow.isPausedByUser()).toBe(false)

    scrollHeight = 560
    field!.setSelectionRange(field!.value.length, field!.value.length)
    scrollFollow.onInput(field!)
    expect(scrollTop).toBe(360)

    scrollFollow.reset()
  })
})

it("keeps native focus getters bound when the composer loses focus", () => {
  const next = document.createElement("button")
  const observed: unknown[] = []
  render(() => (
    <ComposerRichEditor
      aria-label="Message Ditto"
      placeholder="Message"
      onBlur={(event) =>
        observed.push(event.relatedTarget, event.currentTarget)
      }
    />
  ))
  const field = screen.getByTestId("chat-composer-textarea")
  const event = new FocusEvent("blur", { relatedTarget: next })
  Object.defineProperty(event, "relatedTarget", {
    get(this: FocusEvent) {
      if (this !== event) throw new TypeError("Illegal invocation")
      return next
    },
  })
  field.dispatchEvent(event)
  expect(observed).toEqual([next, field])
})

it("skips redundant DOM attribute writes per keystroke when optimizePropSync is enabled", () => {
  const [draft, setDraft] = createSignal("")
  const [busy, setBusy] = createSignal(false)
  let field: ComposerTextElement | undefined

  render(() => (
    <ComposerRichEditor
      ref={(el) => {
        field = el
      }}
      optimizePropSync={true}
      aria-label="Message Ditto"
      aria-busy={busy() ? "true" : undefined}
      data-has-prompt-suggestion={draft().startsWith("#") ? "false" : "false"}
      style={{ opacity: 1, cursor: "text" }}
      mentions={[]}
    />
  ))

  expect(field).toBeDefined()
  const setAttrSpy = vi.spyOn(field!, "setAttribute")

  // Simulate 5 keystrokes that re-evaluate reactive props without changing resolved values.
  for (const next of ["h", "he", "hel", "hell", "hello"]) {
    setDraft(next)
    flush()
  }
  expect(setAttrSpy).toHaveBeenCalledTimes(0)

  // Real attribute changes still propagate.
  setBusy(true)
  flush()
  expect(setAttrSpy).toHaveBeenCalledWith("aria-busy", "true")
  expect(field).toHaveAttribute("aria-busy", "true")
})

it.each([true, false])(
  "renames the textbox without mutating the editor root (optimized %s)",
  (optimized) => {
    const [name, setName] = createSignal("Message Ditto")
    render(() => (
      <ComposerRichEditor aria-label={name()} optimizePropSync={optimized} />
    ))
    const field = screen.getByRole("textbox", { name: "Message Ditto" })
    const observe = new MutationObserver(() => {})
    observe.observe(field, { attributes: true })
    try {
      setName("Message Research")
      flush()
      expect(screen.getByRole("textbox", { name: "Message Research" })).toBe(
        field
      )
      expect(observe.takeRecords()).toHaveLength(0)
      setName("")
      flush()
      expect(field).not.toHaveAttribute("aria-labelledby")
    } finally {
      observe.disconnect()
    }
  }
)
