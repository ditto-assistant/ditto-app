import { afterEach, describe, expect, it, vi } from "vitest"
import type { Editor } from "@tiptap/core"
import {
  createDocumentEditor,
  DocumentEditorCompatibilityError,
  documentEditorMarkdown,
} from "./documentEditorEngine"
import { inlineImageMarkdown, markInlineImages } from "./documentInlineImages"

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
const mount = (markdown: string) => {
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
const images = (editor: Editor) => {
  const found: string[] = []
  editor.state.doc.descendants((node) => {
    if (/image$/i.test(node.type.name)) found.push(node.attrs.src)
  })
  return found
}
/** Type `text` at the end of the block that holds the nth picture. */
const typeAfterImage = (editor: Editor, text: string, nth = 0) => {
  const ends: number[] = []
  editor.state.doc.descendants((node, position) => {
    if (node.type.name === "documentInlineImage")
      ends.push(editor.state.doc.resolve(position).end())
  })
  editor.view.dispatch(editor.state.tr.insertText(text, ends[nth]!))
  return documentEditorMarkdown(editor)
}
afterEach(() => {
  while (editors.length) editors.pop()!.destroy()
  document.body.replaceChildren()
})

const gear = "![gear icon](https://cdn.heyditto.ai/gear.png)"
const badge =
  "[![Build status](https://img.example/build_a_b.svg?x=1&y=(2))](https://example.com/build)"

describe("pictures within a text", () => {
  it.each([
    ["a sentence", `Press the ${gear} button`],
    ["the start of a sentence", `${gear} opens settings`],
    ["a badge", `${badge} now`],
    ["two badges", `${badge} [![License](/l.svg)](https://example.com/l) now`],
    ["pictures side by side", "![a](/a.png)![b](/b.png) now"],
    ["a list item", `- First\n- Press ${gear} now\n- Last`],
    ["a list item that is a picture", `- ${gear} now\n- Last`],
    ["a numbered list", `1. First\n2. Press ${gear}`],
    ["a checklist", `- [ ] Press ${gear}\n- [x] Done`],
    ["a nested list", `- First\n  - Press ${gear}`],
    ["a heading", `## The ${gear} button`],
    ["a quote", `> Press the ${gear} button`],
    ["bold text", `Press **the ${gear} button** now`],
    ["a title", 'Press ![gear](/gear.png "The \\"gear\\"") now'],
    ["brackets in the name", "Press ![a \\[b\\] c](/gear.png) now"],
    ["an address with spaces", "Press ![gear](</my gear (1.png>) now"],
    ["a link with text", `See [the ${gear} page](https://example.com) now`],
    ["an exclamation mark", `Look!${gear} now`],
    ["an entity", `Salt &amp; ${gear} now`],
    ["a Ditto picture", "See ![chart](ditto://artifact/main/image-1) now"],
  ])("keeps %s when the line is edited", (_case, markdown) => {
    const editor = mount(`# Title\n\n${markdown}\n\nLast line.`)
    const before = images(editor)
    expect(before.length).toBeGreaterThan(0)
    expect(editor.state.doc.textContent).not.toContain("![")
    expect(documentEditorMarkdown(editor)).toContain(markdown)

    const saved = typeAfterImage(editor, " soon")
    expect(saved).toContain(" soon")
    expect(saved).not.toMatch(/<\/?(?:p|img|a|ul|ol|h\d)\b/)
    // Nothing but the typed word changed, apart from equal ways to write it.
    if (!markdown.includes("&amp;"))
      expect(saved.replace(" soon", "")).toBe(
        `# Title\n\n${markdown}\n\nLast line.`
      )
    const reopened = mount(saved)
    expect(images(reopened)).toEqual(before)
    expect(reopened.getJSON()).toEqual(editor.getJSON())
  })

  it("keeps a picture in a table cell", () => {
    const editor = mount(
      `| Icon | Use |\n| --- | --- |\n| ${gear} now | Open |`
    )
    expect(typeAfterImage(editor, " soon")).toBe(
      `| Icon | Use |\n| --- | --- |\n| ${gear} now soon | Open |`
    )
  })

  it("keeps the picture when the line needs HTML", () => {
    const editor = mount(`Press the ${badge} button`)
    editor.commands.setTextSelection({ from: 1, to: 6 })
    editor.commands.setColor("#ff0000")
    const saved = documentEditorMarkdown(editor)
    expect(saved).toContain("<img")
    const reopened = mount(saved)
    expect(images(reopened)).toEqual(images(editor))
    expect(typeAfterImage(reopened, " soon")).toContain("build_a_b.svg")
  })

  it("keeps a picture that is left alone in its line", () => {
    const editor = mount(`Hi ${gear}`)
    editor.view.dispatch(editor.state.tr.delete(1, 4))
    expect(documentEditorMarkdown(editor)).toBe(gear)
  })

  it("still shows a picture on a line of its own as a block", () => {
    const editor = mount(`Before\n\n${gear}\n\nAfter`)
    expect(editor.state.doc.child(1).type.name).toBe("documentImage")
  })

  it.each([
    "Write `![alt](/a.png)` for a picture",
    "Write \\![alt](/a.png) for a picture",
    "```\na ![alt](/a.png)\n```",
    '[link](/x "a ![alt](/a.png)")',
  ])("leaves picture code as text: %s", (markdown) => {
    const editor = mount(markdown)
    expect(images(editor)).toEqual([])
    expect(editor.getHTML()).not.toMatch(/[\uEFF1\uEFF2]/)
  })

  it("loads an outside picture only after its button is pressed", () => {
    const editor = mount(`${badge} now`)
    const image = editor.view.dom.querySelector<HTMLImageElement>(
      "img[alt='Build status']"
    )!
    expect(image.hasAttribute("src")).toBe(false)
    const button = editor.view.dom.querySelector<HTMLButtonElement>(
      "[data-external-image-gate] button"
    )!
    expect(button.textContent).toBe("Build status")
    expect(button.getAttribute("aria-label")).toBe(
      'Load external image "Build status" (img.example)'
    )
    button.click()
    expect(image.getAttribute("src")).toContain("build_a_b.svg")
    expect(documentEditorMarkdown(editor)).toBe(`${badge} now`)
  })

  it.each([
    "Press ![x](javascript:alert) now",
    "Glyph \uEFF1 and ![x](/a.png)",
    '<p>Logo <img src="/a.png" width="40"></p>',
    '<p>Logo <img src="javascript:alert(1)"></p>',
  ])("leaves what it cannot keep to the source editor: %s", (markdown) => {
    expect(() => mount(markdown)).toThrow(DocumentEditorCompatibilityError)
  })

  it("writes what it reads", () => {
    const image = { src: "/a b)<c>\\.png", alt: "a`[b]\\", title: 'say "hi"' }
    const { images: found, alone } = markInlineImages(
      inlineImageMarkdown(image)
    )
    expect(alone).toBe(true)
    expect(found[0]!.image).toEqual(image)
  })

  it("reads long unfinished pictures quickly", () => {
    const start = performance.now()
    markInlineImages("![a".repeat(3000))
    markInlineImages(`![a](${"(a".repeat(3000)}`)
    expect(performance.now() - start).toBeLessThan(1000)
  })
})
