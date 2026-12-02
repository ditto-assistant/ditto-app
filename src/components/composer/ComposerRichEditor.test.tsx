import { cleanup, render, screen, waitFor } from "@solidjs/testing-library"
import { afterEach, describe, expect, it, vi } from "vitest"

import { ComposerRichEditor } from "@/components/composer/ComposerRichEditor"
import type { ComposerTextElement } from "@/lib/chat/composerField"
import type { ComposerContextMention } from "@/lib/contextMentions"

afterEach(() => cleanup())

describe("ComposerRichEditor", () => {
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

  it("prevents ProseMirror insertion on delegated pastes while letting the event bubble to the form", () => {
    let field: ComposerTextElement | undefined
    const formPaste = vi.fn()

    render(() => (
      <form onPaste={formPaste}>
        <ComposerRichEditor
          ref={(el) => {
            field = el
          }}
          maxInlinePasteLength={10}
        />
      </form>
    ))

    const dispatchPaste = (text: string) => {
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
      field!.dispatchEvent(event)
      return event
    }

    const memoryPaste = dispatchPaste("ditto://memory/abc123")
    expect(memoryPaste.defaultPrevented).toBe(true)
    expect(formPaste).toHaveBeenCalledTimes(1)
    expect(field!.value).toBe("")

    const longPaste = dispatchPaste("0123456789abcdef")
    expect(longPaste.defaultPrevented).toBe(true)
    expect(formPaste).toHaveBeenCalledTimes(2)
    expect(field!.value).toBe("")
  })
})
