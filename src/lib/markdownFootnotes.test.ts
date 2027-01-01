import { marked } from "marked"
import { describe, expect, it } from "vitest"

import { renderMarkdownBlocks } from "@/components/MarkdownRenderer"
import { markdownSourceToPlainText } from "@/components/chat-message/MessageActions"
import { closeStreamingMarkdown } from "./streamingMarkdown"

const render = (source: string, { streaming = false, typed = false } = {}) => {
  const element = document.createElement("div")
  element.innerHTML = renderMarkdownBlocks(
    streaming ? closeStreamingMarkdown(source) : source,
    true,
    streaming,
    false,
    true,
    typed
  ).join("")
  return {
    element,
    text: element.textContent!,
    refs: [...element.querySelectorAll("sup.footnote-ref")].map(
      (ref) => ref.textContent
    ),
    notes: [
      ...element.querySelectorAll<HTMLLIElement>("ol.footnotes > li"),
    ].map((note) => `${note.value} ${note.textContent!.trim()}`),
  }
}

describe("footnotes", () => {
  it("draws a raised number and a numbered note at the end", () => {
    const { text, refs, notes } = render(
      "Steep it[^1] well.\n\n[^1]: Times are a **guide**."
    )
    expect(refs).toEqual(["1"])
    expect(notes).toEqual(["1 Times are a guide."])
    expect(text).not.toContain("[^")
  })

  it("numbers by first reference and moves notes written midway to the end", () => {
    const { element, refs, notes } = render(
      "One[^b] two[^A][^b].\n\n[^a]: Note a\n[^b]: Note b\n\nLast words."
    )
    expect(refs).toEqual(["1", "2, 1"])
    expect(notes).toEqual(["1 Note b", "2 Note a"])
    expect(element.lastElementChild).toHaveClass("footnotes")
  })

  it("keeps a note that is only a link, as a line rather than a card", () => {
    const { element, refs, notes } = render(
      "Source[^1].\n\n[^1]: https://example.com/tea"
    )
    expect(refs).toEqual(["1"])
    expect(notes).toHaveLength(1)
    expect(
      element.querySelector('.footnotes a[href="https://example.com/tea"]')
    ).not.toBeNull()
    expect(element.querySelector(".chat-link-preview-slot")).toBeNull()
  })

  it("reads notes right under a line, a list and inside a quote", () => {
    for (const body of [
      "Tea[^1].\n[^1]: Note",
      "- Tea[^1]\n[^1]: Note",
      "> Tea[^1]\n>\n> [^1]: Note",
    ]) {
      const { element, refs, notes } = render(body)
      expect(refs).toEqual(["1"])
      expect(notes).toEqual(["1 Note"])
      expect(element.textContent!.match(/Note/g)).toHaveLength(1)
    }
  })

  it("keeps a note's indented paragraphs and ends it at other text", () => {
    const { element, notes } = render(
      "Tea[^1].\n\n[^1]: First\n\n    Second\n\nAfter"
    )
    expect(notes[0]).toMatch(/^1 First\s+Second$/)
    expect(
      element.querySelector(":scope > p:nth-of-type(2)")
    ).toHaveTextContent("After")
  })

  it("keeps a note nothing refers to", () => {
    expect(render("Tea.\n\n[^1]: Note").notes).toEqual(["1 Note"])
  })

  it("leaves references without a note, patterns and code as written", () => {
    const { text, refs } = render(
      "Match [^a-z] and[^2], not `[^1]`.\n\n```\n[^1]: code\n```"
    )
    expect(refs).toEqual([])
    for (const part of ["[^a-z]", "[^2]", "[^1]", "[^1]: code"])
      expect(text).toContain(part)
  })

  it("renumbers a cached block when the notes around it change", () => {
    const line = "Same[^x] line."
    expect(render(`${line}\n\n[^x]: X`).refs).toEqual(["1"])
    expect(render(`First[^y].\n\n${line}\n\n[^x]: X\n\n[^y]: Y`).refs).toEqual([
      "1",
      "2",
    ])
    expect(render(line).text).toContain("[^x]")
  })

  it("never shows footnote source while a reply streams", () => {
    const source =
      "Steep[^1] it.\n\n| A | B |\n| - | - |\n| x[^2] | y |\n| z[^1] | w |\n\n[^1]: Times vary.\n[^2]: See https://example.com/tea"
    for (let end = 1; end <= source.length; end += 1) {
      const { text, notes } = render(source.slice(0, end), { streaming: true })
      expect(text, source.slice(0, end)).not.toMatch(/\[\^|\^\d/)
      for (const note of notes) expect(note).toMatch(/^\d \S/)
    }
    expect(render(source, { streaming: true }).element.innerHTML).toBe(
      render(source).element.innerHTML
    )
  })

  it("keeps footnotes a person typed as they typed them", () => {
    const source = "Steep it[^1]\n\n[^1]: Times vary"
    const { text, refs } = render(source, { typed: true })
    expect(refs).toEqual([])
    expect(text).toContain("it[^1]")
    expect(text).toContain("[^1]: Times vary")
  })

  it("leaves other readers of markdown, such as the editor, alone", () => {
    expect(marked.parse("Tea[^1].\n\n[^1]: A note")).toContain("[^1]: A note")
  })

  it("copies as plain text with numbers in brackets", () => {
    expect(
      markdownSourceToPlainText("Steep it[^t].\n\n[^t]: Times vary.")
    ).toBe("Steep it[1].\n\n[1] Times vary.")
  })
})
