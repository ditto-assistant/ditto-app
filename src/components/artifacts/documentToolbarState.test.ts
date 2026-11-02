import { afterEach, describe, expect, it, vi } from "vitest"
import { Editor } from "@tiptap/core"
import StarterKit from "@tiptap/starter-kit"
import { TextStyleKit } from "@tiptap/extension-text-style"
import TextAlign from "@tiptap/extension-text-align"
import { documentToolbarState } from "./documentToolbarState"
const editors: Editor[] = []
const mount = (content: string) => {
  const element = document.createElement("div")
  document.body.append(element)
  const editor = new Editor({
    element,
    extensions: [
      StarterKit,
      TextStyleKit,
      TextAlign.configure({ types: ["paragraph", "heading"] }),
    ],
    content,
  })
  editors.push(editor)
  return editor
}
afterEach(() => {
  for (const editor of editors.splice(0)) editor.destroy()
  document.body.replaceChildren()
  vi.restoreAllMocks()
})

describe("document toolbar selected formatting", () => {
  it.each([4, 5, 6])("reports heading %i instead of normal text", (level) => {
    const editor = mount(`<h${level}>Heading</h${level}>`)
    editor.commands.setTextSelection(2)
    expect(documentToolbarState(editor).paragraph).toBe(level)
  })
  it("represents mixed marks, font, size, paragraph and alignment without inventing a uniform value", () => {
    const editor = mount(
      '<h2 style="text-align:center"><strong><span style="font-family:Georgia;font-size:24px">Heading</span></strong></h2><p style="text-align:right"><span style="font-family:Arial;font-size:16px">Text</span></p>'
    )
    editor.commands.selectAll()
    expect(documentToolbarState(editor)).toMatchObject({
      paragraph: "mixed",
      font: "mixed",
      size: "mixed",
      alignment: "mixed",
      bold: "mixed",
      italic: false,
    })
  })
  it("uses resolved CSS lengths for em/rem rather than treating them as pixels", () => {
    const editor = mount('<p><span style="font-size:1.5em">Relative</span></p>')
    editor.commands.setTextSelection({ from: 1, to: 9 })
    const original = window.getComputedStyle.bind(window)
    vi.spyOn(window, "getComputedStyle").mockImplementation((element) => {
      const computed = original(element)
      return new Proxy(computed, {
        get(target, key) {
          return key === "fontSize" ? "24px" : Reflect.get(target, key)
        },
      })
    })
    expect(documentToolbarState(editor).size).toBe(18)
  })
  it("ignores a preceding heading boundary when only the following paragraph text is selected", () => {
    const editor = mount(
      '<h1>Heading</h1><p><span style="font-size:16px">Body</span></p>'
    )
    editor.commands.setTextSelection({ from: 8, to: 14 })
    expect(documentToolbarState(editor)).toMatchObject({
      paragraph: 0,
      size: 12,
    })
  })
  it("shows stored marks at an empty caret and mixed list state across blocks", () => {
    const editor = mount("<p>Intro</p><ul><li><p>Item</p></li></ul>")
    editor.commands.setTextSelection(2)
    editor.commands.toggleBold()
    expect(documentToolbarState(editor).bold).toBe(true)
    editor.commands.selectAll()
    expect(documentToolbarState(editor).bulletList).toBe("mixed")
  })
})
