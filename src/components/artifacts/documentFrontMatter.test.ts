import { afterEach, describe, expect, it, vi } from "vitest"
import type { Editor } from "@tiptap/core"
import { AllSelection } from "@tiptap/pm/state"
import { createDocumentAssistantEditorBridge } from "./documentAssistantEditor"
import {
  createDocumentEditor,
  documentEditorMarkdown,
} from "./documentEditorEngine"
import {
  frontMatterMarkdown,
  startsWithFrontMatter,
} from "./documentFrontMatter"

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
const mount = (markdown: string): Editor => {
  const element = document.createElement("div")
  document.body.append(element)
  const editor = createDocumentEditor({
    element,
    markdown,
    editable: true,
    onUpdate: vi.fn(),
    onSelectionUpdate: vi.fn(),
    onSave: vi.fn(),
  })
  editors.push(editor)
  return editor
}
const types = (editor: Editor): string[] =>
  Array.from(
    { length: editor.state.doc.childCount },
    (_, index) => editor.state.doc.child(index).type.name
  )
/** Type `text` right after `after`. */
const type = (editor: Editor, after: string, text: string) => {
  let at = -1
  editor.state.doc.descendants((node, position) => {
    if (at < 0 && node.isText && node.text!.includes(after))
      at = position + node.text!.indexOf(after) + after.length
  })
  if (at < 0) throw new Error(`Text not found: ${after}`)
  editor.view.dispatch(editor.state.tr.insertText(text, at))
}
const paste = (editor: Editor, text: string) => {
  const event = new Event("paste", { bubbles: true, cancelable: true })
  Object.defineProperty(event, "clipboardData", {
    value: { getData: (kind: string) => (kind === "text/plain" ? text : "") },
  })
  editor.view.dom.dispatchEvent(event)
}

afterEach(() => {
  for (const editor of editors.splice(0)) editor.destroy()
  document.body.replaceChildren()
})

const head = "---\ntitle: QA front matter\ntags: [a, b]\n---"
const body = `# QA heading

A line with a footnote[^1] and ~~struck~~ text.

- [ ] open box
- [x] done box
  - nested item

| Name | Qty |
| --- | ---: |
| Pipe \\| here | 2 |

> Quote line

\`\`\`js
const a = 1 < 2
\`\`\`

[^1]: The note.
`

