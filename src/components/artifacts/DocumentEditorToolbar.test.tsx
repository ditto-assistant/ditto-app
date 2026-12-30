import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@solidjs/testing-library"
import type { Editor } from "@tiptap/core"
import { createSignal, flush } from "solid-js"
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
        if (element.matches(".doc-toolbar"))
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
      viewSlot={<button type="button">Page appearance</button>}
    />
  ))
  flush()
  return {
    editor,
    setCanEdit,
    zoom,
    onFind,
    resize: (next: number) => {
      width = next
      notifyResize()
      flush()
    },
  }
}
const press = (element: HTMLElement) => {
  fireEvent.pointerDown(element, { button: 0, pointerType: "mouse" })
  flush()
  fireEvent.pointerUp(element, { button: 0, pointerType: "mouse" })
  flush()
  fireEvent.click(element)
  flush()
}
const select = (editor: Editor, text: string) => {
  let from = -1
  editor.state.doc.descendants((node, pos) => {
    if (from < 0 && node.isText && node.text?.includes(text))
      from = pos + node.text.indexOf(text)
  })
  editor.commands.setTextSelection({ from, to: from + text.length })
  flush()
}
afterEach(() => {
  cleanup()
  for (const editor of editors.splice(0)) editor.destroy()
  document.body.replaceChildren()
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})

