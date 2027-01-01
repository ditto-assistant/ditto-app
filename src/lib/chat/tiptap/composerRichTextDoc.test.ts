import {
  canDrawSuggestionAfter,
  hasBlockMarkdownSyntax,
} from "./composerRichText"
import { Editor, type JSONContent } from "@tiptap/core"
import { Paragraph } from "@tiptap/extension-paragraph"
import { TextSelection } from "@tiptap/pm/state"
import StarterKit from "@tiptap/starter-kit"
import { afterEach, describe, expect, it } from "vitest"

import {
  convertCodeFenceOnEnter,
  exitCodeBlockOnClosingFence,
  exitCodeBlockOnTrailingBlankLines,
  indentCodeBlock,
  indentedNewlineInCodeBlock,
} from "./composerCodeBlock"
import {
  collapseShownMarkdownSource,
  ComposerMarkdownSourceExtension,
} from "./composerMarkdownSource"
import {
  buildDocJson,
  ComposerBlockExtensions,
  ComposerBoldExtension,
  ComposerCodeBlockExtension,
  ComposerCodeExtension,
  ComposerItalicExtension,
  ComposerListExtensions,
  ComposerStrikeExtension,
  ComposerTaskItemExtension,
  ComposerTaskListExtension,
  flatToMarkdown,
  flatToPm,
  indentListItem,
  markdownToFlat,
  pmToFlat,
  serializeEditorDoc,
  splitOrLiftListItem,
} from "./composerRichTextDoc"

const editors: Editor[] = []

function createTestEditor(markdown = ""): Editor {
  const element = document.createElement("div")
  document.body.appendChild(element)
  const editor = new Editor({
    element,
    extensions: [
      StarterKit.configure({
        blockquote: false,
        bulletList: false,
        codeBlock: false,
        heading: false,
        horizontalRule: false,
        listItem: false,
        link: false,
        orderedList: false,
        underline: false,
        dropcursor: false,
        gapcursor: false,
        trailingNode: false,
        code: false,
        listKeymap: false,
        italic: false,
        bold: false,
        strike: false,
        paragraph: false,
      }),
      Paragraph.extend({ selectable: false }),
      ComposerMarkdownSourceExtension,
      ComposerItalicExtension,
      ComposerBoldExtension,
      ComposerStrikeExtension,
      ComposerCodeExtension,
      ComposerCodeBlockExtension,
      ...ComposerBlockExtensions,
      ...ComposerListExtensions,
      ComposerTaskListExtension,
      ComposerTaskItemExtension,
    ],
    content: buildDocJson(markdown, {
      styling: true,
      underscoreEmphasis: false,
    }) as JSONContent,
  })
  editors.push(editor)
  return editor
}

afterEach(() => {
  while (editors.length > 0) {
    const ed = editors.pop()!
    const host = ed.view.dom.parentElement
    ed.destroy()
    host?.remove()
  }
})

