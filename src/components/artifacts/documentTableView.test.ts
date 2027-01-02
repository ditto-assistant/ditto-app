import { readFileSync } from "node:fs"
import type { Editor } from "@tiptap/core"
import { afterEach, describe, expect, it, vi } from "vitest"
import {
  createDocumentEditor,
  documentEditorMarkdown,
  selectDocumentEditorMatch,
} from "./documentEditorEngine"

const markdown =
  "| Project | Budget |\n| --- | --- |\n| Newsletter | $800 |\n| Booth | $4,250 |"
let editor: Editor | undefined

/** The editor in its scrolling canvas; the table shows 100 to 400 of 600 px. */
const mount = () => {
  const canvas = document.createElement("div")
  canvas.className = "document-content-scroll file-preview"
  Object.defineProperty(canvas, "clientHeight", { value: 400 })
  document.body.append(canvas)
  editor = createDocumentEditor({
    element: canvas,
    markdown,
    editable: true,
    onUpdate: vi.fn(),
    onSelectionUpdate: vi.fn(),
    onSave: vi.fn(),
  })
  const scroller = canvas.querySelector<HTMLElement>(".tableWrapper")!
  Object.defineProperties(scroller, {
    clientWidth: { value: 300 },
    offsetWidth: { value: 300 },
    scrollWidth: { value: 600 },
  })
  return { editor, scroller }
}

afterEach(() => {
  editor?.destroy()
  editor = undefined
  document.body.innerHTML = ""
  document.head.innerHTML = ""
})

describe("document tables", () => {
  it("fits columns to their content and keeps words whole", () => {
    const style = document.createElement("style")
    style.textContent = readFileSync(
      "src/components/artifacts/DocumentEditor.css",
      "utf8"
    )
    document.head.append(style)
    const { scroller } = mount()
    const table = getComputedStyle(scroller.querySelector("table")!)
    expect(table.tableLayout).toBe("auto")
    for (const cell of scroller.querySelectorAll("th, td"))
      expect(getComputedStyle(cell).overflowWrap).toBe("break-word")
    expect(getComputedStyle(scroller).overflowX).toBe("auto")
  })

  it("marks the edges that hide columns, without changing the document", () => {
    const { editor, scroller } = mount()
    scroller.dispatchEvent(new Event("scroll"))
    expect(scroller).toHaveAttribute("data-scroll-end")
    expect(scroller).not.toHaveAttribute("data-scroll-start")
    scroller.scrollLeft = 300
    scroller.dispatchEvent(new Event("scroll"))
    expect(scroller).not.toHaveAttribute("data-scroll-end")
    expect(scroller).toHaveAttribute("data-scroll-start")
    expect(documentEditorMarkdown(editor)).toBe(markdown)
    expect(editor.getHTML()).not.toContain("tableWrapper")
  })

  it("stops watching a table that goes away", () => {
    const { editor, scroller } = mount()
    editor.commands.clearContent()
    scroller.dispatchEvent(new Event("scroll"))
    expect(scroller).not.toHaveAttribute("data-scroll-end")
  })

  it("measures page breaks from the first column of a scrolled table", async () => {
    const { editor, scroller } = mount()
    scroller.scrollLeft = 120
    vi.spyOn(editor.view.dom, "getBoundingClientRect").mockReturnValue({
      top: 0,
      width: 800,
    } as DOMRect)
    vi.spyOn(scroller, "getBoundingClientRect").mockReturnValue({
      top: 0,
      height: 5000,
    } as DOMRect)
    const line = { top: 2000, left: 100, width: 40, height: 20 }
    Range.prototype.getClientRects = () => [line] as unknown as DOMRectList
    const measured = Promise.withResolvers<number>()
    vi.spyOn(editor.view, "posAtCoords").mockImplementation(() => {
      measured.resolve(scroller.scrollLeft)
      return null
    })
    window.dispatchEvent(new Event("resize"))
    expect(await measured.promise).toBe(0)
    expect(scroller.scrollLeft).toBe(120)
  })

  it.each([
    { name: "past the right edge", left: 550, right: 570, scrolled: 310 },
    { name: "cut at its end", left: 300, right: 500, scrolled: 150 },
    { name: "wider than the table", left: 300, right: 700, scrolled: 152 },
    { name: "that wraps", left: 550, right: 120, scrolled: 300 },
    { name: "while zoomed", left: 550, right: 670, zoom: 2, scrolled: 105 },
    { name: "already in view", left: 200, right: 220, scrolled: 0 },
  ])("Find shows a match $name", ({ left, right, zoom = 1, scrolled }) => {
    const { editor, scroller } = mount()
    vi.spyOn(scroller, "getBoundingClientRect").mockReturnValue({
      left: 100,
      right: 100 + 300 * zoom,
      width: 300 * zoom,
    } as DOMRect)
    vi.spyOn(editor.view, "coordsAtPos").mockReturnValue({
      top: 10,
      bottom: 28,
      left,
      right,
    })
    expect(selectDocumentEditorMatch(editor, "$4,250")).toBe(0)
    expect(scroller.scrollLeft).toBe(scrolled)
  })
})
