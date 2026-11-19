import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@solidjs/testing-library"
import { createSignal, flush } from "solid-js"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { MarkdownWysiwygEditor } from "./MarkdownWysiwygEditor"

vi.mock("@/hooks/useArtifactViewer", () => ({
  useArtifactViewer: () => ({ viewArtifact: vi.fn() }),
}))
vi.mock("@/hooks/useMemoryViewer", () => ({
  useMemoryViewer: () => ({ viewMemory: vi.fn() }),
}))
vi.mock("@/hooks/useSubjectViewer", () => ({
  useSubjectViewer: () => ({ viewSubjectById: vi.fn() }),
}))

// jsdom has no native editing engine. Exercise selection, command dispatch,
// serialization and gating here; native command behavior needs browser QA.
const execCommand = vi.fn()
const queryCommandEnabled = vi.fn(() => false)
const nativeKeys = [
  "execCommand",
  "queryCommandEnabled",
  "queryCommandState",
  "queryCommandValue",
] as const
const originalDescriptors = nativeKeys.map((key) =>
  Object.getOwnPropertyDescriptor(document, key)
)

beforeEach(() => {
  execCommand.mockReset().mockReturnValue(true)
  queryCommandEnabled.mockReset().mockReturnValue(false)
  Object.defineProperties(document, {
    execCommand: { configurable: true, value: execCommand },
    queryCommandEnabled: { configurable: true, value: queryCommandEnabled },
    queryCommandState: { configurable: true, value: () => false },
    queryCommandValue: { configurable: true, value: () => "p" },
  })
})
afterEach(() => {
  cleanup()
  window.getSelection()?.removeAllRanges()
  nativeKeys.forEach((key, index) => {
    const descriptor = originalDescriptors[index]
    if (descriptor) Object.defineProperty(document, key, descriptor)
    else Reflect.deleteProperty(document, key)
  })
})

const mount = (showToolbar?: boolean, initialContent = "Launch notes") => {
  HTMLElement.prototype.scrollIntoView ??= vi.fn()
  const [content, setContent] = createSignal(initialContent)
  const [canEdit, setCanEdit] = createSignal(true)
  const onSave = vi.fn()
  render(() => (
    <MarkdownWysiwygEditor
      content={content()}
      setContent={setContent}
      canEdit={canEdit()}
      restoreToken={0}
      imageHydrationToken={0}
      showToolbar={showToolbar}
      onSave={onSave}
    />
  ))
  flush()
  const editor = screen.getByRole("textbox")
  const selectText = () => {
    editor.focus()
    const range = document.createRange()
    range.selectNodeContents(editor.querySelector("p,li,code,h1")!)
    window.getSelection()?.removeAllRanges()
    window.getSelection()?.addRange(range)
    document.dispatchEvent(new Event("selectionchange"))
    flush()
  }
  return { editor, content, selectText, setCanEdit, onSave }
}

