import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@solidjs/testing-library"
import type { Editor } from "@tiptap/core"
import { createSignal } from "solid-js"
import { afterEach, describe, expect, it, vi } from "vitest"
import DocumentEditorToolbar from "./DocumentEditorToolbar"
import { createDocumentEditor } from "./documentEditorEngine"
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
const mount = (markdown = "A document", pane: number | boolean = 1100) => {
  let width = typeof pane === "boolean" ? (pane ? 390 : 1100) : pane
  let notifyResize = () => {}
  vi.spyOn(HTMLElement.prototype, "clientWidth", "get").mockImplementation(
    () => width
  )
  vi.stubGlobal(
    "ResizeObserver",
    class {
      constructor(private callback: ResizeObserverCallback) {}
      observe(element: Element) {
        if (element.matches(".v2-doc-toolbar"))
          notifyResize = () =>
            this.callback([], this as unknown as ResizeObserver)
      }
      unobserve() {}
      disconnect() {}
    }
  )
  const [revision, setRevision] = createSignal(0)
  const [canEdit, setCanEdit] = createSignal(true)
  const [zoom, setZoom] = createSignal(100)
  const element = document.createElement("div")
  document.body.append(element)
  const editor = createDocumentEditor({
    element,
    markdown,
    editable: true,
    onUpdate: () => setRevision((value) => value + 1),
    onSelectionUpdate: () => setRevision((value) => value + 1),
    onSave: vi.fn(),
  })
  editors.push(editor)
  const onFind = vi.fn()
  render(() => (
    <DocumentEditorToolbar
      editor={() => editor}
      revision={revision}
      canEdit={canEdit()}
      zoom={zoom}
      onZoom={setZoom}
      onFind={onFind}
      viewSlot={
        <button type="button" aria-label="Page appearance">
          Page appearance
        </button>
      }
    />
  ))
  return {
    editor,
    setCanEdit,
    zoom,
    onFind,
    resize: (next: number) => {
      width = next
      notifyResize()
    },
  }
}
const press = (element: HTMLElement) => {
  fireEvent.pointerDown(element, { button: 0, pointerType: "mouse" })
  fireEvent.pointerUp(element, { button: 0, pointerType: "mouse" })
  fireEvent.click(element)
}
const select = (editor: Editor, text: string) => {
  let from = -1
  editor.state.doc.descendants((node, pos) => {
    if (from < 0 && node.isText && node.text?.includes(text))
      from = pos + node.text.indexOf(text)
  })
  editor.commands.setTextSelection({ from, to: from + text.length })
}
afterEach(() => {
  cleanup()
  for (const editor of editors.splice(0)) editor.destroy()
  document.body.replaceChildren()
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})

