import { mkdtempSync, readFileSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { afterEach, describe, expect, it, vi } from "vitest"
import type { Editor } from "@tiptap/core"
import { closeHistory } from "@tiptap/pm/history"
import { Plugin } from "@tiptap/pm/state"
import { createDocumentAssistantEditorBridge } from "./documentAssistantEditor"
import {
  clearDocumentEditorSearch,
  createDocumentEditor,
  DocumentEditorCompatibilityError,
  documentEditorHTML,
  documentEditorMarkdown,
  type DocumentEditorOptions,
  findDocumentEditorMatches,
  hydrateDocumentEditorImages,
  insertDocumentEditorTable,
  parseDocumentEditorContent,
  replaceAllDocumentEditorMatches,
  replaceDocumentEditorContent,
  replaceDocumentEditorMatch,
  reserveDocumentSearchSpace,
  selectDocumentEditorMatch,
  serializeDocumentEditorNode,
  setDocumentEditorLineHeight,
} from "./documentEditorEngine"
import { liveDocumentHandlerParses } from "@/lib/liveDocumentParsing.testing"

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
const mount = (
  markdown: string,
  options: Partial<DocumentEditorOptions> = {}
) => {
  const element = document.createElement("div")
  document.body.append(element)
  const editor = createDocumentEditor({
    element,
    markdown,
    editable: true,
    onUpdate: vi.fn(),
    onSelectionUpdate: vi.fn(),
    onSave: vi.fn(),
    ...options,
  })
  editors.push(editor)
  return editor
}
const textPosition = (editor: Editor, text: string): number => {
  let result = -1
  editor.state.doc.descendants((node, position) => {
    if (result < 0 && node.isText && node.text?.includes(text))
      result = position + node.text.indexOf(text)
  })
  if (result < 0) throw new Error(`Text not found: ${text}`)
  return result
}
const select = (editor: Editor, text: string) => {
  const from = textPosition(editor, text)
  editor.commands.setTextSelection({ from, to: from + text.length })
}
const roundtrip = (editor: Editor) => mount(documentEditorMarkdown(editor))

afterEach(() => {
  for (const editor of editors.splice(0)) editor.destroy()
  document.body.replaceChildren()
})

describe("document editor engine", () => {
  it("names the editable document without exposing its storage format", () => {
    const editor = mount("Text")
    expect(editor.view.dom.getAttribute("role")).toBe("textbox")
    expect(editor.view.dom.getAttribute("aria-label")).toBe("Document content")
    expect(editor.view.dom.getAttribute("aria-multiline")).toBe("true")
  })

  it("keeps read-only content focusable after search transactions", () => {
    const editor = mount("Text", { editable: false })
    selectDocumentEditorMatch(editor, "text")
    clearDocumentEditorSearch(editor)
    expect(editor.view.dom.getAttribute("tabindex")).toBe("0")
    editor.view.dom.focus({ preventScroll: true })
    expect(document.activeElement).toBe(editor.view.dom)
  })

  it("finds literal case-insensitive text across marks without crossing structural boundaries", () => {
    const editor = mount(
      '<p>😀 <strong>Al</strong><em>pha</em> ALPHA [a+b].* İ Alpha</p><p>Al<br>pha Al<a href="ditto://memory/id-1">Reference</a>pha</p>'
    )
    const matches = findDocumentEditorMatches(editor, "alpha")
    expect(matches).toHaveLength(3)
    expect(
      matches.map(({ from, to }) => editor.state.doc.textBetween(from, to))
    ).toEqual(["Alpha", "ALPHA", "Alpha"])
    expect(matches[0]!.from).toBe(4)
    expect(findDocumentEditorMatches(editor, "[A+B].*")).toHaveLength(1)
    expect(findDocumentEditorMatches(editor, "Reference")).toHaveLength(0)
    expect(findDocumentEditorMatches(editor, "")).toHaveLength(0)
    expect(findDocumentEditorMatches(mount("Al\n\npha"), "Alpha")).toHaveLength(
      0
    )
  })

  it("navigates matches in both directions with wraparound without editing or stealing focus", () => {
    const onUpdate = vi.fn()
    const editor = mount("Alpha then ALPHA", { onUpdate })
    const input = document.createElement("input")
    document.body.append(input)
    input.focus()
    expect(selectDocumentEditorMatch(editor, "alpha")).toBe(0)
    expect(selectDocumentEditorMatch(editor, "alpha")).toBe(1)
    expect(selectDocumentEditorMatch(editor, "alpha")).toBe(0)
    expect(selectDocumentEditorMatch(editor, "alpha", -1)).toBe(1)
    expect(selectDocumentEditorMatch(editor, "missing")).toBe(-1)
    expect(document.activeElement).toBe(input)
    expect(onUpdate).not.toHaveBeenCalled()
    expect(editor.can().undo()).toBe(false)
  })

  it("scrolls a distant match below the search panel without moving the shell or input focus", () => {
    const editor = mount("Before\n\nDistant match")
    const shell = document.createElement("div")
    shell.className = "document-editor"
    shell.scrollTop = 77
    const canvas = document.createElement("div")
    canvas.className = "document-content-scroll"
    Object.defineProperty(canvas, "clientHeight", { value: 400 })
    vi.spyOn(canvas, "getBoundingClientRect").mockReturnValue({
      top: 100,
      bottom: 500,
    } as DOMRect)
    const panel = document.createElement("section")
    panel.className = "doc-search-panel"
    vi.spyOn(panel, "getBoundingClientRect").mockReturnValue({
      bottom: 240,
    } as DOMRect)
    const input = document.createElement("input")
    panel.append(input)
    canvas.append(editor.view.dom.parentElement!)
    shell.append(panel, canvas)
    document.body.append(shell)
    input.focus()
    vi.spyOn(editor.view, "coordsAtPos").mockReturnValue({
      top: 3000,
      bottom: 3018,
      left: 20,
      right: 30,
    })
    expect(selectDocumentEditorMatch(editor, "distant")).toBe(0)
    expect(canvas.scrollTop).toBe(2624)
    expect(shell.scrollTop).toBe(77)
    expect(input).toHaveFocus()
  })

  it("keeps room above the page for the Find panel and uncovers the current match when the panel grows", () => {
    let resized = () => {}
    vi.stubGlobal(
      "ResizeObserver",
      class {
        constructor(callback: () => void) {
          resized = callback
        }
        observe() {}
        disconnect() {}
      }
    )
    const editor = mount("Match at the top")
    const shell = document.createElement("div")
    shell.className = "document-editor"
    const canvas = document.createElement("div")
    canvas.className = "document-content-scroll"
    Object.defineProperty(canvas, "clientHeight", { value: 400 })
    vi.spyOn(canvas, "getBoundingClientRect").mockReturnValue({
      top: 100,
      bottom: 500,
    } as DOMRect)
    const panel = document.createElement("section")
    panel.className = "doc-search-panel"
    let panelBottom = 200
    vi.spyOn(panel, "getBoundingClientRect").mockImplementation(
      () => ({ bottom: panelBottom }) as DOMRect
    )
    canvas.append(editor.view.dom.parentElement!)
    shell.append(panel, canvas)
    document.body.append(shell)
    const space = () => canvas.style.getPropertyValue("--doc-search-space")
    vi.spyOn(editor.view, "coordsAtPos").mockImplementation(() => {
      const top = 130 + (Number.parseInt(space()) || 0) - canvas.scrollTop
      return { top, bottom: top + 18, left: 20, right: 30 }
    })
    const release = reserveDocumentSearchSpace(panel, () => editor)
    // Opening Find leaves the text where it was.
    expect(space()).toBe("112px")
    expect(canvas.scrollTop).toBe(112)
    selectDocumentEditorMatch(editor, "match")
    expect(canvas.scrollTop).toBe(0)
    panelBottom = 300
    resized()
    expect(space()).toBe("212px")
    expect(editor.view.coordsAtPos(1).top).toBeGreaterThan(panelBottom)
    release()
    expect(space()).toBe("")
    expect(canvas.scrollTop).toBe(0)
    vi.unstubAllGlobals()
  })

  it.each([
    { name: "below the view", top: 520, bottom: 680, scrolled: 204 },
    { name: "partly below the view", top: 460, bottom: 620, scrolled: 144 },
    { name: "already visible", top: 200, bottom: 360, scrolled: 0 },
    { name: "above the view", top: 40, bottom: 200, scrolled: -84 },
    { name: "taller than the view", top: 300, bottom: 1200, scrolled: 176 },
  ])(
    "shows a new table that pagination left $name",
    ({ top, bottom, scrolled }) => {
      let frame: FrameRequestCallback = () => {}
      const editor = mount("Before")
      const canvas = document.createElement("div")
      canvas.className = "document-content-scroll"
      Object.defineProperty(canvas, "clientHeight", { value: 400 })
      vi.spyOn(canvas, "getBoundingClientRect").mockReturnValue({
        top: 100,
        bottom: 500,
      } as DOMRect)
      canvas.append(editor.view.dom.parentElement!)
      document.body.append(canvas)
      const nextFrame = vi.spyOn(window, "requestAnimationFrame")
      nextFrame.mockImplementation((callback) => {
        frame = callback
        return 1
      })
      expect(insertDocumentEditorTable(editor)).toBe(true)
      nextFrame.mockRestore()
      expect(editor.isActive("table")).toBe(true)
      canvas.scrollTop = 1000
      vi.spyOn(
        editor.view.dom.querySelector("table")!,
        "getBoundingClientRect"
      ).mockReturnValue({ top, bottom } as DOMRect)
      frame(0)
      expect(canvas.scrollTop - 1000).toBe(scrolled)
    }
  )

  it("highlights matches independently of focus without persisting decoration or undo history", () => {
    const onUpdate = vi.fn()
    const source = "**Al**pha"
    const editor = mount(source, { onUpdate })
    selectDocumentEditorMatch(editor, "alpha")
    expect(
      Array.from(editor.view.dom.querySelectorAll("[data-search-match]"))
        .map((node) => node.textContent)
        .join("")
    ).toBe("Alpha")
    expect(documentEditorMarkdown(editor)).toBe(source)
    expect(editor.getHTML()).not.toContain("data-search-match")
    clearDocumentEditorSearch(editor)
    expect(editor.view.dom.querySelector("[data-search-match]")).toBeNull()
    expect(onUpdate).not.toHaveBeenCalled()
    expect(editor.can().undo()).toBe(false)
  })

  it("replaces a match spanning marked runs while preserving its surrounding rich content", () => {
    const source =
      '<p><strong>Al</strong><em>pha</em> and <a href="https://example.com">Alpha</a>.</p>'
    const editor = mount(source)
    selectDocumentEditorMatch(editor, "alpha")
    expect(replaceDocumentEditorMatch(editor, "alpha", "<Beta> $&")).toBe(true)
    expect(editor.getHTML()).toContain("<strong>&lt;Beta&gt; $&amp;</strong>")
    expect(editor.view.dom.querySelector("a")?.textContent).toBe("Alpha")
    expect(editor.view.dom.querySelector("a")?.getAttribute("href")).toBe(
      "https://example.com"
    )
    expect(roundtrip(editor).getJSON()).toEqual(editor.getJSON())
    expect(editor.commands.undo()).toBe(true)
    expect(documentEditorMarkdown(editor)).toBe(source)
    expect(editor.commands.redo()).toBe(true)
    expect(editor.getHTML()).toContain("&lt;Beta&gt; $&amp;")
  })

  it("replaces all matches once across rich blocks and restores the whole operation with one undo", () => {
    const source =
      "# Alpha\n\n- **Al**pha\n- [Alpha](https://example.com)\n\n| Name |\n| --- |\n| Alpha |\n\n```js\nAlpha\n```\n\n![Alpha image](https://example.com/image.png)\n\n[Alpha reference](ditto://artifact/main/id-1)"
    const editor = mount(source)
    expect(
      replaceAllDocumentEditorMatches(editor, "alpha", "Alpha Alpha")
    ).toBe(5)
    expect(findDocumentEditorMatches(editor, "alpha")).toHaveLength(10)
    expect(editor.view.dom.querySelector("h1")?.textContent).toBe("Alpha Alpha")
    expect(editor.view.dom.querySelector("strong")?.textContent).toBe(
      "Alpha Alpha"
    )
    expect(editor.view.dom.querySelector("a")?.textContent).toBe("Alpha Alpha")
    expect(editor.view.dom.querySelector("img")?.getAttribute("alt")).toBe(
      "Alpha image"
    )
    expect(
      editor.view.dom.querySelector("[data-document-ditto]")?.textContent
    ).toBe("Alpha reference")
    expect(roundtrip(editor).getJSON()).toEqual(editor.getJSON())
    expect(editor.commands.undo()).toBe(true)
    expect(documentEditorMarkdown(editor)).toBe(source)
    expect(editor.can().undo()).toBe(false)
    expect(editor.commands.redo()).toBe(true)
    expect(findDocumentEditorMatches(editor, "alpha")).toHaveLength(10)
  })

  it("keeps replace operations separate from preceding and following typing", () => {
    const editor = mount("Alpha")
    editor.commands.setTextSelection(6)
    editor.commands.insertContent("!")
    expect(replaceDocumentEditorMatch(editor, "alpha", "Beta")).toBe(true)
    editor.commands.setTextSelection(editor.state.doc.content.size - 1)
    editor.commands.insertContent("?")
    editor.commands.undo()
    expect(editor.state.doc.textContent).toBe("Beta!")
    editor.commands.undo()
    expect(editor.state.doc.textContent).toBe("Alpha!")
    editor.commands.undo()
    expect(documentEditorMarkdown(editor)).toBe("Alpha")
  })

  it("supports deletion and literal multiline replacement without changing block structure", () => {
    const editor = mount("Alpha then Alpha\n\n```txt\nAlpha\n```")
    expect(replaceAllDocumentEditorMatches(editor, "alpha", "A\nB")).toBe(3)
    expect(editor.getHTML()).toContain("A<br>B then A<br>B")
    expect(editor.view.dom.querySelector("code")?.textContent).toBe("A\nB")
    expect(roundtrip(editor).getJSON()).toEqual(editor.getJSON())
    expect(replaceAllDocumentEditorMatches(editor, "then ", "")).toBe(1)
    expect(editor.state.doc.textContent).not.toContain("then")
  })

  it("does not mutate for empty queries, unchanged replacements or read-only documents", () => {
    const onUpdate = vi.fn()
    const editor = mount("**Alpha**", { onUpdate })
    expect(replaceAllDocumentEditorMatches(editor, "", "Beta")).toBe(0)
    expect(replaceDocumentEditorMatch(editor, "alpha", "Alpha")).toBe(false)
    editor.setEditable(false, false)
    expect(replaceAllDocumentEditorMatches(editor, "alpha", "Beta")).toBe(0)
    expect(replaceDocumentEditorMatch(editor, "alpha", "Beta")).toBe(false)
    expect(documentEditorMarkdown(editor)).toBe("**Alpha**")
    expect(onUpdate).not.toHaveBeenCalled()
  })

  it("roundtrips paragraph line spacing, alignment and marks through edits and undo", () => {
    const editor = mount("# Heading\n\n**Rich** body\n\n- List text")
    editor.commands.selectAll()
    expect(setDocumentEditorLineHeight(editor, "1.5")).toBe(true)
    editor.commands.setTextAlign("center")
    expect(editor.getHTML()).toContain("line-height: 1.5")
    expect(roundtrip(editor).getJSON()).toEqual(editor.getJSON())
    select(editor, "Rich")
    expect(setDocumentEditorLineHeight(editor, null)).toBe(true)
    expect(editor.getAttributes("paragraph").lineHeight).toBe(null)
    expect(editor.getAttributes("paragraph").textAlign).toBe("center")
    expect(roundtrip(editor).getJSON()).toEqual(editor.getJSON())
    editor.commands.undo()
    expect(editor.getAttributes("paragraph").lineHeight).toBe("1.5")
  })

  it("retains line spacing on an empty paragraph and rejects unsupported spacing", () => {
    const editor = mount("")
    expect(setDocumentEditorLineHeight(editor, "2")).toBe(true)
    expect(roundtrip(editor).getJSON()).toEqual(editor.getJSON())
    expect(setDocumentEditorLineHeight(editor, "0")).toBe(false)
    expect(setDocumentEditorLineHeight(editor, "4")).toBe(false)
    expect(setDocumentEditorLineHeight(editor, "24px")).toBe(false)
    editor.setEditable(false)
    expect(setDocumentEditorLineHeight(editor, "1.5")).toBe(false)
    expect(() =>
      mount('<span style="line-height: 2">Inline spacing</span>')
    ).toThrow(DocumentEditorCompatibilityError)
  })

  it("rejects unsupported paragraph spacing transactions before they can dirty the document", () => {
    const onUpdate = vi.fn()
    const editor = mount("Original", { onUpdate })
    select(editor, "Original")
    editor.commands.updateAttributes("paragraph", { lineHeight: "120%" })
    expect(documentEditorMarkdown(editor)).toBe("Original")
    expect(onUpdate).not.toHaveBeenCalled()
  })

  it("uses real transactions for formatting and undo/redo", () => {
    const editor = mount("A document")
    select(editor, "document")
    editor.commands.toggleBold()
    expect(documentEditorMarkdown(editor)).toContain("**document**")
    expect(editor.commands.undo()).toBe(true)
    expect(documentEditorMarkdown(editor)).toBe("A document")
    expect(editor.commands.redo()).toBe(true)
    expect(documentEditorMarkdown(editor)).toContain("**document**")
  })

  it("does not dirty a document on focus and restores exact original source on undo", () => {
    const onUpdate = vi.fn()
    const source = "# Brief\n\n| A | B |\n| --- | --- |\n| First | Second |"
    const editor = mount(source, { onUpdate })
    editor.view.dom.focus()
    expect(onUpdate).not.toHaveBeenCalled()
    // jsdom has no layout rectangles; browser QA covers scroll-to-selection.
    editor.view.dom.blur()
    select(editor, "Brief")
    editor.commands.insertContent("Updated")
    expect(onUpdate).toHaveBeenCalled()
    editor.commands.undo()
    expect(onUpdate).toHaveBeenLastCalledWith(source, editor)
    expect(documentEditorMarkdown(editor)).toBe(source)
  })

  it("preserves nested lists across editing, save and reopen", () => {
    const editor = mount("- Parent\n  - Child\n    1. Grandchild\n- Sibling")
    expect(editor.getHTML()).toMatch(/<li><p>Parent<\/p><ul>/)
    expect(roundtrip(editor).getJSON()).toEqual(editor.getJSON())
    select(editor, "Sibling")
    editor.commands.sinkListItem("listItem")
    expect(roundtrip(editor).getJSON()).toEqual(editor.getJSON())
    expect(editor.commands.undo()).toBe(true)
    expect(editor.getHTML()).toContain("<p>Sibling</p>")
  })

  it("opens legacy rich-text pasted lists in the visual editor without losing nested content", () => {
    const editor = mount("<p></p>\n\n<p></p>\n\n- <p></p>\n  - <p>asdf<br></p>")
    expect(editor.state.doc.textContent).toContain("asdf")
    expect(editor.view.dom.querySelectorAll("ul")).toHaveLength(2)
    expect(editor.view.dom.textContent).not.toContain("- <p>")
  })

  it("places pagination widgets between top-level blocks, outside list content", () => {
    const editor = mount("Intro\n\n- Parent\n  - Child\n\nAfter")
    const pagination = editor.state.plugins.find((plugin) =>
      (plugin as unknown as { key: string }).key.startsWith(
        "documentPagination"
      )
    )
    let listPosition = -1
    editor.state.doc.forEach((node, position) => {
      if (node.type.name === "bulletList") listPosition = position
    })
    expect(pagination).toBeDefined()
    expect(listPosition).toBeGreaterThanOrEqual(0)
    const paginationKey = (pagination as unknown as { key: string }).key
    editor.view.dispatch(
      editor.state.tr.setMeta(paginationKey, [
        { pos: listPosition, fillHeight: 100, gapHeight: 28 },
      ])
    )
    expect(
      editor.view.dom.querySelector(".doc-page-break")?.parentElement
    ).toBe(editor.view.dom)
  })

  it("clears pagination widgets without looping when --doc-paginated is 0", async () => {
    const editor = mount("Intro\n\nSecond paragraph\n\nThird paragraph")
    const pagination = editor.state.plugins.find((plugin) =>
      (plugin as unknown as { key: string }).key.startsWith(
        "documentPagination"
      )
    )
    expect(pagination).toBeDefined()
    const paginationKey = (pagination as unknown as { key: string }).key
    const root = editor.view.dom as HTMLElement
    root.style.setProperty("--doc-paginated", "0")
    editor.view.dispatch(
      editor.state.tr.setMeta(paginationKey, [
        { pos: 7, fillHeight: 100, gapHeight: 28 },
      ])
    )
    expect(root.querySelector(".doc-page-break")).not.toBeNull()
    await new Promise((resolve) => window.requestAnimationFrame(resolve))
    await new Promise((resolve) => window.requestAnimationFrame(resolve))
    expect(root.querySelector(".doc-page-break")).toBeNull()
  })

  it("recovers headings and links only from an actual rich clipboard paste", () => {
    const editor = mount("Before")
    const markdown =
      '<h1>## PRs ready for review</h1>\n\n<p>### Editor and Library</p>\n\n<p>- [#3118 — Document editor workspace](<a href="https://github.com/ditto-assistant/ditto-app/pull/3118">https://github.com/ditto-assistant/ditto-app/pull/3118</a>)</p>'
    const event = new Event("paste") as ClipboardEvent
    Object.defineProperty(event, "clipboardData", {
      value: {
        getData: (type: string) => (type === "text/plain" ? markdown : ""),
      },
    })
    editor.view.pasteHTML(markdown, event)
    expect(editor.view.dom.querySelector("h2")?.textContent).toBe(
      "PRs ready for review"
    )
    expect(editor.view.dom.querySelector("h3")?.textContent).toBe(
      "Editor and Library"
    )
    const link = editor.view.dom.querySelector("li a")
    expect(link?.textContent).toBe("#3118 — Document editor workspace")
    expect(link?.getAttribute("href")).toBe(
      "https://github.com/ditto-assistant/ditto-app/pull/3118"
    )
  })

  it("adds portable fallbacks when loading existing Ditto-font HTML", () => {
    const html = documentEditorHTML(
      '<p style="font-family: &quot;Ditto Brand Local&quot;">Ditto font</p>'
    )
    const root = document.createElement("div")
    root.innerHTML = html
    expect(root.querySelector<HTMLElement>("p span")?.style.fontFamily).toBe(
      '"Ditto Brand Local", Arial, sans-serif'
    )
  })

  it("preserves checked task lists and nested tasks", () => {
    const editor = mount("- [x] Finished\n  - [ ] Follow up\n- [ ] Next")
    const reopened = roundtrip(editor)
    expect(reopened.getHTML()).toBe(editor.getHTML())
    expect(documentEditorMarkdown(editor)).toContain("- [x] Finished")
    expect(documentEditorMarkdown(editor)).toContain("- [ ] Follow up")
  })

  it("lays out live and saved task items with the text beside the box", () => {
    const style = document.createElement("style")
    style.textContent = readFileSync(
      join(process.cwd(), "src/components/artifacts/DocumentEditor.css"),
      "utf8"
    )
    document.head.append(style)
    const editor = mount("- [ ] Pack\n  - [x] Charger\n\n1. Plain")
    const saved = document.createElement("div")
    saved.className = "doc-page"
    saved.innerHTML = editor.getHTML()
    document.body.append(saved)
    try {
      for (const root of [editor.view.dom, saved]) {
        const items = root.querySelectorAll("li[data-checked]")
        expect(items).toHaveLength(2)
        for (const item of items)
          expect(getComputedStyle(item).display).toBe("flex")
        expect(getComputedStyle(root.querySelector("ol > li")!).display).toBe(
          "list-item"
        )
      }
    } finally {
      style.remove()
      saved.remove()
    }
  })

  it("retains arbitrary font sizes, font family, alignment and combined marks", () => {
    const editor = mount("Formatted text")
    select(editor, "Formatted")
    editor
      .chain()
      .setFontSize("21px")
      .setFontFamily("Georgia")
      .toggleUnderline()
      .toggleBold()
      .setTextAlign("center")
      .run()
    const reopened = roundtrip(editor)
    expect(reopened.getHTML()).toContain("21px")
    expect(reopened.getHTML()).toContain("Georgia")
    expect(reopened.getHTML()).toContain("text-align: center")
    expect(reopened.getHTML()).toBe(editor.getHTML())
  })

  it("keeps ordinary hyperlinks editable while retaining Ditto identity", () => {
    const editor = mount(
      "[Site](https://example.com) and [Report](ditto://artifact/agent-1/report-1)"
    )
    const anchor = editor.view.dom.querySelector("a")!
    expect(anchor.getAttribute("contenteditable")).not.toBe("false")
    const reference = editor.view.dom.querySelector<HTMLElement>(
      "[data-document-ditto]"
    )!
    expect(reference.dataset.dittoId).toBe("report-1")
    expect(reference.dataset.agentid).toBe("agent-1")
    select(editor, "Site")
    editor.commands.insertContent("Website")
    expect(documentEditorMarkdown(editor)).toContain(
      "[Website](https://example.com)"
    )
    expect(documentEditorMarkdown(roundtrip(editor))).toContain(
      "ditto://artifact/agent-1/report-1"
    )
  })

  it("lets Escape bubble out of the editor without preventDefault so viewer shortcuts work", () => {
    const editor = mount("# Heading\n\nParagraph text")
    select(editor, "Paragraph")
    const event = new KeyboardEvent("keydown", {
      key: "Escape",
      bubbles: true,
      cancelable: true,
    })
    editor.view.dom.dispatchEvent(event)
    expect(event.defaultPrevented).toBe(false)
  })

  it("preserves fenced code language, content and fence length", () => {
    const markdown =
      "````typescript title=test\nconst example = `value`\n```\n````"
    const editor = mount(markdown)
    expect(documentEditorMarkdown(editor)).toBe(markdown)
    expect(documentEditorMarkdown(roundtrip(editor))).toBe(markdown)
  })

  it("edits table rows through transactions and retains data on reopening", () => {
    const editor = mount("| Name | Value |\n| --- | --- |\n| Alpha | One |")
    select(editor, "Alpha")
    editor.commands.addRowAfter()
    expect(editor.getHTML().match(/<tr>/g)).toHaveLength(3)
    expect(roundtrip(editor).getJSON()).toEqual(editor.getJSON())
    expect(editor.commands.undo()).toBe(true)
    expect(editor.getHTML().match(/<tr>/g)).toHaveLength(2)
  })

  it("pastes safe rich HTML with formatting and provides one undoable edit", () => {
    const editor = mount("Before")
    editor.commands.setTextSelection(editor.state.doc.content.size - 1)
    editor.view.dispatch(closeHistory(editor.state.tr))
    editor.view.pasteHTML(
      '<p><strong>Rich paste</strong> with <a href="https://example.com">link</a></p>',
      new Event("paste") as ClipboardEvent
    )
    expect(editor.getHTML()).toContain("<strong>Rich paste</strong>")
    expect(documentEditorMarkdown(roundtrip(editor))).toContain(
      "[link](https://example.com)"
    )
    expect(editor.commands.undo()).toBe(true)
    expect(documentEditorMarkdown(editor)).toBe("Before")
  })

  it("converts plain-text Markdown pasted from the clipboard into rich content", () => {
    const editor = mount("Before")
    editor.commands.setTextSelection(editor.state.doc.content.size - 1)
    const markdown = "## Pasted heading\n\n**bold text** and `inline code`"
    const event = new Event("paste") as ClipboardEvent
    Object.defineProperty(event, "clipboardData", {
      value: {
        getData: (type: string) => (type === "text/plain" ? markdown : ""),
      },
    })

    editor.view.pasteText(markdown, event)
    expect(editor.view.dom.querySelector("h2")?.textContent).toBe(
      "Pasted heading"
    )
    expect(editor.getHTML()).toContain("<strong>bold text</strong>")
    expect(editor.getHTML()).toContain("<code>inline code</code>")
    expect(editor.commands.undo()).toBe(true)
    expect(documentEditorMarkdown(editor)).toBe("Before")
  })

  it("keeps Markdown-looking plain text inside a code block", () => {
    const editor = mount("```js\nprint(1)\n```")
    editor.commands.setTextSelection(textPosition(editor, "print(1)") + 8)
    const text = "\n# install deps\n- step one"
    const event = new Event("paste") as ClipboardEvent
    Object.defineProperty(event, "clipboardData", {
      value: {
        getData: (type: string) => (type === "text/plain" ? text : ""),
      },
    })

    editor.view.pasteText(text, event)
    expect(editor.view.dom.querySelector("pre code")?.textContent).toContain(
      `print(1)${text}`
    )
    expect(editor.view.dom.querySelector("h1, ul")).toBeNull()
    expect(roundtrip(editor).getJSON()).toEqual(editor.getJSON())
  })

  it("prefers clipboard Markdown when the clipboard also contains rich HTML", () => {
    const editor = mount("Before")
    editor.commands.setTextSelection(editor.state.doc.content.size - 1)
    const markdown = "## Pasted heading\n\n**bold text** and `inline code`"
    const event = new Event("paste") as ClipboardEvent
    Object.defineProperty(event, "clipboardData", {
      value: {
        getData: (type: string) =>
          type === "text/plain"
            ? markdown
            : type === "text/html"
              ? `<p>${markdown}</p>`
              : "",
      },
    })

    editor.view.pasteHTML(`<p>${markdown}</p>`, event)
    expect(editor.view.dom.querySelector("h2")?.textContent).toBe(
      "Pasted heading"
    )
    expect(editor.getHTML()).toContain("<strong>bold text</strong>")
    expect(editor.getHTML()).toContain("<code>inline code</code>")
  })

  it("preserves literal rich clipboard wrappers in fenced and inline code after editing", () => {
    const literal = "<p>## Setup</p>\n- <p>literal list</p>"
    const editor = mount(
      `\`\`\`html\n${literal}\n\`\`\`\n\nInline \`<p>## Setup</p>\`\n\nEnd`
    )
    expect(editor.view.dom.querySelector("pre code")?.textContent).toBe(literal)
    expect(editor.view.dom.querySelector("p code")?.textContent).toBe(
      "<p>## Setup</p>"
    )
    editor.commands.setTextSelection(editor.state.doc.content.size - 1)
    editor.commands.insertContent("!")
    const reopened = roundtrip(editor)
    expect(reopened.view.dom.querySelector("pre code")?.textContent).toBe(
      literal
    )
    expect(reopened.view.dom.querySelector("p code")?.textContent).toBe(
      "<p>## Setup</p>"
    )
  })

  it("preserves supported HTML literal Markdown markers through editing and reopen", () => {
    const editor = mount(
      "<h1>## Section</h1>\n\n<p>### Literal paragraph</p>\n\nEnd"
    )
    for (let round = 0, current = editor; round < 3; round += 1) {
      expect(current.view.dom.querySelector("h1")?.textContent).toBe(
        "## Section"
      )
      expect(current.view.dom.querySelector("h2, h3")).toBeNull()
      expect(current.view.dom.querySelector("p")?.textContent).toBe(
        "### Literal paragraph"
      )
      current.commands.setTextSelection(current.state.doc.content.size - 1)
      current.commands.insertContent("!")
      current = roundtrip(current)
    }
  })

  it("keeps hashes without heading whitespace as paragraph text", () => {
    const editor = mount("#hashtag\n\n#1 notes\n\n<p>#123</p>")
    expect(editor.view.dom.querySelector("h1")).toBeNull()
    expect(editor.state.doc.textContent).toContain("#hashtag")
    expect(editor.state.doc.textContent).toContain("#123")
  })

  it("falls back to plain text when pasted Markdown has unsupported HTML", () => {
    const editor = mount("Before")
    editor.commands.setTextSelection(editor.state.doc.content.size - 1)
    const text = "# Heading\n\n<mark>important</mark>"
    const event = new Event("paste", { cancelable: true }) as ClipboardEvent
    Object.defineProperty(event, "clipboardData", {
      value: { getData: (type: string) => (type === "text/plain" ? text : "") },
    })
    expect(() => editor.view.pasteText(text, event)).not.toThrow()
    expect(editor.state.doc.textContent).toContain("<mark>important</mark>")
    expect(editor.state.doc.textContent).toContain("# Heading")
  })

  it("pastes inline Markdown into the existing paragraph without splitting it", () => {
    const editor = mount("Before after")
    editor.commands.setTextSelection(textPosition(editor, "after"))
    const event = new Event("paste") as ClipboardEvent
    Object.defineProperty(event, "clipboardData", {
      value: {
        getData: (type: string) => (type === "text/plain" ? "**bold**" : ""),
      },
    })
    editor.view.pasteText("**bold**", event)
    expect(editor.state.doc.childCount).toBe(1)
    expect(editor.getHTML()).toContain("Before <strong>bold</strong>after")
  })

  it("joins pasted Markdown list items into the surrounding nested list without adding a nesting level", () => {
    const editor = mount("- Parent\n  - Child beforeafter\n  - Sibling\n- Tail")
    editor.commands.setTextSelection(textPosition(editor, "after"))
    const markdown = "- Pasted\n- Next"
    const event = new Event("paste") as ClipboardEvent
    Object.defineProperty(event, "clipboardData", {
      value: {
        getData: (type: string) => (type === "text/plain" ? markdown : ""),
      },
    })
    editor.view.pasteText(markdown, event)
    expect(editor.view.dom.querySelectorAll("ul")).toHaveLength(2)
    const childList = editor.view.dom.querySelector("ul ul")!
    expect(
      Array.from(childList.children).map((item) => item.textContent)
    ).toEqual(["Child beforePasted", "Nextafter", "Sibling"])
    expect(roundtrip(editor).getJSON()).toEqual(editor.getJSON())
    expect(editor.commands.undo()).toBe(true)
    expect(editor.state.doc.textContent).toBe(
      "ParentChild beforeafterSiblingTail"
    )
  })

  it("adds a visible page gap before a block that would cross the page edge", async () => {
    const editor = mount("First page\n\nSecond page")
    const root = editor.view.dom
    const [first, second] = Array.from(root.children) as HTMLElement[]
    const rect = (top: number, bottom: number): DOMRect =>
      ({
        x: 0,
        y: top,
        top,
        bottom,
        left: 0,
        right: 816,
        width: 816,
        height: bottom - top,
        toJSON: () => ({}),
      }) as DOMRect

    vi.spyOn(root, "getBoundingClientRect").mockReturnValue(rect(0, 1200))
    vi.spyOn(first!, "getBoundingClientRect").mockReturnValue(rect(100, 850))
    vi.spyOn(second!, "getBoundingClientRect").mockImplementation(() => {
      const spacerHeight = Number.parseFloat(
        root.querySelector<HTMLElement>("[data-document-page-break]")?.style
          .height ?? "0"
      )
      return rect(850 + spacerHeight, 1070 + spacerHeight)
    })
    editor.view.dispatch(editor.state.tr.setMeta("test-page-layout", true))
    await new Promise<void>((resolve) =>
      window.requestAnimationFrame(() => resolve())
    )
    await new Promise<void>((resolve) =>
      window.requestAnimationFrame(() => resolve())
    )

    const breaks = root.querySelectorAll<HTMLElement>(
      "[data-document-page-break]"
    )
    expect(breaks).toHaveLength(1)
    expect(Number.parseFloat(breaks[0]!.style.height)).toBeGreaterThan(0)
    expect(breaks[0]!.contentEditable).toBe("false")
  })

  it("hydrates artifact images without persisting a signed URL or dirtying content", async () => {
    const onUpdate = vi.fn()
    const editor = mount('![Chart](ditto://artifact/main/image-1 "Original")', {
      onUpdate,
    })
    hydrateDocumentEditorImages(
      editor,
      () => "https://example.com/signed?token=temporary"
    )
    expect(editor.view.dom.querySelector("img")?.src).toContain("signed?token=")
    expect(documentEditorMarkdown(editor)).toBe(
      '![Chart](ditto://artifact/main/image-1 "Original")'
    )
    expect(onUpdate).not.toHaveBeenCalled()
    expect(roundtrip(editor).getJSON()).toEqual(editor.getJSON())
    await Promise.resolve()
  })

  it("keeps a changed assistant dispatch separate from the next manual undo group", () => {
    const editor = mount("Original")
    const bridge = createDocumentAssistantEditorBridge(editor)
    const snapshot = bridge.getSnapshot()
    const prepared = bridge.prepareProposal(snapshot, [
      {
        type: "replace_text",
        blockId: snapshot.blocks[0].id,
        before: "Original",
        after: "Updated",
      },
    ])
    editor.registerPlugin(
      new Plugin({
        appendTransaction(transactions, _old, state) {
          if (
            transactions.some((tx) => tx.docChanged) &&
            state.doc.textContent === "Updated"
          )
            return state.tr.insertText("!", state.doc.content.size - 1)
        },
      })
    )
    expect(() => bridge.applyPreparedProposal(prepared)).toThrow(
      /changed this proposal/
    )
    expect(documentEditorMarkdown(editor)).toBe("Updated!")
    editor.commands.insertContentAt(1, "Later")
    editor.commands.undo()
    expect(documentEditorMarkdown(editor)).toBe("Updated!")
    editor.commands.undo()
    expect(documentEditorMarkdown(editor)).toBe("Original")
  })

  it("restores an external revision with fresh undo history", () => {
    const editor = mount("Original")
    select(editor, "Original")
    editor.commands.insertContent("Draft")
    expect(editor.can().undo()).toBe(true)
    replaceDocumentEditorContent(editor, "Server revision")
    expect(documentEditorMarkdown(editor)).toBe("Server revision")
    expect(editor.can().undo()).toBe(false)
  })

  it("fails closed for unsupported existing styling", () => {
    expect(() =>
      documentEditorHTML(
        '<span style="background: linear-gradient(red, blue); background-clip: text">Gradient</span>'
      )
    ).toThrow(DocumentEditorCompatibilityError)
    expect(() =>
      documentEditorHTML("<p><mark>Preserve this highlight</mark></p>")
    ).toThrow(DocumentEditorCompatibilityError)
  })

  it("rejects merged-cell paste before it can change or dirty the document", () => {
    const onUpdate = vi.fn()
    const editor = mount("Original", { onUpdate })
    select(editor, "Original")
    editor.view.pasteHTML(
      '<table><tr><td colspan="2">Merged</td></tr></table>',
      new Event("paste") as ClipboardEvent
    )
    expect(documentEditorMarkdown(editor)).toBe("Original")
    expect(onUpdate).not.toHaveBeenCalled()
  })

  it("shows failed artifact image loading without changing its stored identity", async () => {
    const original = "![Chart](ditto://artifact/main/image-1)"
    const editor = mount(original, {
      loadArtifactImageURL: async () => {
        throw new Error("Unavailable")
      },
    })
    await vi.waitFor(() =>
      expect(editor.view.dom.textContent).toContain(
        "Image artifact preview is unavailable"
      )
    )
    expect(documentEditorMarkdown(editor)).toBe(original)
  })

  it.each([
    "~~~",
    "~~literal~~",
    "---",
    " ---",
    "  ---",
    "   ---",
    "    Indented literal text",
    "\tIndented literal text",
    "--",
    "===",
    "=",
    "# Literal heading",
    "  # Indented literal heading",
    "- Literal item",
    "+ Literal item",
    "1. Literal item",
    "1) Literal item",
    "A &copy; B",
    "A &#35; B",
    "A &#x41; B",
    "A &amp; B",
    "> Literal quote",
  ])(
    "preserves Find/Replace literal paragraph %s through repeated model saves",
    (literal) => {
      let current = mount(
        "# Real heading\n\nTARGET\n\nFollowing paragraph\n\n- Real list\n\n~~Real strike~~\n\n```txt\nreal code\n```"
      )
      expect(replaceDocumentEditorMatch(current, "TARGET", literal)).toBe(true)
      const expected = current.getJSON()
      expect(current.state.doc.child(1).type.name).toBe("paragraph")
      expect(current.state.doc.child(1).textContent).toBe(literal)
      for (let round = 0; round < 3; round += 1) {
        // Serialize the model directly on every cycle, including unchanged reopenings.
        const source = serializeDocumentEditorNode(current.state.doc)
        current = mount(source)
        expect(current.getJSON()).toEqual(expected)
        replaceDocumentEditorContent(current, source)
        expect(current.getJSON()).toEqual(expected)
        expect(current.state.doc.child(1).textContent).toBe(literal)
        expect(current.state.doc.child(2).textContent).toBe(
          "Following paragraph"
        )
        expect(current.view.dom.querySelector("h1")?.textContent).toBe(
          "Real heading"
        )
        expect(current.view.dom.querySelector("li")?.textContent).toBe(
          "Real list"
        )
        expect(current.view.dom.querySelector("s")?.textContent).toBe(
          "Real strike"
        )
        expect(current.view.dom.querySelector("pre code")?.textContent).toBe(
          "real code"
        )
      }
    }
  )
  it.each(["replace_text", "replace_block"] as const)(
    "preserves indented literal model in assistant %s proposals",
    (type) => {
      const editor = mount(
        "<p>  # Original literal heading</p>\n\nFollowing paragraph"
      )
      const expected = mount(
        "<p>  # Updated literal heading</p>\n\nFollowing paragraph"
      ).getJSON()
      const bridge = createDocumentAssistantEditorBridge(editor)
      const snapshot = bridge.getSnapshot()
      const prepared = bridge.prepareProposal(snapshot, [
        type === "replace_text"
          ? {
              type,
              blockId: snapshot.blocks[0].id,
              before: "Original",
              after: "Updated",
            }
          : {
              type,
              blockId: snapshot.blocks[0].id,
              content: "<p>  # Updated literal heading</p>",
            },
      ])
      expect(editor.getJSON()).toEqual(snapshot.documentJSON)
      bridge.applyPreparedProposal(prepared)
      expect(editor.getJSON()).toEqual(expected)
      expect(mount(prepared.afterMarkdown).getJSON()).toEqual(expected)
      replaceDocumentEditorContent(editor, prepared.afterMarkdown)
      expect(editor.getJSON()).toEqual(expected)
    }
  )

  it("keeps literal Markdown punctuation literal after editing and reopening", () => {
    const editor = mount("Plain text")
    select(editor, "Plain text")
    editor.commands.insertContent({
      type: "text",
      text: "# literal **stars** [brackets] <angle> `ticks`",
    })
    expect(roundtrip(editor).getHTML()).toBe(editor.getHTML())
  })

  it("preserves literal entity text in hyperlink labels across model save and restore", () => {
    let current = mount(
      '<p><a href="https://example.com">A &amp;copy; B</a></p>'
    )
    expect(current.state.doc.textContent).toBe("A &copy; B")
    for (let round = 0; round < 3; round += 1) {
      const expected = current.getJSON()
      const saved = serializeDocumentEditorNode(current.state.doc)
      current = mount(saved)
      expect(current.state.doc.textContent).toBe("A &copy; B")
      expect(current.getJSON()).toEqual(expected)
      replaceDocumentEditorContent(current, saved)
      expect(current.getJSON()).toEqual(expected)
    }
  })

  it("reopens an edited nested list containing ordinary ampersands", () => {
    const editor = mount(
      "- Tom & Jerry\n  - amp child\n- plain parent\n  - plain child"
    )
    select(editor, "Tom & Jerry")
    editor.commands.insertContent("Tom & Jerry!")
    const saved = documentEditorMarkdown(editor)
    expect(saved).not.toContain("<p>")
    const reopened = mount(saved)
    expect(reopened.getJSON()).toEqual(editor.getJSON())
  })

  it("reopens a blockquote containing ordinary ampersands", () => {
    const editor = mount("> quote & cite")
    select(editor, "quote & cite")
    editor.commands.insertContent("quote & cite!")
    const saved = documentEditorMarkdown(editor)
    expect(saved).not.toContain("<p>")
    expect(mount(saved).getJSON()).toEqual(editor.getJSON())
  })

  it("reopens a nested list when literal punctuation requires HTML", () => {
    const editor = mount("- plain\n  - child\n- second")
    select(editor, "plain")
    editor.commands.insertContent("literal * marker")
    const saved = documentEditorMarkdown(editor)
    expect(mount(saved).getJSON()).toEqual(editor.getJSON())
  })

  it("reopens a task list containing literal entity text", () => {
    const editor = mount("- [ ] A &amp;copy; B\n  - child")
    expect(editor.state.doc.textContent).toContain("A &copy; B")
    select(editor, "A &copy; B")
    editor.commands.insertContent("A &copy; B!")
    const saved = documentEditorMarkdown(editor)
    expect(mount(saved).getJSON()).toEqual(editor.getJSON())
  })

  it("refreshes command state for stored mark transactions and respects current read-only state", () => {
    const onSelectionUpdate = vi.fn()
    const onSave = vi.fn()
    const editor = mount("Text", { onSelectionUpdate, onSave })
    editor.commands.setTextSelection(2)
    onSelectionUpdate.mockClear()
    editor.commands.toggleBold()
    expect(onSelectionUpdate).toHaveBeenCalled()
    editor.setEditable(false)
    const event = new KeyboardEvent("keydown", {
      key: "s",
      ctrlKey: true,
      bubbles: true,
      cancelable: true,
    })
    editor.view.dom.dispatchEvent(event)
    expect(onSave).not.toHaveBeenCalled()
  })
})

// ditto-app#3084: the compatibility probes inspect unsanitized token.raw before
// DOMPurify runs, so they must parse it somewhere images cannot load.
describe("document editor probe parsing", () => {
  it.each([
    ["an HTML block", `<img src=x onerror="window.__xss=1">`],
    ["an inline paragraph", `Hello <img src=x onerror="window.__xss=1"> world`],
    [
      "a styled block",
      `<p style="color: red"><img src=x onerror="window.__xss=1"></p>`,
    ],
  ])("never parses %s into a live-document element", (_case, markdown) => {
    const parses = liveDocumentHandlerParses(() => {
      try {
        documentEditorHTML(markdown)
      } catch (error) {
        if (!(error instanceof DocumentEditorCompatibilityError)) throw error
      }
    })

    expect(parses).toEqual([])
  })
})

describe("restack rich clipboard and insertion regressions", () => {
  it("preserves a copied code block whose plain text looks like a heading", () => {
    const editor = mount("Before")
    editor.commands.selectAll()
    const event = new Event("paste") as ClipboardEvent
    Object.defineProperty(event, "clipboardData", {
      value: {
        getData: (type: string) =>
          type === "text/html"
            ? "<pre><code># comment</code></pre>"
            : type === "text/plain"
              ? "# comment"
              : "",
      },
    })
    editor.view.pasteHTML("<pre><code># comment</code></pre>", event)
    expect(editor.view.dom.querySelector("pre")?.textContent).toBe("# comment")
    expect(editor.view.dom.querySelector("h1")).toBeNull()
    const markdown = "```\n# comment\n```"
    expect(documentEditorMarkdown(editor)).toBe(markdown)
    const restored = roundtrip(editor)
    expect(restored.view.dom.querySelector("pre")?.textContent).toBe(
      "# comment"
    )
    expect(documentEditorMarkdown(restored)).toBe(markdown)
  })
  it("combines insertions at the shared boundary of adjacent blocks in proposal order", () => {
    const editor = mount("<p>First</p><p>Second</p>")
    const bridge = createDocumentAssistantEditorBridge(editor)
    const snapshot = bridge.getSnapshot()
    const prepared = bridge.prepareProposal(snapshot, [
      {
        type: "insert_after",
        blockId: snapshot.blocks[0]!.id,
        content: "Inserted A",
      },
      {
        type: "insert_before",
        blockId: snapshot.blocks[1]!.id,
        content: "Inserted B",
      },
    ])
    bridge.applyPreparedProposal(prepared)
    expect(
      Array.from(editor.view.dom.querySelectorAll("p"), (p) => p.textContent)
    ).toEqual(["First", "Inserted A", "Inserted B", "Second"])
    expect(roundtrip(editor).getJSON()).toEqual(editor.getJSON())
  })
})

describe("a proposed list item beside another one", () => {
  const bullets = "- Compare three tanks\n- Ask the council"
  const numbers = "1. Compare three tanks\n2. Ask the council"
  const tasks = "- [x] Compare three tanks\n- [ ] Ask the council"
  const propose = (
    source: string,
    type: "insert_after" | "insert_before",
    content: string,
    target = "Ask the council"
  ) => {
    const editor = mount(`## Next steps\n\n${source}\n\nAfter the list`)
    const bridge = createDocumentAssistantEditorBridge(editor)
    const snapshot = bridge.getSnapshot()
    const item = snapshot.blocks.find(
      (block) => /Item$/.test(block.type) && block.text === target
    )!
    bridge.applyPreparedProposal(
      bridge.prepareProposal(snapshot, [{ type, blockId: item.id, content }])
    )
    return editor
  }
  it.each([
    ["HTML in a bullet list", bullets, "<li><p>Find a place</p></li>"],
    ["HTML with its list", bullets, "<ul><li>Find a place</li></ul>"],
    ["Markdown", bullets, "- Find a place"],
    ["HTML in a numbered list", numbers, "<li><p>Find a place</p></li>"],
    ["a task", tasks, "- [ ] Find a place"],
  ])("joins the list and survives saving: %s", (_name, source, content) => {
    const editor = propose(source, "insert_after", content)
    const list = editor.state.doc.child(1)
    expect(
      Array.from({ length: list.childCount }, (_, index) =>
        list.child(index).textContent.trim()
      )
    ).toEqual(["Compare three tanks", "Ask the council", "Find a place"])
    expect(editor.state.doc.childCount).toBe(3)
    expect(roundtrip(editor).getJSON()).toEqual(editor.getJSON())
  })
  const lists = (editor: ReturnType<typeof propose>) => {
    const found: [string, string[]][] = []
    editor.state.doc.forEach((node) => {
      if (/List$/.test(node.type.name))
        found.push([
          node.type.name,
          Array.from({ length: node.childCount }, (_, index) =>
            node.child(index).textContent.trim()
          ),
        ])
    })
    return found
  }
  const all = ["Compare three tanks", "Ask the council", "Find a place"]
  const later = "5. Compare three tanks\n6. Ask the council"
  it.each([
    ["bullets", bullets, "- Find a place", [["bulletList", all]]],
    ["numbers", numbers, "3. Find a place", [["orderedList", all]]],
    ["a bare item", numbers, "<li>Find a place</li>", [["orderedList", all]]],
    ["a later start", later, "7. Find a place", [["orderedList", all]]],
    ["a done task", tasks, "- [x] Find a place", [["taskList", all]]],
    [
      "a number after bullets",
      bullets,
      "1. Find a place",
      [
        ["bulletList", all.slice(0, 2)],
        ["orderedList", all.slice(2)],
      ],
    ],
    [
      "a bullet after numbers",
      numbers,
      "- Find a place",
      [
        ["orderedList", all.slice(0, 2)],
        ["bulletList", all.slice(2)],
      ],
    ],
  ] as const)("keeps the kind of list: %s", (_name, source, content, want) => {
    const editor = propose(source, "insert_after", content)
    expect(lists(editor)).toEqual(want)
    if (source === later) expect(editor.state.doc.child(1).attrs.start).toBe(5)
    if (source === tasks)
      expect(editor.state.doc.child(1).child(2).attrs.checked).toBe(true)
    expect(roundtrip(editor).getJSON()).toEqual(editor.getJSON())
    const after = editor.getJSON()
    editor.commands.undo()
    expect(lists(editor)).toEqual([[want[0][0], all.slice(0, 2)]])
    editor.commands.redo()
    expect(editor.getJSON()).toEqual(after)
  })
  it("joins the nested list it was proposed for", () => {
    const editor = propose(
      "1. Compare three tanks\n   - Ask the council\n2. Decide",
      "insert_after",
      "- Find a place"
    )
    const outer = editor.state.doc.child(1)
    expect([outer.type.name, outer.childCount]).toEqual(["orderedList", 2])
    const inner = outer.child(0).child(1)
    expect([inner.type.name, inner.childCount]).toEqual(["bulletList", 2])
    expect(inner.child(1).textContent).toBe("Find a place")
    expect(roundtrip(editor).getJSON()).toEqual(editor.getJSON())
  })
  it("goes before the item, and takes several items in order", () => {
    const editor = propose(
      bullets,
      "insert_before",
      "- Find a place\n- Measure it",
      "Compare three tanks"
    )
    expect(
      Array.from(editor.view.dom.querySelectorAll("li"), (item) =>
        item.textContent?.trim()
      )
    ).toEqual([
      "Find a place",
      "Measure it",
      "Compare three tanks",
      "Ask the council",
    ])
    expect(roundtrip(editor).getJSON()).toEqual(editor.getJSON())
  })
  it("keeps the marks and nested items of the new item", () => {
    const editor = propose(
      bullets,
      "insert_after",
      "<li><p>Find a <strong>dry</strong> place</p><ul><li><p>Near the shed</p></li></ul></li>"
    )
    expect(editor.view.dom.querySelector("li strong")?.textContent).toBe("dry")
    expect(editor.view.dom.querySelector("li li")?.textContent).toBe(
      "Near the shed"
    )
    expect(roundtrip(editor).getJSON()).toEqual(editor.getJSON())
  })
  it("leaves other content as proposed, and refuses what cannot be saved", () => {
    const editor = propose(bullets, "insert_after", "A closing sentence.")
    expect(editor.state.doc.child(1).childCount).toBe(2)
    expect(editor.state.doc.child(2).textContent).toBe("A closing sentence.")
    expect(() =>
      propose(bullets, "insert_after", "- Find a place\n\nA closing sentence.")
    ).toThrow(/cannot be safely saved/)
  })
})

describe("late document review regressions", () => {
  it("counts text rather than block positions for multi-paragraph replacement and insertion", () => {
    const editor = mount("Original")
    const bridge = createDocumentAssistantEditorBridge(editor)
    const snapshot = bridge.getSnapshot()
    const replacement = bridge.prepareProposal(snapshot, [
      {
        type: "replace_block",
        blockId: snapshot.blocks[0]!.id,
        content: "One\n\nTwo",
      },
    ])
    expect(replacement.changedCharacters).toBe("OriginalOneTwo".length)
    const insertion = bridge.prepareProposal(snapshot, [
      {
        type: "insert_after",
        blockId: snapshot.blocks[0]!.id,
        content: "One\n\nTwo",
      },
    ])
    expect(insertion.changedCharacters).toBe("OneTwo".length)
  })
  it("does not reinterpret persisted HTML list wrappers as clipboard Markdown", () => {
    const source = "<p>Literal</p>\n- <p>Existing</p>"
    const html = documentEditorHTML(source)
    expect(html).not.toContain("<ul>")
    expect(html).toContain("Existing")
    const editor = mount("Start")
    const event = new Event("paste", { bubbles: true, cancelable: true })
    Object.defineProperty(event, "clipboardData", {
      value: {
        getData: (type: string) => (type === "text/html" ? source : ""),
      },
    })
    editor.view.pasteText(source, event as ClipboardEvent)
    expect(editor.view.dom.querySelector("ul")).not.toBeNull()
  })
})

it("validates image candidates without creating live-document image elements", () => {
  const editor = mount("Original")
  const liveCreation = vi.spyOn(document, "createElement")
  try {
    const candidate = parseDocumentEditorContent(
      editor,
      '![Candidate](https://example.invalid/validation-only.png "Preview")'
    )
    const image = candidate.firstChild
    expect(image?.type.name).toBe("documentImage")
    expect(image?.attrs).toMatchObject({
      src: "https://example.invalid/validation-only.png",
      alt: "Candidate",
      title: "Preview",
    })
    expect(
      liveCreation.mock.calls.filter(([tag]) => tag.toLowerCase() === "img")
    ).toEqual([])
    expect(editor.state.doc.textContent).toBe("Original")
    expect(editor.view.dom.querySelector("img")).toBeNull()
  } finally {
    liveCreation.mockRestore()
  }
})
it.each([true, false])(
  "loads an outside image only after its button is pressed (editable: %s)",
  (editable) => {
    const source =
      '![Outside](https://img.example/a.png?d=1 "Title")\n\n![Own](https://cdn.heyditto.ai/b.png)'
    const liveCreation = vi.spyOn(document, "createElement")
    const editor = mount(source, { editable })
    const sources = liveCreation.mock.results
      .map((result) => result.value as HTMLElement)
      .filter((element) => element instanceof HTMLImageElement)
      .map((image) => image.getAttribute("src"))
    liveCreation.mockRestore()
    expect(sources).toContain("https://cdn.heyditto.ai/b.png")
    expect(sources.join()).not.toContain("img.example")

    const dom = editor.view.dom
    const buttons = dom.querySelectorAll<HTMLButtonElement>(
      "[data-external-image-gate] button"
    )
    expect(buttons).toHaveLength(1)
    expect(buttons[0].textContent).toBe(
      'Load external image "Outside" (img.example)'
    )
    const image = dom.querySelector<HTMLImageElement>("img[alt=Outside]")!
    expect(image.hidden).toBe(true)
    expect(documentEditorMarkdown(editor)).toBe(source)

    buttons[0].click()
    expect(image.getAttribute("src")).toBe("https://img.example/a.png?d=1")
    expect(image.referrerPolicy).toBe("no-referrer")
    expect(image.hidden).toBe(false)
    expect(dom.querySelector("[data-external-image-gate]")).toBeNull()
    expect(serializeDocumentEditorNode(editor.state.doc)).toContain(
      '![Outside](https://img.example/a.png?d=1 "Title")'
    )
  }
)
it("turns no quoted style value into a style of its own", () => {
  const style = (address: string) =>
    `/*x*/color: var(--x, '); background-image: ${address}; --y: (')`
  for (const address of ["u\\72l(https://a.test/x)", "url(https://a.test/x)"]) {
    const html = `<p>Hi<span style="${style(address)}">&#8203;</span>there</p>`
    expect(() => mount(html)).toThrow(DocumentEditorCompatibilityError)
    const editor = mount("Start")
    editor.view.pasteHTML(
      `<span style="${style(address)}">Pasted</span>`,
      new Event("paste") as ClipboardEvent
    )
    expect(editor.view.dom.textContent).toContain("Pasted")
    expect(editor.view.dom.innerHTML).not.toContain("a.test")
    editor.view.pasteText(html, new Event("paste") as ClipboardEvent)
    expect(editor.view.dom.querySelector("[style*='a.test']")).toBeNull()
  }
  // The clipboard can set the attributes of a node past every parser.
  for (const attribute of ["textAlign", "lineHeight"]) {
    const slice = JSON.stringify([
      "heading",
      { level: 2, [attribute]: "left; background-image: url(//a.test/x)" },
    ])
    const direct = mount("Start")
    direct.view.pasteHTML(
      `<span data-pm-slice='0 0 ${slice}'>Slice</span>`,
      new Event("paste") as ClipboardEvent
    )
    expect(direct.view.dom.innerHTML).not.toContain("a.test")
  }
  const centered = mount("Start")
  centered.view.pasteHTML(
    `<span data-pm-slice='0 0 ["heading",{"level":2,"textAlign":"center"}]'>Slice</span>`,
    new Event("paste") as ClipboardEvent
  )
  expect(centered.view.dom.querySelector("h2")?.style.textAlign).toBe("center")
  const sheet = mount("Start")
  sheet.view.pasteHTML(
    `<div><style>span { font: 12px "a\\"; color: \\"; background-image: url(https://a.test/x);" }</style><span>Sheet</span></div>`,
    new Event("paste") as ClipboardEvent
  )
  expect(sheet.view.dom.textContent).toContain("Sheet")
  expect(sheet.view.dom.innerHTML).not.toContain("a.test")
  const colored = mount(
    '<p><span style="color: #FF0000">red</span> <span style="color: var(--primary)">own</span></p>'
  )
  expect(colored.view.dom.querySelectorAll("span[style]")).toHaveLength(2)
})
it.each([
  ["abc", "1. First"],
  ["", "1. First"],
  ["-3", "1. First"],
  ["1e309", "1. First"],
  ["99999999999", "1. First"],
  ["7", "7. First"],
])("edits and saves a list that starts at %j", (start, saved) => {
  const editor = mount(`<ol start="${start}"><li>First</li></ol>\n\nText`)
  // An edit elsewhere leaves the list as it was in the file.
  editor.commands.insertContentAt(editor.state.doc.content.size - 1, " more")
  expect(documentEditorMarkdown(editor)).toBe(
    `<ol start="${start}"><li>First</li></ol>\n\nText more`
  )
  editor.commands.insertContentAt(textPosition(editor, "First") + 5, " item")
  const markdown = documentEditorMarkdown(editor)
  expect(markdown).toContain(`${saved} item`)
  expect(markdown).toContain("Text more")
  expect(mount(markdown).view.dom.querySelectorAll("ol > li")).toHaveLength(1)
})
it.each([
  ["abc", 1, 1],
  [-3, 1, 1],
  [1.5, 1, 1],
  [99999999999, 1, 1],
  [999999999, 1, 999999999],
  [999999999, 2, 1],
  [null, 1, 1],
  [0, 2, 0],
])("saves a list set to start at %j with %i items", (start, items, first) => {
  const editor = mount("Text")
  const item = {
    type: "listItem",
    content: [{ type: "paragraph", content: [{ type: "text", text: "One" }] }],
  }
  editor.commands.setContent({
    type: "doc",
    content: [
      {
        type: "orderedList",
        attrs: { start },
        content: Array.from({ length: items }, () => item),
      },
    ],
  })
  const markdown = documentEditorMarkdown(editor)
  expect(markdown).toBe(
    Array.from({ length: items }, (_, i) => `${first + i}. One`).join("\n")
  )
  expect(mount(markdown).view.dom.querySelectorAll("ol > li")).toHaveLength(
    items
  )
})
it("counts from 1 after a typed number that is too long", () => {
  const editor = mount("99999999999.")
  const end = editor.state.doc.content.size - 1
  editor.commands.setTextSelection(end)
  const handled = editor.view.someProp("handleTextInput", (handle) =>
    handle(editor.view, end, end, " ", () => editor.state.tr)
  )
  expect(handled).toBe(true)
  expect(editor.state.doc.firstChild?.attrs.start).toBe(1)
})
it("keeps a long business document editable through serialize and reopen", () => {
  const markdown = Array.from(
    { length: 1000 },
    (_, i) =>
      `## Section ${i + 1}\n\nSynthetic paragraph ${i + 1}. Preserve **bold text**, *emphasis*, and [a link](https://example.com/qa).\n\n` +
      (i % 50 === 0
        ? "| Item | Count |\n| --- | --- |\n| Sample | 12 |\n\n- Parent\n  - Nested\n\n"
        : "")
  ).join("")
  const start = performance.now()
  const editor = mount(markdown)
  editor.commands.insertContentAt(1, "QA edit ")
  const saved = documentEditorMarkdown(editor)
  const reopened = mount(saved)
  let headings = 0,
    tables = 0
  reopened.state.doc.descendants((node) => {
    if (node.type.name === "heading") headings++
    if (node.type.name === "table") tables++
  })
  expect(headings).toBe(1000)
  expect(tables).toBe(20)
  expect(reopened.state.doc.textContent).toContain("QA edit Section 1")
  expect(reopened.state.doc.textContent).toContain("Synthetic paragraph 1000")
  expect(reopened.isEditable).toBe(true)
  writeFileSync(
    join(mkdtempSync(join(tmpdir(), "ditto-document-stress-")), "metrics.json"),
    JSON.stringify({
      headings,
      tables,
      markdownBytes: markdown.length,
      editorRoundTripMs: Math.round(performance.now() - start),
    })
  )
}, 60000)

describe("text the editor must not change", () => {
  const typeAfter = (editor: Editor, text: string, added: string) =>
    editor.commands.insertContentAt(
      textPosition(editor, text) + text.length,
      added
    )
  const reopens = (editor: Editor) => {
    const saved = documentEditorMarkdown(editor)
    expect(mount(saved).state.doc.toJSON()).toEqual(editor.state.doc.toJSON())
    return saved
  }

  it.each([
    "Set API_KEY in your_config file, then run it",
    "my__private__name and __also_this",
    "größe_über_alles",
    "| Name | Sum |\n| --- | --- |\n| API_KEY your_config | 2 * 3 * 4 |",
    "| Sum |\n| --- |\n| 2 ** 3 ** 4 |",
    "- first_item and second_item",
    "https://example.com/a_b/c_d_e",
  ])("shows %j without formatting", (markdown) => {
    const editor = mount(markdown)
    editor.state.doc.descendants((node) => {
      expect(
        node.marks.filter((mark) => ["bold", "italic"].includes(mark.type.name))
      ).toEqual([])
    })
    expect(editor.state.doc.textContent).toContain(
      markdown
        .split(/\n/)
        .at(-1)!
        .replace(/^- |^\| | \|$/g, "")
        .split(" | ")[0]!
    )
  })

  it.each([
    ["an _emphasized_ word", "emphasized", "italic"],
    ["(_emphasized_), then", "emphasized", "italic"],
    ["_about API_KEY here_", "about API_KEY here", "italic"],
    ["__strong__ word", "strong", "bold"],
    ["__init__", "init", "bold"],
    ["__strong API_KEY__ word", "strong API_KEY", "bold"],
  ])("still formats %j", (markdown, text, mark) => {
    const editor = mount(markdown)
    const node = editor.state.doc.nodeAt(textPosition(editor, text))
    expect(node?.text).toBe(text)
    expect(node?.marks.map((item) => item.type.name)).toEqual([mark])
  })

  it("still formats text that is both bold and italic", () => {
    const editor = mount("___both___")
    const node = editor.state.doc.nodeAt(textPosition(editor, "both"))
    expect(node?.text).toBe("both")
    expect(node?.marks.map((item) => item.type.name).sort()).toEqual([
      "bold",
      "italic",
    ])
  })

  it("saves words with underscores as plain Markdown after an edit", () => {
    const editor = mount("Set API_KEY in your_config file\n\n- first_item")
    typeAfter(editor, "file", " now")
    typeAfter(editor, "first_item", " too")
    expect(reopens(editor)).toBe(
      "Set API_KEY in your_config file now\n\n- first_item too"
    )
  })

  const file = `---
title: Notes
---

Title
=====
* star *list*
* 2nd_item [ ] <3

| Name | Value |
|:-----|------:|
| a_b  | 1     |
<!-- kept -->

> quoted
> lines

1) one
2) two


Last \\* line with &amp; and [a link][ref]

[ref]: https://example.com

~~~js
const a_b = 1
~~~
`
  it("keeps every other block exactly as it was in the file", () => {
    const editor = mount(file)
    typeAfter(editor, "Title", "s")
    expect(reopens(editor)).toBe(file.replace("Title\n=====\n", "# Titles\n"))
    editor.commands.undo()
    expect(documentEditorMarkdown(editor)).toBe(file)
  })

  it("keeps the blocks around removed, moved and added ones", () => {
    const editor = mount("* a\n* b\n\nOne\n\nTwo\n***\n+ c\n")
    const from = textPosition(editor, "One") - 1
    editor.commands.deleteRange({ from, to: from + 5 })
    expect(reopens(editor)).toBe("* a\n* b\n\nTwo\n***\n+ c\n")
    editor.commands.insertContentAt(0, "<p>New</p>")
    expect(reopens(editor)).toBe("New\n\n* a\n* b\n\nTwo\n***\n+ c\n")
  })

  it.each([
    ["One", "<!-- a -->\n\nOne!\n\n<!-- b -->\n\nTwo\n<!-- c -->\n"],
    ["Two", "<!-- a -->\nOne\n\n<!-- b -->\n\nTwo!\n\n<!-- c -->\n"],
  ])("keeps comments when the block %s next to them changes", (text, saved) => {
    const file = "<!-- a -->\nOne\n\n<!-- b -->\n\nTwo\n<!-- c -->\n"
    const editor = mount(file)
    typeAfter(editor, text, "!")
    expect(reopens(editor)).toBe(saved)
  })

  it("keeps every comment when all the text around them changes", () => {
    const editor = mount("One\n\n<!-- b -->\n\nTwo\n\n<!-- c")
    typeAfter(editor, "One", "!")
    typeAfter(editor, "Two", "!")
    expect(reopens(editor)).toBe("One!\n\nTwo!\n\n<!-- b -->\n\n<!-- c")
    editor.commands.setContent("<p>New</p>")
    expect(reopens(editor)).toBe("New\n\n<!-- b -->\n\n<!-- c")
  })

  it("does not let an open fence take in text added after it", () => {
    const editor = mount("Intro\n\n```\ncode")
    editor.commands.insertContentAt(
      editor.state.doc.content.size,
      "<p>After</p>"
    )
    expect(reopens(editor)).toBe("Intro\n\n```\ncode\n```\n\nAfter")
  })

  it("does not let a list take in indented code that moves next to it", () => {
    const editor = mount("- item\n\nBetween\n\n    code")
    const from = textPosition(editor, "Between") - 1
    editor.commands.deleteRange({ from, to: from + 9 })
    reopens(editor)
  })

  it("saves an edited table as Markdown rows", () => {
    const editor = mount(
      "| Name | Value | |\n| :--- | ---: | :---: |\n| a_b | `x\\|y` | |\n| **c** | [d](https://e.co) | z |"
    )
    typeAfter(editor, "a_b", "c")
    expect(reopens(editor)).toBe(
      "| Name | Value |  |\n| :--- | ---: | :---: |\n| a_bc | `x\\|y` |  |\n| **c** | [d](https://e.co) | z |"
    )
  })

  it.each([
    ["*", "| *cell |"],
    ["<b>", "| \\<b>cell |"],
    ["5 > 3 ", "| 5 > 3 cell |"],
  ])("keeps table rows when a cell holds a literal %s", (literal, row) => {
    const editor = mount("| Name |\n| --- |\n| cell |")
    editor.view.dispatch(
      editor.state.tr.insertText(literal, textPosition(editor, "cell"))
    )
    expect(reopens(editor)).toBe(`| Name |\n| --- |\n${row}`)
  })

  const prices = "| Item | Price |\n| --- | ---: |\n| Tea | 3 |\n| Milk | 12 |"
  const press = (editor: Editor, key: string) =>
    editor.view.someProp("handleKeyDown", (handle) =>
      handle(editor.view, new KeyboardEvent("keydown", { key }))
    )
  const putCursorAfter = (editor: Editor, text: string) =>
    editor.commands.setTextSelection(textPosition(editor, text) + text.length)

  it("aligns a row added with Tab like the rows above it", () => {
    const editor = mount(prices)
    putCursorAfter(editor, "12")
    press(editor, "Tab")
    editor.commands.insertContent("Bread")
    press(editor, "Tab")
    editor.commands.insertContent("4")
    expect(reopens(editor)).toBe(`${prices}\n| Bread | 4 |`)
    while (editor.can().undo()) editor.commands.undo()
    expect(documentEditorMarkdown(editor)).toBe(prices)
    while (editor.can().redo()) editor.commands.redo()
    expect(reopens(editor)).toBe(`${prices}\n| Bread | 4 |`)
  })

  it.each([
    ["Price", "| Item | Price |\n| --- | ---: |\n|  |  |\n| Tea | 3 |"],
    ["3", "| Item | Price |\n| --- | ---: |\n| Tea | 3 |\n|  |  |"],
  ])("aligns a row inserted below %s", (text, saved) => {
    const editor = mount(prices)
    putCursorAfter(editor, text)
    editor.commands.addRowAfter()
    expect(reopens(editor)).toBe(`${saved}\n| Milk | 12 |`)
  })

  it("aligns the rows that pasted cells add to a table", () => {
    const editor = mount(prices)
    putCursorAfter(editor, "Milk")
    editor.view.pasteHTML(
      "<table><tr><td>Oats</td><td>5</td></tr><tr><td>Rice</td><td>6</td></tr></table>",
      new Event("paste") as ClipboardEvent
    )
    expect(reopens(editor)).toBe(
      "| Item | Price |\n| --- | ---: |\n| Tea | 3 |\n| Oats | 5 |\n| Rice | 6 |"
    )
  })

  it("keeps an aligned table as Markdown when a column is added or removed", () => {
    const editor = mount(prices)
    putCursorAfter(editor, "Tea")
    editor.commands.addColumnAfter()
    expect(reopens(editor)).toBe(
      "| Item |  | Price |\n| --- | --- | ---: |\n| Tea |  | 3 |\n| Milk |  | 12 |"
    )
    editor.commands.deleteColumn()
    reopens(editor)
  })

  it.each([
    ["Return", ["Enter"], "Green", "Tea<br>Green"],
    ["Return twice", ["Enter", "Enter"], "Green", "Tea<br><br>Green"],
    ["Return and nothing more", ["Enter"], "", "Tea<br>"],
    ["Return before a dash", ["Enter"], "- a", "Tea<br>\\- a"],
    ["Return before a space", ["Enter"], " hot", "Tea<br> hot"],
    ["Return before a tag", ["Enter"], "<br> | b", "Tea<br>\\<br> \\| b"],
  ])("keeps a table as Markdown after %s in a cell", (_, keys, text, cell) => {
    const editor = mount(prices)
    putCursorAfter(editor, "Tea")
    for (const key of keys) press(editor, key)
    if (text) editor.view.dispatch(editor.state.tr.insertText(text))
    const saved = documentEditorMarkdown(editor)
    expect(saved).toBe(prices.replace("Tea", cell))
    const reopened = mount(saved)
    const lines = (from: Editor) =>
      from.state.doc.textBetween(0, from.state.doc.content.size, "\n", "\n")
    expect(lines(reopened)).toBe(lines(editor))
    typeAfter(reopened, "Milk", "!")
    expect(reopens(reopened)).toBe(saved.replace("Milk", "Milk!"))
  })

  it("keeps a line break typed inside bold text in a cell", () => {
    const editor = mount("| A |\n| --- |\n| **bold** |")
    editor.commands.setTextSelection(textPosition(editor, "bold") + 2)
    editor.commands.setHardBreak()
    expect(documentEditorMarkdown(editor)).toBe(
      "| A |\n| --- |\n| **bo**<br>**ld** |"
    )
  })

  it("writes a table saved as HTML as Markdown only once it is edited", () => {
    const html =
      '<table style=""><tbody><tr><th><p>Item</p></th><th style="text-align: right;"><p>Price</p></th></tr><tr><td><p>Tea</p><p>Green</p></td><td style="text-align: right;"><p>3</p></td></tr></tbody></table>'
    const editor = mount(`${html}\n\nEnd`)
    typeAfter(editor, "End", "!")
    expect(reopens(editor)).toBe(`${html}\n\nEnd!`)
    typeAfter(editor, "Green", "!")
    expect(documentEditorMarkdown(editor)).toBe(
      "| Item | Price |\n| --- | ---: |\n| Tea<br>Green! | 3 |\n\nEnd!"
    )
  })

  it("keeps the alignment of a single cell", () => {
    const editor = mount(prices)
    putCursorAfter(editor, "Tea")
    editor.commands.setTextAlign("center")
    expect(documentEditorMarkdown(editor)).toMatch(/center[^>]*>Tea</)
    editor.commands.setTextAlign("left")
    expect(documentEditorMarkdown(editor)).toBe(prices)
  })

  it("shows line breaks in the cells of a Markdown table", () => {
    const file = "| A |\n| --- |\n| one<br>**two<br/>three** and `<br>` |"
    const editor = mount(file)
    expect(editor.view.dom.querySelectorAll("td br")).toHaveLength(2)
    expect(editor.view.dom.querySelector("td code")?.textContent).toBe("<br>")
    typeAfter(editor, "A", "!")
    expect(documentEditorMarkdown(editor)).toBe(
      "| A! |\n| --- |\n| one<br>**two**<br>**three** and `<br>` |"
    )
  })

  it("keeps a list inside a table cell", () => {
    const editor = mount(prices)
    putCursorAfter(editor, "Tea")
    editor.commands.toggleBulletList()
    expect(reopens(editor)).toMatch(/<table.*<ul>/s)
  })

  it("keeps a table safe when a cell holds a backslash before a pipe", () => {
    const editor = mount("| Name |\n| --- |\n| cell |")
    editor.view.dispatch(
      editor.state.tr.insertText("\\|", textPosition(editor, "cell"))
    )
    expect(reopens(editor)).toContain("<table")
  })

  it.each([
    "dear <first name>, a < b",
    "5 > 3 and 2 * 3 * 4",
    "[ ] todo, see [1]",
    "~5 min, snake_ or _x",
    "C:\\Users\\me",
    "a ` tick",
    "Tom & Jerry, AT&T",
    "non\u00a0breaking",
  ])("saves %j as typed", (text) => {
    const editor = mount("Q")
    editor.view.dispatch(editor.state.tr.insertText(text, 1, 2))
    expect(reopens(editor)).toBe(text)
  })

  it.each([
    ["# x", "\\# x"],
    ["1. x", "1\\. x"],
    ["- x", "\\- x"],
    ["**x**", "\\*\\*x\\*\\*"],
    ["<b>x</b>", "\\<b>x\\</b>"],
    ["&copy; x", "\\&copy; x"],
  ])("saves literal %j with a backslash, not as HTML", (text, saved) => {
    const editor = mount("Q")
    editor.view.dispatch(editor.state.tr.insertText(text, 1, 2))
    expect(reopens(editor)).toBe(saved)
  })

  it("keeps lists and quotes free of HTML when an item holds a <", () => {
    const editor = mount("* one\n* two\n\n1) first\nnext\n\n> quoted")
    typeAfter(editor, "one", " < two")
    typeAfter(editor, "first", " <name>")
    typeAfter(editor, "quoted", " <name>")
    expect(reopens(editor)).toBe(
      "* one < two\n* two\n\n1) first <name>\nnext\n\n> quoted <name>"
    )
  })

  it("keeps the marker of each nested list", () => {
    const file = "* one\n  - sub\n* two\n  + sub\n* three\n  1) sub"
    const editor = mount(file)
    typeAfter(editor, "one", " <")
    expect(reopens(editor)).toBe(file.replace("one", "one <"))
  })

  it("keeps an indented line below an edited one as it was", () => {
    const editor = mount("one\n  \\*two\\*\nthree")
    typeAfter(editor, "one", "!")
    expect(reopens(editor)).toBe("one!\n  \\*two\\*\nthree")
  })

  const textFile =
    "line one\nline two\n    indented four\n<your name>\n1) first\n2 * 3 * 4 = 24\n\nName\tQty  \nTom &amp; Jerry\nuse \\*x\\*\n"
  it("shows every line of a text file on its own row", () => {
    const editor = mount(textFile)
    const rows: string[] = []
    editor.state.doc.descendants((node) => {
      if (node.isTextblock)
        rows.push(node.textBetween(0, node.content.size, "", "\n"))
    })
    expect(rows.join("\n").split("\n")).toEqual([
      "line one",
      "line two",
      "    indented four",
      "<your name>",
      "first",
      "2 * 3 * 4 = 24",
      "Name\tQty",
      "Tom & Jerry",
      "use *x*",
    ])
  })

  it.each(["line one", "line two", "indented four", "your name>", "first"])(
    "changes only the edited line, %j",
    (line) => {
      const editor = mount(textFile)
      typeAfter(editor, line, " <x y>")
      expect(reopens(editor)).toBe(textFile.replace(line, `${line} <x y>`))
    }
  )

  it("puts a line typed between two others on a line of its own", () => {
    const editor = mount("milk\neggs\n\nbread")
    editor.commands.setTextSelection(textPosition(editor, "milk") + 4)
    editor.commands.splitBlock()
    editor.commands.insertContent("2 < 3")
    expect(reopens(editor)).toBe("milk\n2 < 3\neggs\n\nbread")
  })

  it("keeps formatting that goes on over a line break", () => {
    const editor = mount("**bold\nstill** &amp; plain\nlast")
    expect(editor.getHTML()).toBe(
      "<p><strong>bold</strong></p><p><strong>still</strong> &amp; plain</p><p>last</p>"
    )
  })

  it("does not join lines that would format each other", () => {
    const editor = mount("a `b\nc\nd")
    typeAfter(editor, "d", "` &amp;")
    reopens(editor)
  })

  it.each(["<b>q</b> <name>", "<b>q</b> a<b then"])(
    "shows text that only looks like a tag beside real ones: %j",
    (markdown) => {
      const editor = mount(markdown)
      expect(editor.state.doc.textContent).toBe(markdown.replace(/<\/?b>/g, ""))
      typeAfter(editor, "q", "!")
      reopens(editor)
    }
  )

  it("reopens emphasis that starts and ends with a space", () => {
    const editor = mount("Text")
    editor.commands.setContent("<p>a<em> b </em>c<strong> d </strong>e</p>")
    reopens(editor)
  })
})