describe("document formatting toolbar", () => {
  it("keeps a mounted zero-width toolbar in its narrow layout", () => {
    mount("A document", 0)
    expect(screen.getByRole("toolbar")).toHaveAttribute("data-narrow", "true")
  })

  it("gives every table action its own icon and sets the deletes apart", () => {
    mount("A document")
    press(screen.getByRole("button", { name: "Insert table" }))
    const icon = (name: string) =>
      screen.getByRole("button", { name }).querySelector("svg")!.innerHTML
    const inserts = [
      "Insert table",
      "Divider",
      "Insert row below",
      "Insert column right",
    ]
    const deletes = ["Delete row", "Delete column", "Delete table"]
    expect(new Set([...inserts, ...deletes].map(icon)).size).toBe(7)
    for (const name of inserts)
      expect(screen.getByRole("button", { name })).not.toHaveClass(
        "is-destructive"
      )
    for (const name of deletes)
      expect(screen.getByRole("button", { name })).toHaveClass("is-destructive")
  })

  it("shows the document's supported keyboard shortcuts", async () => {
    const { editor } = mount("A document")
    select(editor, "document")

    fireEvent.keyDown(editor.view.dom, { key: "b", ctrlKey: true })
    flush()
    expect(editor.isActive("bold")).toBe(true)
    fireEvent.keyDown(editor.view.dom, { key: "u", ctrlKey: true })
    flush()
    expect(editor.isActive("underline")).toBe(true)

    press(screen.getByRole("button", { name: "Keyboard shortcuts" }))
    const help = await screen.findByRole("dialog", {
      name: "Keyboard shortcuts",
    })
    for (const shortcut of [
      "Save document",
      "Find in document",
      "Insert or edit link",
      "Bold",
      "Italic",
      "Underline",
      "Undo",
      "Redo",
      "Heading 1–6",
      "Numbered list",
      "Bulleted list",
    ])
      expect(within(help).getByText(shortcut)).toBeInTheDocument()
  })

  it("hides the keyboard shortcuts control from the compact phone toolbar", async () => {
    mount("A document", true)
    await waitFor(() =>
      expect(screen.getByRole("toolbar")).toHaveAttribute("data-narrow", "true")
    )
    expect(
      screen.queryByRole("button", { name: "Keyboard shortcuts" })
    ).not.toBeInTheDocument()
  })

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
    flush()
    expect(editor.getAttributes("heading").level).toBe(6)
  })
  it("shows mixed state rather than a guessed font or size", () => {
    const { editor } = mount(
      '<p><span style="font-family:Arial;font-size:16px">First</span> <strong><span style="font-family:Georgia;font-size:24px">Second</span></strong></p>'
    )
    editor.commands.selectAll()
    flush()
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
  it("keeps all formatting tools in one phone toolbar that scrolls sideways", async () => {
    const { editor } = mount("A document", true)
    select(editor, "document")
    const toolbar = screen.getByRole("toolbar")
    expect(toolbar).toHaveAttribute("data-narrow", "true")
    for (const name of [
      "Undo",
      "Redo",
      "Paragraph style",
      "Font family",
      "Bold",
      "Italic",
      "Underline",
      "Insert or edit link",
      "Text alignment",
      "Bulleted list",
      "Numbered list",
      "Line spacing",
      "Strikethrough",
      "Clear formatting",
      "Insert table",
      "Quote",
      "Divider",
      "Find in document",
      "Page appearance",
    ])
      expect(within(toolbar).getByRole("button", { name })).toBeInTheDocument()
    expect(
      within(toolbar).queryByRole("button", { name: "More formatting" })
    ).not.toBeInTheDocument()
    expect(
      screen.queryByRole("button", { name: "Format document" })
    ).not.toBeInTheDocument()
    press(within(toolbar).getByRole("button", { name: "Paragraph style" }))
    fireEvent.keyDown(
      await screen.findByRole("menuitemradio", { name: "Heading 2" }),
      { key: "Enter" }
    )
    flush()
    expect(editor.isActive("heading", { level: 2 })).toBe(true)
    press(within(toolbar).getByRole("button", { name: "Bulleted list" }))
    expect(editor.isActive("bulletList")).toBe(true)
    press(screen.getByRole("button", { name: "Underline" }))
    expect(editor.isActive("underline")).toBe(true)
    expect(
      editor.state.doc.textBetween(
        editor.state.selection.from,
        editor.state.selection.to
      )
    ).toBe("document")
  })
  it("opens Find from the phone toolbar without mutating the document", async () => {
    const { editor, onFind } = mount("A document", true)
    const source = editor.getJSON()
    const findInput = document.createElement("input")
    document.body.append(findInput)
    onFind.mockImplementation(() => findInput.focus())
    fireEvent.click(
      await screen.findByRole("button", { name: "Find in document" })
    )
    flush()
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
    flush()
    expect(editor.getAttributes("textStyle").fontFamily).toBe("Georgia")
    press(screen.getByRole("button", { name: "Line spacing" }))
    fireEvent.keyDown(await screen.findByRole("menuitemradio", { name: "2" }), {
      key: "Enter",
    })
    flush()
    expect(editor.getAttributes("paragraph").lineHeight).toBe("2")
  })
  it("keeps view controls available when editing is disabled", async () => {
    const { editor, setCanEdit, zoom } = mount()
    editor.setEditable(false)
    setCanEdit(false)
    flush()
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
    flush()
    expect(zoom()).toBe(125)
  })
  it("opens the phone link shortcut from the toolbar and applies to the retained selection", async () => {
    const { editor } = mount("A document", true)
    select(editor, "document")
    fireEvent.keyDown(editor.view.dom, { key: "k", ctrlKey: true })
    flush()
    const link = await screen.findByRole("dialog", {
      name: "Insert or edit link",
    })
    const url = within(link).getByRole("textbox", { name: "Link" })
    fireEvent.input(url, { target: { value: "javascript:alert(1)" } })
    flush()
    fireEvent.submit(link.querySelector("form")!)
    flush()
    expect(await within(link).findByRole("alert")).toHaveTextContent(
      "Enter a valid link"
    )
    fireEvent.input(url, { target: { value: "https://example.com/notes" } })
    flush()
    fireEvent.submit(link.querySelector("form")!)
    flush()
    expect(editor.getAttributes("link").href).toBe("https://example.com/notes")
    expect(editor.state.doc.textContent).toBe("A document")
    await waitFor(() =>
      expect(
        screen.queryByRole("dialog", { name: "Document formatting" })
      ).not.toBeInTheDocument()
    )
  })

  const openLinkBox = async () => {
    flush()
    const box = await screen.findByRole("dialog", {
      name: "Insert or edit link",
    })
    const url = within(box).getByRole("textbox", { name: "Link" })
    await waitFor(() => expect(url).toHaveFocus())
    return { box, url }
  }

  it("puts the cursor in the Link field when the toolbar button opens the box", async () => {
    const { editor } = mount()
    select(editor, "document")
    editor.view.focus()
    fireEvent.click(screen.getByRole("button", { name: "Insert or edit link" }))
    const { box } = await openLinkBox()
    fireEvent.click(within(box).getByRole("button", { name: "Cancel" }))
    flush()
    expect(editor.view.dom).toHaveFocus()
    expect(editor.state.doc.textContent).toBe("A document")
  })

  it("keeps the link shortcut from the app's Search, and leaves other chords alone", async () => {
    const { editor } = mount()
    select(editor, "document")
    editor.view.focus()
    const search = vi.fn()
    document.addEventListener("keydown", search)
    try {
      fireEvent.keyDown(editor.view.dom, {
        key: "K",
        ctrlKey: true,
        shiftKey: true,
      })
      flush()
      expect(search).toHaveBeenCalledTimes(1)
      expect(screen.queryByRole("dialog")).not.toBeInTheDocument()

      fireEvent.keyDown(document.body, { key: "k", ctrlKey: true })
      expect(search).toHaveBeenCalledTimes(2)

      fireEvent.keyDown(editor.view.dom, { key: "k", ctrlKey: true })
      expect(search).toHaveBeenCalledTimes(2)
      await openLinkBox()
    } finally {
      document.removeEventListener("keydown", search)
    }
  })

  it("saves an address typed without https:// as a web link", async () => {
    const { editor } = mount()
    select(editor, "document")
    fireEvent.keyDown(editor.view.dom, { key: "k", ctrlKey: true })
    const { box, url } = await openLinkBox()
    fireEvent.input(url, { target: { value: "example.com/page" } })
    flush()
    fireEvent.submit(box.querySelector("form")!)
    flush()
    expect(editor.getAttributes("link").href).toBe("https://example.com/page")
    expect(editor.state.doc.textContent).toBe("A document")
  })

  it("keeps a link's own address when only its text changes", async () => {
    const { editor } = mount("A [document](guides/start.html)")
    select(editor, "document")
    fireEvent.keyDown(editor.view.dom, { key: "k", ctrlKey: true })
    const { box } = await openLinkBox()
    fireEvent.input(within(box).getByRole("textbox", { name: "Text" }), {
      target: { value: "guide" },
    })
    flush()
    fireEvent.submit(box.querySelector("form")!)
    flush()
    expect(editor.getHTML()).toContain('href="guides/start.html"')
    expect(editor.state.doc.textContent).toBe("A guide")
  })

  it("preserves keyboard navigation and scrolls the phone toolbar to focused tools", () => {
    mount("A document", true)
    const toolbar = screen.getByRole("toolbar")
    for (const button of screen.getAllByRole("button"))
      vi.spyOn(button, "getClientRects").mockReturnValue([
        { width: 44, height: 44 },
      ] as unknown as DOMRectList)
    vi.spyOn(toolbar, "getBoundingClientRect").mockReturnValue({
      left: 0,
      right: 200,
    } as DOMRect)
    expect(
      screen.queryByRole("button", { name: "Keyboard shortcuts" })
    ).not.toBeInTheDocument()
    const lastTool = screen.getByRole("button", { name: "Page appearance" })
    vi.spyOn(lastTool, "getBoundingClientRect").mockReturnValue({
      left: 550,
      right: 600,
    } as DOMRect)
    const bold = screen.getByRole("button", { name: "Bold" })
    bold.focus()
    fireEvent.keyDown(bold, { key: "ArrowRight" })
    flush()
    expect(screen.getByRole("button", { name: "Italic" })).toHaveFocus()
    fireEvent.keyDown(document.activeElement!, { key: "End" })
    flush()
    expect(lastTool).toHaveFocus()
    expect(toolbar.scrollLeft).toBe(400)
  })
  it("keeps the scrollable toolbar as a pane resizes around tablet width", async () => {
    const { editor, resize } = mount("A document", 768)
    select(editor, "document")
    expect(window.innerWidth).toBeGreaterThan(767)
    expect(screen.getByRole("toolbar")).toHaveAttribute("data-narrow", "true")
    expect(screen.getByRole("button", { name: "Font family" })).toBeVisible()
    resize(1100)
    await waitFor(() =>
      expect(
        screen.queryByRole("dialog", { name: "Document formatting" })
      ).not.toBeInTheDocument()
    )
    expect(
      screen.queryByRole("button", { name: "Format document" })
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
    expect(screen.getByRole("button", { name: "Font family" })).toBeVisible()
  })

  it("keeps the desktop scrollbar mounted in narrow desktop panes when not on coarse touch mobile", () => {
    vi.spyOn(HTMLElement.prototype, "scrollWidth", "get").mockReturnValue(1200)
    mount("A document", 600)
    expect(screen.getByRole("toolbar")).toHaveAttribute("data-narrow", "true")
    expect(
      screen.getByRole("scrollbar", { name: "Scroll formatting tools" })
    ).toBeInTheDocument()
  })
})
