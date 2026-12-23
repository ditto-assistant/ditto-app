import { readFileSync } from "node:fs"
import { createHash } from "node:crypto"
import { resolve } from "node:path"
import { afterEach, describe, expect, it, vi } from "vitest"
import { type Editor } from "@tiptap/core"
import { strFromU8, unzipSync } from "fflate"
import {
  createDocumentEditor,
  documentEditorMarkdown,
} from "./documentEditorEngine"
import {
  editableElementToMarkdown,
  markdownToEditableHtml,
} from "./MarkdownWysiwygEditor"
import { editDocxParagraphs, parseDocx, parseDocxAsync } from "@/lib/docx"

vi.mock("@/hooks/useArtifactViewer", () => ({
  useArtifactViewer: () => ({ viewArtifact: vi.fn() }),
}))
vi.mock("@/hooks/useMemoryViewer", () => ({
  useMemoryViewer: () => ({ viewMemory: vi.fn() }),
}))
vi.mock("@/hooks/useSubjectViewer", () => ({
  useSubjectViewer: () => ({ viewSubjectById: vi.fn() }),
}))
const directory = resolve(process.cwd(), "scripts/tests/fixtures/documents")
const spec = JSON.parse(
  readFileSync(resolve(directory, "commonmark-0.31.2.json"), "utf8")
) as Array<{ example: number; section: string; markdown: string; html: string }>
const sections = [
  "ATX headings",
  "Setext headings",
  "Thematic breaks",
  "Fenced code blocks",
  "Indented code blocks",
  "Block quotes",
  "List items",
  "Lists",
  "Code spans",
  "Emphasis and strong emphasis",
  "Hard line breaks",
  "Backslash escapes",
  "Entity and numeric character references",
]
const examples = sections.flatMap((section) =>
  spec.filter((example) => example.section === section).slice(0, 2)
)
const editors: Editor[] = []
function mount(markdown: string): Editor {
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
function host(html: string): HTMLElement {
  const element = document.createElement("div")
  element.innerHTML = html
  return element
}
function semantics(element: HTMLElement) {
  const root = element.cloneNode(true) as HTMLElement
  root.querySelectorAll(".code-block-header").forEach((node) => node.remove())
  root.querySelectorAll("p").forEach((node) => {
    if (
      !node.textContent?.trim() &&
      node.children.length === 1 &&
      node.firstElementChild?.tagName === "BR"
    )
      node.remove()
  })
  const text = (node: Node): string => {
    if (node instanceof Element && node.tagName === "BR") return "\n"
    if (node.nodeType === Node.TEXT_NODE) return node.textContent ?? ""
    const children = [...node.childNodes].map(text).join("")
    return (
      children +
      (node instanceof Element &&
      /^(P|H[1-6]|LI|PRE|BLOCKQUOTE)$/.test(node.tagName)
        ? "\n"
        : "")
    )
  }
  return {
    text: text(root).replace(/\s+/g, " ").trim(),
    structure: [
      ...root.querySelectorAll(
        "h1,h2,h3,h4,h5,h6,ul,ol,li,pre,code,blockquote,em,strong,br,hr"
      ),
    ].map((node) => node.tagName),
    code: [...root.querySelectorAll("pre")].map((node) =>
      node.textContent?.trimEnd()
    ),
  }
}

afterEach(() => {
  for (const editor of editors.splice(0)) editor.destroy()
  document.body.replaceChildren()
})

describe("published CommonMark editor fixtures", () => {
  for (const example of examples) {
    it(`preserves CommonMark ${example.example}: ${example.section} in Markdown editing`, () => {
      const root = host(markdownToEditableHtml(example.markdown))
      expect(semantics(root)).toEqual(semantics(host(example.html)))
      const restored = host(
        markdownToEditableHtml(editableElementToMarkdown(root))
      )
      expect(semantics(restored)).toEqual(semantics(root))
    })
    it(`preserves CommonMark ${example.example}: ${example.section} in rich editing`, () => {
      const editor = mount(example.markdown)
      expect(semantics(editor.view.dom)).toEqual(semantics(host(example.html)))
      expect(semantics(mount(documentEditorMarkdown(editor)).view.dom)).toEqual(
        semantics(editor.view.dom)
      )
    })
  }
})

describe("real Apache POI Word fixtures", () => {
  it("matches every fixture to its recorded upstream checksum", () => {
    const manifest = JSON.parse(
      readFileSync(resolve(directory, "manifest.json"), "utf8")
    ) as Array<{ file: string; sha256: string }>
    for (const entry of manifest)
      expect(
        createHash("sha256")
          .update(readFileSync(resolve(directory, entry.file)))
          .digest("hex"),
        entry.file
      ).toBe(entry.sha256)
  })
  for (const name of [
    "SampleDoc.docx",
    "TestTableColumns.docx",
    "HeaderFooterUnicode.docx",
    "PageSpecificHeadFoot.docx",
    "protected_sample.docx",
  ]) {
    it(`parses ${name} using both production parsers`, async () => {
      const bytes = Uint8Array.from(readFileSync(resolve(directory, name)))
      const sync = parseDocx(bytes),
        asyncModel = await parseDocxAsync(bytes)
      expect(asyncModel).toEqual(sync)
      expect(sync.blocks.length).toBeGreaterThan(0)
      if (name === "protected_sample.docx") {
        expect(sync.editable).toBe(false)
        expect(() => editDocxParagraphs(bytes, [])).toThrow(/protection/)
      }
      const entries = unzipSync(bytes)
      for (const [path, contents] of Object.entries(entries)) {
        if (!/^word\/(?:document|header\d*|footer\d*)\.xml$/.test(path))
          continue
        const xml = new DOMParser().parseFromString(
          strFromU8(contents),
          "application/xml"
        )
        const original = [...xml.getElementsByTagNameNS("*", "t")]
          .map((node) => node.textContent ?? "")
          .filter(Boolean)
        for (const text of original)
          expect(sync.plainText, `${name}: ${path}`).toContain(text)
      }
      const paragraph = sync.blocks.find(
        (block) => block.type === "paragraph" && block.paragraph.editable
      )
      if (!sync.editable || !paragraph || paragraph.type !== "paragraph") return
      const edited = editDocxParagraphs(bytes, [
        { paragraphId: paragraph.paragraph.id, text: "Fixture edited safely" },
      ])
      expect(parseDocx(edited).plainText).toContain("Fixture edited safely")
      const reopened = unzipSync(edited)
      for (const [path, data] of Object.entries(entries))
        if (path !== "word/document.xml")
          expect(reopened[path], path).toEqual(data)
    })
  }
})
