import { Editor } from "@tiptap/core"
import { Document } from "@tiptap/extension-document"
import { Paragraph } from "@tiptap/extension-paragraph"
import { Text } from "@tiptap/extension-text"
import { describe, expect, it } from "vitest"

import { renderMarkdownBlocks } from "@/components/MarkdownRenderer"
import { parseInlineMarkdown } from "@/lib/chat/tiptap/composerRichText"
import {
  buildDocJson,
  ComposerBoldExtension,
  ComposerItalicExtension,
  ComposerStrikeExtension,
} from "@/lib/chat/tiptap/composerRichTextDoc"

const sent = (text: string, typed = true) => {
  const element = document.createElement("div")
  element.innerHTML = renderMarkdownBlocks(
    text,
    true,
    false,
    false,
    true,
    typed
  ).join("")
  return element
}
const textOf = (node: unknown): string => {
  const { text = "", content = [] } = node as {
    text?: string
    content?: unknown[]
  }
  return text + content.map(textOf).join("")
}

describe("typed text in a sent message", () => {
  it.each([
    "2*3*4 = 24",
    "a*b*c",
    "2**3 and 4**5",
    "f(x)*g(y)*2",
    "2*(3+4)*5",
    "Rename __init__.py",
    "__init__",
    "_draft_ and __main__",
    "src/**/*.ts and lib/**/*.ts",
    "a~~b~~c",
    "~/a:~/b",
    "C:\\*.txt and C:\\_old",
    "2 * 3 * 4",
    "my_test_name.md",
    "Q1*, Q2*",
    "C:\\temp\\new",
  ])("shows and edits %s as typed", (text) => {
    expect(sent(text).textContent?.trim()).toBe(text)
    expect(sent(text).querySelector("em, strong, del")).toBeNull()
    expect(textOf(buildDocJson(text))).toBe(text)
  })

  it.each([
    ["this is **bold** text", "strong", "bold"],
    ["*slanted*, yes", "em", "slanted"],
    ["(*slanted*)", "em", "slanted"],
    ["**2*3*4**", "strong", "2*3*4"],
    ["~~gone~~", "del", "gone"],
    ["これは**重要**です", "strong", "重要"],
  ])("still styles %s", (text, tag, styled) => {
    expect(sent(text).querySelector(tag)?.textContent).toBe(styled)
  })

  // Each line as shown: a <br> or a new block starts one.
  const lines = (text: string) =>
    sent(text)
      .innerHTML.replace(/<br>|<\/p>/g, "\n")
      .replace(/<[^>]+>/g, "")
      .split("\n")
      .filter((line) => line.trim())

  it.each([
    "def add(a, b):\n    # sum two\n    return a + b",
    "def f():\n  # note\n  return 1",
    "    first\n  second\n\n    after a blank line",
    '{\n  "a": [\n    1\n  ]\n}',
    "a    b\n\tc",
  ])("keeps the indents of %j", (text) => {
    expect(lines(text)).toEqual(text.split("\n").filter(Boolean))
    expect(sent(text).querySelector("pre, h1")).toBeNull()
    for (const line of sent(text).children)
      expect(line.className).toBe("typed-text")
  })

  it("keeps lines under a list item apart", () => {
    const [item] = sent("- milk\n  two litres\n- eggs").querySelectorAll("li")
    expect(item?.innerHTML).toBe(
      '<span class="typed-text">milk<br>two litres</span>'
    )
  })

  it("shows a line of text over a rule, not a heading", () => {
    const element = sent("Total\n---\n# Real heading")
    expect(element.querySelector("hr")).not.toBeNull()
    expect(element.querySelector("h2")).toBeNull()
    expect(element.querySelector("h1")?.textContent).toBe("Real heading")
  })

  it("tells links to one site apart, only in typed text", () => {
    const text =
      "Compare https://example.com/plans/basic and https://example.com/plans/pro"
    const names = (typed: boolean) =>
      [...sent(text, typed).querySelectorAll("a")].map((a) => a.textContent)
    expect(names(true)).toEqual([
      "example.com/plans/basic",
      "example.com/plans/pro",
    ])
    expect(names(false)).toEqual(["example.com", "example.com"])
  })

  it("styles two styled words that touch", () => {
    const text = "**a***b*"
    const styled = (selector: string) =>
      sent(text).querySelector(selector)?.textContent
    expect([styled("strong"), styled("em")]).toEqual(["a", "b"])
    expect(parseInlineMarkdown(text)).toEqual([
      { text: "a", marks: ["bold"] },
      { text: "b", marks: ["italic"] },
    ])
  })

  it("keeps full Markdown for text nobody typed, also when cached", () => {
    expect(sent("_x_ and 2*3*4").querySelector("em")).toBeNull()
    expect(sent("_x_ and 2*3*4", false).querySelectorAll("em")).toHaveLength(2)
  })
})

describe("typing in the message box", () => {
  const type = (text: string) => {
    const editor = new Editor({
      extensions: [
        Document,
        Paragraph,
        Text,
        ComposerItalicExtension,
        ComposerBoldExtension,
        ComposerStrikeExtension,
      ],
    })
    for (const char of text) {
      const { from, to } = editor.state.selection
      const insert = () => editor.state.tr.insertText(char, from, to)
      const handled = editor.view.someProp("handleTextInput", (handle) =>
        handle(editor.view, from, to, char, insert)
      )
      if (!handled) editor.view.dispatch(insert())
    }
    const html = editor.getHTML()
    editor.destroy()
    return html
  }

  it.each([
    "2 * 3 * 4 = 24",
    "a ** b ** c",
    "a ~~ b ~~ c",
    "2*3*4",
    "x *y * z",
  ])("keeps %s as text", (text) => expect(type(text)).toBe(`<p>${text}</p>`))

  it("still styles marks that touch their text", () => {
    expect(type("a *b c* **d** ~~e~~ *f*")).toBe(
      "<p>a <em>b c</em> <strong>d</strong> <s>e</s> <em>f</em></p>"
    )
  })
})
