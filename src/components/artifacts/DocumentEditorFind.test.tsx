import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@solidjs/testing-library"
import type { Editor } from "@tiptap/core"
import { createSignal, flush, Show } from "solid-js"
import { afterEach, describe, expect, it, vi } from "vitest"
import type { DocumentAssistantEditorBridge } from "./documentAssistantEditor"
import DocumentEditor from "./DocumentEditor"
import DocumentEditorFind from "./DocumentEditorFind"
import {
  createDocumentEditor,
  documentEditorMarkdown,
} from "./documentEditorEngine"

vi.mock("@/hooks/useArtifactViewer", () => ({
  useArtifactViewer: () => ({ viewArtifact: vi.fn() }),
}))
vi.mock("@/hooks/useMemoryViewer", () => ({
  useMemoryViewer: () => ({ viewMemory: vi.fn() }),
}))
vi.mock("@/hooks/useSubjectViewer", () => ({
  useSubjectViewer: () => ({ viewSubjectById: vi.fn() }),
}))

const editors: Editor[] = []
const listeners: Array<() => void> = []
const mountFind = (markdown = "**Alpha** and [ALPHA](https://example.com)") => {
  const [revision, setRevision] = createSignal(0)
  const [canEdit, setCanEdit] = createSignal(true)
  const [open, setOpen] = createSignal(true)
  const onChange = vi.fn()
  const element = document.createElement("div")
  document.body.append(element)
  const editor = createDocumentEditor({
    element,
    markdown,
    editable: true,
    onSave: vi.fn(),
    onUpdate: (value) => {
      onChange(value)
      setRevision((value) => value + 1)
    },
    onSelectionUpdate: () => setRevision((value) => value + 1),
  })
  editors.push(editor)
  const onClose = vi.fn(() => setOpen(false))
  render(() => (
    <Show when={open()}>
      <DocumentEditorFind
        editor={() => editor}
        revision={revision}
        canEdit={canEdit()}
        onClose={onClose}
      />
    </Show>
  ))
  flush()
  return {
    editor,
    onChange,
    onClose,
    makeReadOnly: () => {
      editor.setEditable(false, false)
      setCanEdit(false)
      flush()
    },
  }
}
const queryFor = (text: string) => {
  const input = screen.getByRole("textbox", { name: "Find in document" })
  fireEvent.input(input, { target: { value: text } })
  flush()
  return input
}
const replacementFor = (text: string) => {
  fireEvent.click(screen.getByRole("button", { name: "Replace" }))
  flush()
  fireEvent.input(screen.getByRole("textbox", { name: "Replace with" }), {
    target: { value: text },
  })
  flush()
}
const selectionText = (editor: Editor) =>
  editor.state.doc.textBetween(
    editor.state.selection.from,
    editor.state.selection.to
  )

afterEach(() => {
  cleanup()
  for (const editor of editors.splice(0)) editor.destroy()
  for (const remove of listeners.splice(0)) remove()
  document.body.replaceChildren()
  vi.restoreAllMocks()
})

