import { describe, expect, it } from "vitest"
import { renderMarkdownBlocks } from "@/components/MarkdownRenderer"
import { literalTags } from "./literalTags"

/** What a person sees, and the elements it is drawn with. */
const draw = (markdown: string) => {
  const host = document.createElement("div")
  const blocks = renderMarkdownBlocks(literalTags(markdown))
  host.innerHTML = blocks
    .map((b) => (typeof b === "string" ? b : (b as { html: string }).html))
    .join("")
  return host
}
const seen = (markdown: string) =>
  (draw(markdown).textContent ?? "").replace(/\s+/g, " ").trim()

describe("literalTags", () => {
  it.each([
    ["R&D <plan>", "R&D <plan>"],
    ["**Title:** R&D <plan>", "Title: R&D <plan>"],
    ["<plan>", "<plan>"],
    ["Dear <Ada Lovelace>, hi", "Dear <Ada Lovelace>, hi"],
    [
      "Map<string> and <my-widget size=2>",
      "Map<string> and <my-widget size=2>",
    ],
    ["<plan>Gold</plan>", "<plan>Gold</plan>"],
    ["- a <title>\n- b <link>", "a <title> b <link>"],
    ["5 < 6 and 7 > 3", "5 < 6 and 7 > 3"],
  ])("shows %j as written", (markdown, text) => {
    expect(seen(markdown)).toBe(text)
  })

  it.each([
    "# Report\n\n| a | b |\n|---|---|\n| 1<br>2 | 3 |",
    "a <b>bold</b> word",
    '<div style="color:red">\n<p>Hello</p>\n</div>',
    "see <https://example.com> or <ada@example.com>",
    "[file](<my file.md>)",
    "See [file].\n\n[file]: <my file.md>",
    '# Links\n[a]: https://a.com\n[file]: <my file.md> "Title"\n\n[file]',
    "`Map<plan>` and ``a ` <plan>``",
    "```html\n<plan>\n```",
    "~~~\n<plan>\n~~~\nafter",
    "```\n<plan> in a cut off block",
    "text\n\n    <plan> indented\n\nmore",
    "    <plan>\n    <name>",
    "\\<plan>",
  ])("leaves %j alone", (markdown) => {
    expect(literalTags(markdown)).toBe(markdown)
  })

  it("still finds a placeholder after code", () => {
    expect(literalTags("```\n<a1>\n```\n<plan> `<b1>` <name>")).toBe(
      "```\n<a1>\n```\n&lt;plan> `<b1>` &lt;name>"
    )
    expect(literalTags("one ` tick <plan>")).toBe("one ` tick &lt;plan>")
  })

  it("doesn't count a tag in code as closing one in the text", () => {
    expect(seen("bold is <b>\n\n```html\n<b>x</b>\n```")).toContain(
      "bold is <b>"
    )
    expect(literalTags("a <b> then `</b>`")).toBe("a &lt;b> then `</b>`")
  })

  it("never lets a result run as HTML", () => {
    for (const attack of [
      "<script>alert(1)</script>",
      "<script>alert(1)",
      "<img src=x onerror=alert(1)>",
      '<plan onclick="alert(1)">x</plan>',
      '<b onmouseover="alert(1)">x</b> <plan>',
      '<iframe src="javascript:alert(1)"></iframe>',
      "<plan><img src=x onerror=alert(1)></plan>",
      '<a href="javascript:alert(1)">x</a>',
    ]) {
      const host = draw(attack)
      expect(host.querySelector("script, iframe, plan, img")).toBeNull()
      for (const el of host.querySelectorAll("*"))
        for (const { name, value } of el.attributes)
          expect(`${name}=${value}`).not.toMatch(/^on|javascript:/i)
    }
  })

  it("keeps words after a label that is not a link definition", () => {
    const words = "<first point>"
    for (const text of [
      `Key takeaways:\n[1]: ${words}`,
      `Key takeaways:\n[1]: one\n[2]: ${words}`,
      `[1]: ${words} and more`,
    ])
      expect(draw(text).textContent).toContain(words)
  })

  it("is quick on long text", () => {
    const start = performance.now()
    literalTags("<a ".repeat(20000))
    literalTags("` ".repeat(5000) + "<plan>")
    literalTags("    x\n".repeat(20000))
    literalTags("[a]: b\n".repeat(20000) + "<plan>")
    literalTags("[a]:" + " ".repeat(20000) + "<plan>")
    expect(performance.now() - start).toBeLessThan(2000)
  })
})