describe("front matter in documents", () => {
  it("opens as its own block with its lines", () => {
    const editor = mount(`${head}\n\n${body}`)
    expect(types(editor).slice(0, 2)).toEqual(["frontMatter", "heading"])
    expect(editor.state.doc.firstChild!.textContent).toBe(
      "title: QA front matter\ntags: [a, b]"
    )
  })

  it("keeps both marks and every line after an edit to it", () => {
    const editor = mount(`${head}\n\n${body}`)
    type(editor, "tags: [a, b]", " x")
    const saved = documentEditorMarkdown(editor)
    expect(saved).toBe(`${head.replace("b]", "b] x")}\n\n${body}`)
    expect(mount(saved).state.doc.toJSON()).toEqual(editor.state.doc.toJSON())
  })

  it.each([
    `${head}\n${body}`,
    `${head}\n\n${body}`,
    `${head}\n\n\n${body}`,
    `---  \ntitle: x\n---\t\n\n${body}`,
    `---\n# note\ntitle: x\n\nnested:\n  - 'a: b'\n  text: |\n    *one*\n\n    <two>\n---\n${body}`,
  ])("leaves it alone when another line is edited (%#)", (file) => {
    const editor = mount(file)
    expect(types(editor)[0]).toBe("frontMatter")
    type(editor, "Quote line", "!")
    expect(documentEditorMarkdown(editor)).toBe(
      file.replace("Quote line", "Quote line!")
    )
  })

  it("keeps the text right below it on its line", () => {
    const editor = mount(`${head}\nText\n`)
    type(editor, "title: ", "New ")
    expect(documentEditorMarkdown(editor)).toBe(
      `${head.replace("QA", "New QA")}\nText\n`
    )
  })

  it("opens and saves Windows line endings", () => {
    const editor = mount(`${head}\n\nText\n`.replace(/\n/g, "\r\n"))
    expect(types(editor)).toEqual(["frontMatter", "paragraph"])
    type(editor, "[a, b]", "!")
    expect(documentEditorMarkdown(editor)).toBe(
      `${head}!`.replace("---!", "---").replace("b]", "b]!") + "\n\nText\n"
    )
  })

  it("works in a file with nothing else, and can be left with the arrow key", () => {
    const editor = mount(`${head}\n`)
    expect(types(editor)).toEqual(["frontMatter"])
    vi.spyOn(editor.view, "endOfTextblock").mockReturnValue(true)
    editor.commands.setTextSelection(editor.state.doc.content.size - 1)
    editor.commands.keyboardShortcut("ArrowDown")
    expect(types(editor)).toEqual(["frontMatter", "paragraph"])
    type(editor, "[a, b]", "!")
    expect(documentEditorMarkdown(editor)).toBe(
      `${head.replace("b]", "b]!")}\n\n<p></p>\n`
    )
  })

  it("adds a line with Enter", () => {
    const editor = mount(`${head}\n\nText`)
    editor.commands.setTextSelection(1 + "title: QA front matter".length)
    editor.commands.keyboardShortcut("Enter")
    editor.commands.insertContent("draft: true")
    expect(documentEditorMarkdown(editor)).toBe(
      "---\ntitle: QA front matter\ndraft: true\ntags: [a, b]\n---\n\nText"
    )
  })

  it.each([
    "",
    "\n",
    "tit",
    "\ntitle: x",
    "a\n\ntitle: x",
    "a\n---\nb",
    "a: 1\n",
  ])("saves half-typed text so that it opens as front matter (%j)", (text) => {
    const saved = frontMatterMarkdown(text)
    if (!text.trim()) expect(saved).toBe("")
    else {
      expect(types(mount(`${saved}\n\nText`))).toEqual([
        "frontMatter",
        "paragraph",
      ])
    }
  })

  it("keeps empty lines when the first line is not a setting", () => {
    const saved = frontMatterMarkdown("a b\n\nx")
    expect(saved).toBe("---\na b\n \nx\n---")
    expect(mount(saved).state.doc.firstChild!.textContent).toBe("a b\n \nx")
  })

  it.each([
    "---\n\nIntro\n\n---\n\nMore",
    "---\n\nNote: this\n\n---\n",
    "---\nIntro\n\nNote: this\n\n---\n",
    "---\n---\n",
    "Text\n\n---\ntitle: x\n---\n",
    "\n---\ntitle: x\n---\n",
    "---\ntitle: x\n",
  ])("does not take dividing lines for it (%j)", (file) => {
    expect(startsWithFrontMatter(file)).toBe(false)
    expect(types(mount(file))).not.toContain("frontMatter")
  })

  it("does not appear when the text above a dividing line is deleted", () => {
    const editor = mount("Intro\n\n---\ntitle: x\n---\n\nEnd")
    const before = types(editor).slice(1)
    editor.view.dispatch(
      editor.state.tr.delete(0, editor.state.doc.firstChild!.nodeSize)
    )
    expect(types(mount(documentEditorMarkdown(editor)))).toEqual(before)
  })

  it("is replaced by a paragraph when everything is selected and typed over", () => {
    const editor = mount(`${head}\n\nText`)
    editor.view.dispatch(
      editor.state.tr.setSelection(new AllSelection(editor.state.doc))
    )
    editor.view.dispatch(editor.state.tr.insertText("New"))
    expect(types(editor)).toEqual(["paragraph"])
    expect(documentEditorMarkdown(editor)).toBe("New")
  })

  it("becomes a paragraph again when everything is deleted", () => {
    const editor = mount(`${head}\n\nText`)
    editor.commands.selectAll()
    editor.commands.deleteSelection()
    expect(types(editor)).toEqual(["paragraph"])
  })

  it("loses no text when a table or line is inserted from inside it", () => {
    for (const insert of [
      (editor: Editor) => editor.commands.insertTable({ rows: 1, cols: 1 }),
      (editor: Editor) => editor.commands.setHorizontalRule(),
      (editor: Editor) => editor.commands.toggleBulletList(),
      (editor: Editor) => editor.commands.toggleBlockquote(),
      (editor: Editor) => editor.commands.toggleBold(),
    ]) {
      const editor = mount(`${head}\n\nText`)
      editor.commands.setTextSelection(5)
      insert(editor)
      editor.state.doc.check()
      expect(editor.state.doc.textContent.replace(/\s/g, "")).toContain(
        "title:QAfrontmattertags:[a,b]"
      )
    }
  })

  it("is kept when a whole file is pasted into an empty document", () => {
    const editor = mount("")
    paste(editor, `${head}\n\n# Title\n\nText`)
    expect(documentEditorMarkdown(editor)).toBe(`${head}\n\n# Title\n\nText`)
  })

  it("is pasted as code into other text", () => {
    const editor = mount("Before")
    editor.commands.setTextSelection(7)
    paste(editor, `${head}\n\n# Title`)
    expect(types(editor)).toEqual(["paragraph", "codeBlock", "heading"])
    expect(editor.state.doc.child(1).textContent).toContain("\ntags: [a, b]")
  })

  it("can be edited by the assistant", () => {
    const editor = mount(`${head}\n\nText`)
    const bridge = createDocumentAssistantEditorBridge(editor)
    const snapshot = bridge.getSnapshot()
    const proposal = bridge.prepareProposal(snapshot, [
      {
        type: "replace_text",
        blockId: snapshot.blocks[0]!.id,
        before: "title: QA front matter",
        after: "title: New\ndraft: true",
      },
    ])
    expect(proposal.afterMarkdown).toBe(
      "---\ntitle: New\ndraft: true\ntags: [a, b]\n---\n\nText"
    )
  })
})
