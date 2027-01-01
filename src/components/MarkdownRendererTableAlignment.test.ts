import { readFileSync } from "node:fs"
import { resolve } from "node:path"
import { afterEach, describe, expect, it } from "vitest"
import { renderMarkdownBlocks } from "./MarkdownRenderer"

const styles = readFileSync(
  resolve("src/components/MarkdownRenderer.css"),
  "utf8"
)
// Only the chat table rules: jsdom can't parse everything in the full sheet.
const tableRules = (
  styles
    .replace(/\/\*[\s\S]*?\*\//g, "")
    .match(/[^{}]*:not\(\.markdown-table\)[^{}]*\{[^{}]*\}/g) ?? []
).join("\n")

const HEAD = "| Item | Mid | Amount | Note |\n| --- | :---: | ---: | :--- |\n"
const ROWS = ["| A | x | 5 | n |\n", "| B | y | 1000 | n |\n"]
const EXPECTED = ["left", "center", "right", "left"]

const alignments = (html: string) => {
  const style = document.createElement("style")
  style.textContent = tableRules
  document.head.append(style)
  const content = document.createElement("div")
  content.className = "markdown-content"
  content.innerHTML = html
  document.body.append(content)
  return Array.from(content.querySelectorAll("tr"), (row) =>
    Array.from(row.children, (cell) => getComputedStyle(cell).textAlign)
  )
}

describe("chat table column alignment", () => {
  afterEach(() => {
    document.head.querySelectorAll("style").forEach((node) => node.remove())
    document.body.replaceChildren()
  })

  it.each([
    ["a reply", false],
    ["a sent message", true],
  ])("follows the divider row in %s", (_name, typed) => {
    const html = renderMarkdownBlocks(
      HEAD + ROWS.join(""),
      false,
      false,
      false,
      false,
      typed
    ).join("")
    expect(alignments(html)).toEqual([EXPECTED, EXPECTED, EXPECTED])
  })

  it("follows it in rows that stream in later", () => {
    renderMarkdownBlocks(HEAD + ROWS[0], false, true)
    const html = renderMarkdownBlocks(HEAD + ROWS.join(""), false, true)
    expect(alignments(html.join(""))).toEqual([EXPECTED, EXPECTED, EXPECTED])
  })
})