describe("Markdown formatting toolbar", () => {
  it("leaves legacy editor chrome unchanged unless enabled", () => {
    mount()
    expect(screen.queryByRole("toolbar")).not.toBeInTheDocument()
  })

  it.each([
    ["Bold", "bold", "strong", "**Launch notes**"],
    ["Italic", "italic", "em", "*Launch notes*"],
  ])(
    "restores selection for %s and serializes the command result",
    (label, command, tag, markdown) => {
      const { editor, content, selectText, onSave } = mount(true)
      selectText()
      const scrollOwner = editor.parentElement!
      scrollOwner.scrollTop = 120
      const button = screen.getByRole("button", { name: label })
      button.focus()
      window.getSelection()?.removeAllRanges()
      execCommand.mockImplementation(() => {
        expect(document.activeElement).toBe(editor)
        const range = window.getSelection()!.getRangeAt(0)
        expect(range.toString()).toBe("Launch notes")
        range.surroundContents(document.createElement(tag))
        scrollOwner.scrollTop = 0
        return true
      })
      fireEvent.click(button)
      flush()
      expect(execCommand).toHaveBeenCalledWith(command, false, undefined)
      expect(content()).toBe(markdown)
      expect(scrollOwner.scrollTop).toBe(120)
      fireEvent.keyDown(editor, { key: "s", ctrlKey: true })
      flush()
      expect(onSave).toHaveBeenCalledOnce()
    }
  )

  it("dispatches paragraph and list commands while preserving keyboard navigation", () => {
    const { selectText } = mount(true)
    selectText()
    const style = screen.getByRole("combobox", { name: "Paragraph style" })
    fireEvent.change(style, { target: { value: "h2" } })
    flush()
    expect(execCommand).toHaveBeenLastCalledWith("formatBlock", false, "h2")
    fireEvent.click(screen.getByRole("button", { name: "Bulleted list" }))
    flush()
    expect(execCommand).toHaveBeenLastCalledWith(
      "insertUnorderedList",
      false,
      undefined
    )
    fireEvent.click(screen.getByRole("button", { name: "Numbered list" }))
    flush()
    expect(execCommand).toHaveBeenLastCalledWith(
      "insertOrderedList",
      false,
      undefined
    )
    const bold = screen.getByRole("button", { name: "Bold" })
    bold.focus()
    fireEvent.keyDown(bold, { key: "ArrowRight" })
    flush()
    expect(screen.getByRole("button", { name: "Italic" })).toHaveFocus()
  })

  it("gates history by native availability and all commands by edit permission", () => {
    const { selectText, setCanEdit } = mount(true)
    const undo = screen.getByRole("button", { name: "Undo" })
    expect(undo).toBeDisabled()
    expect(screen.getByRole("button", { name: "Redo" })).toBeDisabled()
    queryCommandEnabled.mockImplementation(
      (command?: string) => command === "undo"
    )
    selectText()
    expect(undo).toBeEnabled()
    fireEvent.click(undo)
    flush()
    expect(execCommand).toHaveBeenLastCalledWith("undo", false, undefined)
    execCommand.mockClear()
    setCanEdit(false)
    flush()
    for (const control of screen.getAllByRole("button"))
      expect(control).toBeDisabled()
    for (const select of screen.getAllByRole("combobox")) {
      if (select.getAttribute("aria-label") === "Zoom")
        expect(select).toBeEnabled()
      else expect(select).toBeDisabled()
    }
    fireEvent.click(screen.getByRole("button", { name: "Bold" }))
    flush()
    expect(execCommand).not.toHaveBeenCalled()
  })

  it("keeps secondary formatting in a menu and restores the document selection", async () => {
    const { editor, content, selectText } = mount(true)
    selectText()
    expect(
      screen.queryByRole("button", { name: "Strikethrough" })
    ).not.toBeInTheDocument()
    const more = screen.getByRole("button", { name: "More formatting" })
    fireEvent.pointerDown(more, { button: 0, pointerType: "mouse" })
    flush()
    fireEvent.pointerUp(more, { button: 0, pointerType: "mouse" })
    flush()
    fireEvent.click(more)
    flush()
    const strike = await screen.findByRole("menuitemcheckbox", {
      name: "Strikethrough",
    })
    strike.focus()
    window.getSelection()?.removeAllRanges()
    execCommand.mockImplementation(() => {
      expect(document.activeElement).toBe(editor)
      const range = window.getSelection()!.getRangeAt(0)
      expect(range.toString()).toBe("Launch notes")
      range.surroundContents(document.createElement("s"))
      return true
    })
    fireEvent.keyDown(strike, { key: "Enter" })
    flush()
    expect(execCommand).toHaveBeenCalledWith("strikeThrough", false, undefined)
    expect(content()).toBe("~~Launch notes~~")
    await waitFor(() => expect(editor).toHaveFocus())
  })

  it("opens table insertion from More and returns to the persistent toolbar trigger", async () => {
    const { selectText } = mount(true)
    selectText()
    const more = screen.getByRole("button", { name: "More formatting" })
    fireEvent.pointerDown(more, { button: 0, pointerType: "mouse" })
    flush()
    fireEvent.pointerUp(more, { button: 0, pointerType: "mouse" })
    flush()
    fireEvent.click(more)
    flush()
    fireEvent.keyDown(
      await screen.findByRole("menuitem", { name: "Insert table" }),
      { key: "Enter" }
    )
    flush()
    expect(
      await screen.findByRole("dialog", { name: "Insert table" })
    ).toBeInTheDocument()
    await waitFor(() =>
      expect(screen.getByRole("spinbutton", { name: "Columns" })).toHaveFocus()
    )
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }))
    flush()
    await waitFor(() => expect(more).toHaveFocus())
  })

  it("skips hidden toolbar controls and scrolls only the toolbar to reveal focus", () => {
    mount(true).selectText()
    const toolbar = screen.getByRole("toolbar")
    const bold = screen.getByRole("button", { name: "Bold" })
    const italic = screen.getByRole("button", { name: "Italic" })
    const underline = screen.getByRole("button", { name: "Underline" })
    italic.style.display = "none"
    vi.spyOn(toolbar, "getBoundingClientRect").mockReturnValue({
      left: 0,
      right: 200,
    } as DOMRect)
    vi.spyOn(underline, "getBoundingClientRect").mockReturnValue({
      left: 210,
      right: 242,
    } as DOMRect)
    bold.focus()
    fireEvent.keyDown(bold, { key: "ArrowRight" })
    flush()
    expect(underline).toHaveFocus()
    expect(toolbar.scrollLeft).toBe(42)
  })
})

it.each([false, true])(
  "handles middle-click source links only in read mode (editable=%s)",
  (canEdit) => {
    const openExternal = vi.fn().mockResolvedValue({ ok: true })
    vi.stubGlobal("dittoDesktop", { platform: "electron", openExternal })
    const url = "https://github.com/ditto-assistant/ditto-app?tab=readme#guide"
    try {
      const { setCanEdit, content, onSave } = mount(
        true,
        `[Repository](${url})`
      )
      setCanEdit(canEdit)
      flush()
      const link = screen.getByRole("link", { name: "Repository" })
      expect(
        fireEvent(
          link,
          new MouseEvent("auxclick", {
            button: 1,
            bubbles: true,
            cancelable: true,
          })
        )
      ).toBe(canEdit)
      if (canEdit) expect(openExternal).not.toHaveBeenCalled()
      else expect(openExternal).toHaveBeenCalledExactlyOnceWith(url)
      expect(content()).toBe(`[Repository](${url})`)
      expect(onSave).not.toHaveBeenCalled()
    } finally {
      vi.unstubAllGlobals()
    }
  }
)