describe("document find workflows", () => {
  it("navigates matches with Enter and Shift+Enter while retaining focus and rich content", () => {
    const { editor, onChange } = mountFind()
    const input = queryFor("alpha")
    expect(input).toHaveFocus()
    expect(screen.getByRole("status")).toHaveTextContent("2 matches")
    fireEvent.keyDown(input, { key: "Enter" })
    flush()
    expect(screen.getByRole("status")).toHaveTextContent("1 of 2")
    expect(selectionText(editor)).toBe("Alpha")
    fireEvent.keyDown(input, { key: "Enter", shiftKey: true })
    flush()
    expect(screen.getByRole("status")).toHaveTextContent("2 of 2")
    expect(selectionText(editor)).toBe("ALPHA")
    expect(input).toHaveFocus()
    expect(onChange).not.toHaveBeenCalled()
    queryFor("missing")
    expect(screen.getByRole("button", { name: "Next match" })).toBeDisabled()
    expect(screen.getByRole("status")).toHaveTextContent("0 matches")
  })

  it("replaces one selected match, advances to the next, and restores text and selection with Undo", () => {
    const source = "**Alpha** and [ALPHA](https://example.com)"
    const { editor } = mountFind(source)
    const input = queryFor("alpha")
    fireEvent.keyDown(input, { key: "Enter" })
    flush()
    replacementFor("Beta")
    fireEvent.click(screen.getAllByRole("button", { name: "Replace" }).at(-1)!)
    flush()
    expect(editor.view.dom.querySelector("strong")?.textContent).toBe("Beta")
    expect(editor.view.dom.querySelector("a")?.textContent).toBe("ALPHA")
    expect(selectionText(editor)).toBe("ALPHA")
    expect(screen.getByRole("status")).toHaveTextContent("Replaced one match")
    expect(editor.commands.undo()).toBe(true)
    expect(documentEditorMarkdown(editor)).toBe(source)
    expect(selectionText(editor)).toBe("Alpha")
  })

  it("replaces all literal matches with one undo step and never expands replacement syntax", () => {
    const source = "<p><strong>[A+B].*</strong> then <em>[a+b].*</em></p>"
    const { editor } = mountFind(source)
    queryFor("[a+b].*")
    replacementFor("<$&>")
    fireEvent.click(screen.getByRole("button", { name: "Replace all" }))
    flush()
    expect(editor.state.doc.textContent).toBe("<$&> then <$&>")
    expect(editor.view.dom.querySelector("strong")?.textContent).toBe("<$&>")
    expect(editor.view.dom.querySelector("em")?.textContent).toBe("<$&>")
    expect(screen.getByRole("status")).toHaveTextContent("Replaced 2 matches")
    expect(editor.commands.undo()).toBe(true)
    expect(documentEditorMarkdown(editor)).toBe(source)
    expect(editor.can().undo()).toBe(false)
  })

  it("hides replacement controls immediately after permission loss while keeping Find available", () => {
    const { editor, makeReadOnly, onChange } = mountFind()
    queryFor("alpha")
    replacementFor("Beta")
    makeReadOnly()
    expect(
      screen.queryByRole("textbox", { name: "Replace with" })
    ).not.toBeInTheDocument()
    expect(
      screen.queryByRole("button", { name: "Replace all" })
    ).not.toBeInTheDocument()
    expect(
      screen.queryByRole("button", { name: "Replace" })
    ).not.toBeInTheDocument()
    fireEvent.click(screen.getByRole("button", { name: "Next match" }))
    flush()
    expect(selectionText(editor)).toBe("Alpha")
    expect(onChange).not.toHaveBeenCalled()
  })

  it("consumes Escape inside Find before the document's exit handler", () => {
    const { onClose } = mountFind()
    const exitDocument = vi.fn()
    window.addEventListener("keydown", exitDocument)
    listeners.push(() => window.removeEventListener("keydown", exitDocument))
    const input = queryFor("alpha")
    fireEvent.keyDown(input, { key: "Escape" })
    flush()
    expect(onClose).toHaveBeenCalledOnce()
    expect(exitDocument).not.toHaveBeenCalled()
    expect(screen.queryByRole("search")).not.toBeInTheDocument()
  })

  it("leaves IME confirmation and cancellation to the input instead of navigating or closing", () => {
    const { editor, onClose } = mountFind()
    const input = queryFor("alpha")
    const originalSelection = editor.state.selection
    expect(fireEvent.keyDown(input, { key: "Enter", isComposing: true })).toBe(
      true
    )
    expect(editor.state.selection.eq(originalSelection)).toBe(true)
    expect(fireEvent.keyDown(input, { key: "Escape", isComposing: true })).toBe(
      true
    )
    expect(onClose).not.toHaveBeenCalled()
    expect(input).toHaveFocus()
  })

  it("retains the editor node and selection when content echoes back and permissions change", async () => {
    let bridge: DocumentAssistantEditorBridge | undefined
    const [content, setContent] = createSignal("Editable document")
    const [canEdit, setCanEdit] = createSignal(true)
    render(() => (
      <DocumentEditor
        content={content()}
        setContent={setContent}
        onAssistantBridge={(value) => {
          bridge = value
        }}
        onSave={vi.fn()}
        restoreToken={0}
        imageHydrationToken={0}
        canEdit={canEdit()}
        showToolbar={false}
      />
    ))
    flush()
    const editor = screen.getByRole("textbox", { name: "Document content" })
    fireEvent.click(screen.getByRole("button", { name: "Find" }))
    flush()
    const input = queryFor("Editable")
    fireEvent.keyDown(input, { key: "Enter" })
    flush()
    expect(bridge?.getSnapshot().selection.text).toBe("Editable")
    setContent("Editable document")
    setCanEdit(false)
    flush()
    expect(screen.getByRole("textbox", { name: "Document content" })).toBe(
      editor
    )
    expect(editor).toHaveAttribute("contenteditable", "false")
    expect(bridge?.getSnapshot().selection.text).toBe("Editable")
    setCanEdit(true)
    flush()
    expect(editor).toHaveAttribute("contenteditable", "true")
    expect(bridge?.getSnapshot().selection.text).toBe("Editable")
  })

  it("returns focus to a document control after closing Find in read mode", async () => {
    const onChange = vi.fn()
    render(() => (
      <DocumentEditor
        content="Read-only document"
        setContent={onChange}
        onSave={vi.fn()}
        restoreToken={0}
        imageHydrationToken={0}
        canEdit={false}
        showToolbar={false}
      />
    ))
    flush()
    const trigger = screen.getByRole("button", { name: "Find" })
    const document = screen.getByRole("textbox", { name: "Document content" })
    fireEvent.click(trigger)
    flush()
    const input = await screen.findByRole("textbox", {
      name: "Find in document",
    })
    fireEvent.keyDown(input, { key: "Escape" })
    flush()
    await waitFor(() =>
      expect([trigger, document]).toContain(window.document.activeElement)
    )
    expect(screen.queryByRole("search")).not.toBeInTheDocument()
    expect(onChange).not.toHaveBeenCalled()
  })

  it("focuses the existing Find field when the document search shortcut is repeated", async () => {
    const onChange = vi.fn()
    render(() => (
      <DocumentEditor
        content="Editable document"
        setContent={onChange}
        onSave={vi.fn()}
        restoreToken={0}
        imageHydrationToken={0}
        canEdit
        showToolbar
      />
    ))
    flush()
    const content = screen.getByRole("textbox", { name: "Document content" })
    content.focus()
    fireEvent.keyDown(content, { key: "f", ctrlKey: true })
    flush()
    const input = await screen.findByRole("textbox", {
      name: "Find in document",
    })
    expect(input).toHaveFocus()
    content.focus()
    fireEvent.keyDown(content, { key: "f", ctrlKey: true })
    flush()
    await waitFor(() => expect(input).toHaveFocus())
    expect(onChange).not.toHaveBeenCalled()
  })
})

it.each([false, true])(
  "handles middle-click source links only in read mode (editable=%s)",
  (canEdit) => {
    const openExternal = vi.fn().mockResolvedValue({ ok: true })
    vi.stubGlobal("dittoDesktop", { platform: "electron", openExternal })
    const url = "https://github.com/ditto-assistant/ditto-app?tab=readme#guide"
    const setContent = vi.fn()
    try {
      render(() => (
        <DocumentEditor
          content={`[Repository](${url})`}
          setContent={setContent}
          onSave={vi.fn()}
          restoreToken={0}
          imageHydrationToken={0}
          canEdit={canEdit}
          showToolbar={false}
        />
      ))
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
      expect(setContent).not.toHaveBeenCalled()
    } finally {
      vi.unstubAllGlobals()
    }
  }
)