describe("document formatting toolbar", () => {
  it("labels H4–H6 accurately and exposes the selected menu style to assistive technology", async () => {
    const { editor } = mount("##### Fifth heading")
    select(editor, "Fifth")
    const trigger = screen.getByRole("button", { name: "Paragraph style" })
    expect(trigger).toHaveTextContent("Heading 5")
    press(trigger)
    expect(
      await screen.findByRole("menuitemradio", { name: "Heading 5" })
    ).toHaveAttribute("aria-checked", "true")
    const sixth = screen.getByRole("menuitemradio", { name: "Heading 6" })
    fireEvent.keyDown(sixth, { key: "Enter" })
    expect(editor.getAttributes("heading").level).toBe(6)
  })
  it("shows mixed state rather than a guessed font or size", () => {
    const { editor } = mount(
      '<p><span style="font-family:Arial;font-size:16px">First</span> <strong><span style="font-family:Georgia;font-size:24px">Second</span></strong></p>'
    )
    editor.commands.selectAll()
    expect(
      screen.getByRole("button", { name: "Font family" })
    ).toHaveTextContent("Mixed")
    expect(
      screen.getByRole("textbox", { name: "Font size in points" })
    ).toHaveAttribute("placeholder", "Mixed")
    expect(screen.getByRole("button", { name: "Bold" })).toHaveAttribute(
      "aria-pressed",
      "mixed"
    )
  })
  it("keeps the Format and view controls visible on phones and expands the toolbar for advanced tools", async () => {
    const { editor } = mount("A document", true)
    select(editor, "document")
    const toolbar = screen.getByRole("toolbar")
    expect(
      within(toolbar)
        .getAllByRole("button")
        .map((button) => button.getAttribute("aria-label"))
    ).toEqual([
      "Undo",
      "Redo",
      "Paragraph style",
      "Bold",
      "Italic",
      "Bulleted list",
      "Numbered list",
      "Document zoom",
      "Find in document",
      "Page appearance",
      "More tools",
    ])
    press(within(toolbar).getByRole("button", { name: "Paragraph style" }))
    fireEvent.keyDown(
      await screen.findByRole("menuitemradio", { name: "Heading 2" }),
      { key: "Enter" }
    )
    expect(editor.isActive("heading", { level: 2 })).toBe(true)
    press(within(toolbar).getByRole("button", { name: "Bulleted list" }))
    expect(editor.isActive("bulletList")).toBe(true)
    press(screen.getByRole("button", { name: "More tools" }))
    const drawer = await screen.findByRole("group", {
      name: "Additional formatting tools",
    })
    expect(
      within(drawer).getByRole("button", { name: "Font family" })
    ).toBeInTheDocument()
    expect(
      within(toolbar).getByRole("button", { name: "Find in document" })
    ).toBeInTheDocument()
    expect(
      within(drawer).queryByRole("button", { name: "Find in document" })
    ).not.toBeInTheDocument()
    for (const name of [
      "Strikethrough",
      "Clear formatting",
      "Insert table",
      "Quote",
      "Divider",
    ]) {
      expect(within(drawer).getByRole("button", { name })).toBeInTheDocument()
    }
    expect(
      within(drawer).queryByRole("button", { name: "More formatting" })
    ).not.toBeInTheDocument()
    expect(
      within(toolbar).getByRole("button", { name: "Page appearance" })
    ).toBeInTheDocument()
    expect(
      within(drawer).queryByRole("button", { name: "Page appearance" })
    ).not.toBeInTheDocument()
    expect(
      within(drawer).queryByRole("button", { name: "Bold" })
    ).not.toBeInTheDocument()
    expect(
      within(drawer).queryByRole("button", { name: "Bulleted list" })
    ).not.toBeInTheDocument()
    press(within(drawer).getByRole("button", { name: "Underline" }))
    expect(editor.isActive("underline")).toBe(true)
    expect(
      editor.state.doc.textBetween(
        editor.state.selection.from,
        editor.state.selection.to
      )
    ).toBe("document")
    press(within(drawer).getByRole("button", { name: "Strikethrough" }))
    expect(editor.isActive("strike")).toBe(true)
    expect(drawer).toBeInTheDocument()
  })
  it("returns focus on Escape and opens Find without mutating the document", async () => {
    const { editor, onFind } = mount("A document", true)
    const trigger = screen.getByRole("button", { name: "More tools" })
    trigger.focus()
    press(trigger)
    const drawer = await screen.findByRole("group", {
      name: "Additional formatting tools",
    })
    fireEvent.keyDown(drawer, { key: "Escape" })
    await waitFor(() => expect(trigger).toHaveFocus())
    press(trigger)
    const source = editor.getJSON()
    const findInput = document.createElement("input")
    document.body.append(findInput)
    onFind.mockImplementation(() => findInput.focus())
    fireEvent.click(
      await screen.findByRole("button", { name: "Find in document" })
    )
    expect(onFind).toHaveBeenCalledOnce()
    await waitFor(() => expect(findInput).toHaveFocus())
    expect(editor.getJSON()).toEqual(source)
  })
  it("retains selection across font menus and applies real paragraph spacing", async () => {
    const { editor } = mount()
    select(editor, "document")
    press(screen.getByRole("button", { name: "Font family" }))
    fireEvent.keyDown(
      await screen.findByRole("menuitemradio", { name: "Georgia" }),
      { key: "Enter" }
    )
    expect(editor.getAttributes("textStyle").fontFamily).toBe("Georgia")
    press(screen.getByRole("button", { name: "Line spacing" }))
    fireEvent.keyDown(await screen.findByRole("menuitemradio", { name: "2" }), {
      key: "Enter",
    })
    expect(editor.getAttributes("paragraph").lineHeight).toBe("2")
  })
  it("keeps view controls available when editing is disabled", async () => {
    const { editor, setCanEdit, zoom } = mount()
    editor.setEditable(false)
    setCanEdit(false)
    expect(screen.getByRole("button", { name: "Bold" })).toBeDisabled()
    expect(
      screen.getByRole("button", { name: "Find in document" })
    ).toBeEnabled()
    const zoomButton = screen.getByRole("button", { name: "Document zoom" })
    expect(zoomButton).toBeEnabled()
    press(zoomButton)
    fireEvent.keyDown(
      await screen.findByRole("menuitemradio", { name: "125%" }),
      { key: "Enter" }
    )
    expect(zoom()).toBe(125)
  })
  it("opens the phone link shortcut from a closed panel and applies to the retained selection", async () => {
    const { editor } = mount("A document", true)
    select(editor, "document")
    fireEvent.keyDown(editor.view.dom, { key: "k", ctrlKey: true })
    const link = await screen.findByRole("dialog", {
      name: "Insert or edit link",
    })
    const url = within(link).getByRole("textbox", { name: "Link" })
    fireEvent.input(url, { target: { value: "javascript:alert(1)" } })
    fireEvent.submit(link.querySelector("form")!)
    expect(await within(link).findByRole("alert")).toHaveTextContent(
      "Enter a valid link"
    )
    fireEvent.input(url, { target: { value: "https://example.com/notes" } })
    fireEvent.submit(link.querySelector("form")!)
    expect(editor.getAttributes("link").href).toBe("https://example.com/notes")
    expect(editor.state.doc.textContent).toBe("A document")
    expect(
      screen.queryByRole("group", { name: "Additional formatting tools" })
    ).not.toBeInTheDocument()
  })

  it("keeps an open phone drawer open after line spacing or a link", async () => {
    const { editor } = mount("A document", true)
    select(editor, "document")
    press(screen.getByRole("button", { name: "More tools" }))
    const drawerName = { name: "Additional formatting tools" }
    const drawer = await screen.findByRole("group", drawerName)
    press(within(drawer).getByRole("button", { name: "Line spacing" }))
    fireEvent.keyDown(await screen.findByRole("menuitemradio", { name: "2" }), {
      key: "Enter",
    })
    expect(editor.getAttributes("paragraph").lineHeight).toBe("2")
    expect(screen.getByRole("group", drawerName)).toBeInTheDocument()

    select(editor, "document")
    fireEvent.keyDown(editor.view.dom, { key: "k", ctrlKey: true })
    const link = await screen.findByRole("dialog", {
      name: "Insert or edit link",
    })
    fireEvent.input(within(link).getByRole("textbox", { name: "Link" }), {
      target: { value: "https://example.com" },
    })
    fireEvent.submit(link.querySelector("form")!)
    expect(editor.getAttributes("link").href).toBe("https://example.com")
    expect(screen.getByRole("group", drawerName)).toBeInTheDocument()
  })

  it("closes a drawer the link shortcut opened when the link is cancelled", async () => {
    const { editor } = mount("A document", true)
    select(editor, "document")
    fireEvent.keyDown(editor.view.dom, { key: "k", ctrlKey: true })
    const link = await screen.findByRole("dialog", {
      name: "Insert or edit link",
    })
    const drawerName = { name: "Additional formatting tools" }
    expect(screen.getByRole("group", drawerName)).toBeInTheDocument()
    fireEvent.click(within(link).getByRole("button", { name: "Cancel" }))
    await waitFor(() =>
      expect(screen.queryByRole("group", drawerName)).not.toBeInTheDocument()
    )
  })

  it("preserves keyboard navigation between the visible phone controls", () => {
    mount("A document", true)
    for (const button of screen.getAllByRole("button"))
      vi.spyOn(button, "getClientRects").mockReturnValue([
        { width: 44, height: 44 },
      ] as unknown as DOMRectList)
    const bold = screen.getByRole("button", { name: "Bold" })
    bold.focus()
    fireEvent.keyDown(bold, { key: "ArrowRight" })
    expect(screen.getByRole("button", { name: "Italic" })).toHaveFocus()
    fireEvent.keyDown(document.activeElement!, { key: "End" })
    expect(screen.getByRole("button", { name: "More tools" })).toHaveFocus()
  })
  it("adapts to a tablet pane independently of viewport width and responds to pane resizing", async () => {
    const { editor, resize } = mount("A document", 768)
    select(editor, "document")
    expect(window.innerWidth).toBeGreaterThan(767)
    expect(screen.getByRole("toolbar")).toHaveAttribute("data-narrow", "true")
    const trigger = screen.getByRole("button", { name: "More tools" })
    press(trigger)
    expect(
      await screen.findByRole("group", { name: "Additional formatting tools" })
    ).toBeInTheDocument()
    resize(1100)
    await waitFor(() =>
      expect(
        screen.queryByRole("group", { name: "Additional formatting tools" })
      ).not.toBeInTheDocument()
    )
    expect(
      screen.queryByRole("button", { name: "More tools" })
    ).not.toBeInTheDocument()
    expect(
      screen.getByRole("button", { name: "Font family" })
    ).toBeInTheDocument()
    expect(
      editor.state.doc.textBetween(
        editor.state.selection.from,
        editor.state.selection.to
      )
    ).toBe("document")
    resize(899)
    expect(
      screen.getByRole("button", { name: "More tools" })
    ).toBeInTheDocument()
  })
})