describe("composerRichTextDoc", () => {
  it("round-trips headings, inline marks, lists, tasks, quotes, rules, and code blocks", () => {
    const md = [
      "# Project Plan",
      "Ship **bold**, *italic*, ~~old~~, and `code`.",
      "> Important quote",
      "",
      "- First item",
      "  - Nested item",
      "1. Step one",
      "2. Step two",
      "- [ ] Pending task",
      "- [x] Completed task",
      "---",
      "```ts",
      "const x = 1",
      "```",
    ].join("\n")

    const editor = createTestEditor(md)
    const dom = editor.view.dom
    expect(dom.querySelector("h1")?.textContent).toBe("Project Plan")
    expect(dom.querySelector("strong")?.textContent).toBe("bold")
    expect(dom.querySelector("em")?.textContent).toBe("italic")
    expect(dom.querySelector("s")?.textContent).toBe("old")
    expect(dom.querySelector("p code")?.textContent).toBe("code")
    expect(dom.querySelector("blockquote")?.textContent).toContain(
      "Important quote"
    )
    expect(
      dom.querySelectorAll("ul:not([data-type='taskList']) li").length
    ).toBe(2)
    expect(dom.querySelectorAll("ol li").length).toBe(2)
    expect(dom.querySelectorAll("li[data-checked]").length).toBe(2)
    expect(dom.querySelector("hr")).not.toBeNull()
    expect(dom.querySelector("pre code")?.textContent).toBe("const x = 1")

    const serialized = serializeEditorDoc(editor.state.doc).value
    expect(serialized).toContain("# Project Plan")
    expect(serialized).toContain("**bold**")
    expect(serialized).toContain("*italic*")
    expect(serialized).toContain("~~old~~")
    expect(serialized).toContain("`code`")
    expect(serialized).toContain("> Important quote")
    expect(serialized).toContain("- First item")
    expect(serialized).toContain("  - Nested item")
    expect(serialized).toContain("1. Step one")
    expect(serialized).toContain("2. Step two")
    expect(serialized).toContain("- [ ] Pending task")
    expect(serialized).toContain("- [x] Completed task")
    expect(serialized).toContain("---")
    expect(serialized).toContain("```ts\nconst x = 1\n```")
  })

  it("splits and lifts bullet, ordered, and task lists and supports Tab/Shift+Tab nesting", () => {
    const editor = createTestEditor("1. First\n2. Second")
    // Place caret at end of "First"
    const map = serializeEditorDoc(editor.state.doc)
    const pmEndOfFirst = flatToPm(map, markdownToFlat(map, "1. First".length))
    editor.view.dispatch(
      editor.state.tr.setSelection(
        TextSelection.create(editor.state.doc, pmEndOfFirst)
      )
    )
    expect(splitOrLiftListItem(editor, collapseShownMarkdownSource)).toBe(true)
    editor.commands.insertContent("Middle")
    expect(serializeEditorDoc(editor.state.doc).value).toBe(
      "1. First\n2. Middle\n3. Second"
    )

    // Indent "Middle" via Tab
    expect(indentListItem(editor, "in")).toBe(true)
    const nestedMd = serializeEditorDoc(editor.state.doc).value
    expect(nestedMd).toContain("  1. Middle")

    // Outdent back via Shift+Tab
    expect(indentListItem(editor, "out")).toBe(true)
    expect(serializeEditorDoc(editor.state.doc).value).toBe(
      "1. First\n2. Middle\n3. Second"
    )
  })

  it("converts opening code fences on Enter, auto-indents, indents with Tab, and exits on closing fence or trailing blank lines", () => {
    const editor = createTestEditor("")
    editor.commands.insertContent("```ts")
    expect(
      convertCodeFenceOnEnter(editor.state, (tr) => editor.view.dispatch(tr))
    ).toBe(true)
    expect(editor.view.dom.querySelector("pre code")).not.toBeNull()

    editor.commands.insertContent("  const a = 1")
    expect(
      indentedNewlineInCodeBlock(editor.state, (tr) => editor.view.dispatch(tr))
    ).toBe(true)
    editor.commands.insertContent("const b = 2")
    expect(
      indentCodeBlock(editor.state, "out", (tr) => editor.view.dispatch(tr))
    ).toBe(true)
    expect(serializeEditorDoc(editor.state.doc).value).toContain(
      "```ts\n  const a = 1\nconst b = 2\n```"
    )

    // Exit on closing fence
    editor.commands.insertContent("\n```")
    expect(
      exitCodeBlockOnClosingFence(editor.state, (tr) =>
        editor.view.dispatch(tr)
      )
    ).toBe(true)
    expect(editor.state.selection.$from.parent.type.name).toBe("paragraph")

    // Exit on trailing blank lines
    const editor2 = createTestEditor("```js\nhello()\n\n")
    const codeEnd = editor2.state.doc.content.size - 1
    editor2.view.dispatch(
      editor2.state.tr.setSelection(
        TextSelection.create(editor2.state.doc, codeEnd)
      )
    )
    expect(exitCodeBlockOnTrailingBlankLines(editor2.view)).toBe(true)
    expect(editor2.state.selection.$from.parent.type.name).toBe("paragraph")
  })

  it("does not split a closed code block on an interior fence-shaped line and strips trailing CR on blank-line exit", () => {
    const editor = createTestEditor("```ts\nline1\n```\nline2\n```")
    // Place caret right after the interior "```" line (before "\nline2")
    const text = editor.state.doc.firstChild!.textContent
    const interiorEnd = text.indexOf("```") + 3
    editor.view.dispatch(
      editor.state.tr.setSelection(
        TextSelection.create(editor.state.doc, 1 + interiorEnd)
      )
    )
    expect(
      exitCodeBlockOnClosingFence(editor.state, (tr) =>
        editor.view.dispatch(tr)
      )
    ).toBe(false)
    expect(editor.state.selection.$from.parent.type.name).toBe("codeBlock")

    // Trailing CRLF blank line inside code block strips the entire trailing run including \r
    const editor2 = createTestEditor("```js\nabc\r\n\n\r")
    const codeEnd = editor2.state.doc.content.size - 1
    editor2.view.dispatch(
      editor2.state.tr.setSelection(
        TextSelection.create(editor2.state.doc, codeEnd)
      )
    )
    expect(exitCodeBlockOnTrailingBlankLines(editor2.view)).toBe(true)
    expect(editor2.state.doc.firstChild?.textContent).toBe("abc")
  })

  it("serializes and round-trips inline code containing backticks with a longer delimiter", () => {
    for (const [input, expectedText] of [
      ["``a`b``", "a`b"],
      ["`a``b`", "a``b"],
    ] as const) {
      const editor = createTestEditor(input)
      expect(editor.view.dom.querySelector("code")?.textContent).toBe(
        expectedText
      )
      const serialized = serializeEditorDoc(editor.state.doc).value
      const reparsed = createTestEditor(serialized)
      expect(reparsed.view.dom.querySelector("code")?.textContent).toBe(
        expectedText
      )
      expect(serializeEditorDoc(reparsed.state.doc).value).toBe(serialized)
    }
  })

  it("reveals inline markdown markers when the caret enters styled text and collapses them when it leaves", () => {
    const editor = createTestEditor("Hello **world** end")
    // Initially caret is at start (outside **world**): rendered cleanly without ** delimiters
    expect(editor.view.dom.querySelector("strong")?.textContent).toBe("world")
    expect(editor.view.dom.textContent).toBe("Hello world end")

    // Move caret into "world"
    const map = serializeEditorDoc(editor.state.doc)
    const insideWorld = flatToPm(map, markdownToFlat(map, "Hello **wo".length))
    editor.view.dispatch(
      editor.state.tr.setSelection(
        TextSelection.create(editor.state.doc, insideWorld)
      )
    )
    expect(
      editor.view.dom.querySelectorAll(".composer-rich-marker").length
    ).toBe(2)
    expect(editor.view.dom.textContent).toBe("Hello **world** end")

    // Move caret back to start of line -> collapses back to clean bold
    editor.view.dispatch(
      editor.state.tr.setSelection(TextSelection.create(editor.state.doc, 1))
    )
    expect(
      editor.view.dom.querySelectorAll(".composer-rich-marker").length
    ).toBe(0)
    expect(editor.view.dom.textContent).toBe("Hello world end")
    expect(serializeEditorDoc(editor.state.doc).value).toBe(
      "Hello **world** end"
    )
  })

  it("maps markdown offsets to ProseMirror positions and back", () => {
    const editor = createTestEditor("- alpha\n- beta")
    const map = serializeEditorDoc(editor.state.doc)
    const offset = "- alpha\n- be".length
    const pm = flatToPm(map, markdownToFlat(map, offset))
    expect(flatToMarkdown(map, pmToFlat(map, pm))).toBe(offset)
  })

  it("draws suggestions after plain text and lists only", () => {
    for (const text of ["plain", "- a\n- b", "1. a\n2. b", "- [ ] task"])
      expect(canDrawSuggestionAfter(text)).toBe(true)
    for (const text of ["# Heading", "- a\n> quote", "---", "```ts\nx"])
      expect(canDrawSuggestionAfter(text)).toBe(false)
  })

  it("detects block markdown syntax for composer card expansion", () => {
    expect(hasBlockMarkdownSyntax("plain message")).toBe(false)
    expect(hasBlockMarkdownSyntax("# Heading")).toBe(true)
    expect(hasBlockMarkdownSyntax("- bullet")).toBe(true)
    expect(hasBlockMarkdownSyntax("1. ordered")).toBe(true)
    expect(hasBlockMarkdownSyntax("- [ ] task")).toBe(true)
    expect(hasBlockMarkdownSyntax("> quote")).toBe(true)
    expect(hasBlockMarkdownSyntax("---")).toBe(true)
    expect(hasBlockMarkdownSyntax("```ts")).toBe(true)
  })
})
