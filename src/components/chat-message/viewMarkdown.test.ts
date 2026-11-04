import { marked } from "marked"
import { describe, expect, it } from "vitest"
import served from "./served-views.json"
import { escapeMarkdownCell, viewToMarkdownTable } from "./viewMarkdown"
import { ViewSchema, type ViewValue } from "./viewProtocol"

const views = (served as unknown[]).map((raw) => ViewSchema.parse(raw))
const servedTable = views.find((v) => v.type === "table")!

const table = (columns: string[], rows: string[][]): ViewValue => ({
  kind: "view",
  version: 1,
  type: "table",
  table: { columns, rows },
  words: "",
})

/** Parse the Markdown back with a GFM parser and read the cells it sees. */
function parseTable(markdown: string): {
  header: string[]
  align: (string | null)[]
  rows: string[][]
} {
  const token = marked.lexer(markdown, { gfm: true })[0]
  if (token?.type !== "table") throw new Error(`not a table: ${token?.type}`)
  return {
    header: token.header.map((cell: { text: string }) => cell.text),
    align: token.align as (string | null)[],
    rows: token.rows.map((row: { text: string }[]) =>
      row.map((cell) => cell.text)
    ),
  }
}

describe("viewToMarkdownTable", () => {
  it("writes the served table with its numeric column right-aligned", () => {
    expect(viewToMarkdownTable(servedTable)).toBe(
      [
        "| Flight | Departs | Price |",
        "| --- | --- | ---: |",
        "| TP 1351 | 7:05 AM | $214 |",
        "| FR 8342 | 9:40 AM | $96 |",
        "| U2 7621 | 1:15 PM | $131 |",
      ].join("\n")
    )
  })

  it("escapes pipes so a GFM parser keeps each cell whole", () => {
    const md = viewToMarkdownTable(
      table(
        ["Expr", "Means"],
        [
          ["a | b", "either"],
          ["x || y", "or"],
        ]
      )
    )!
    expect(md).toContain("| a \\| b | either |")
    const parsed = parseTable(md)
    // The parser reads the escaped pipe back as the cell's own text.
    expect(parsed.rows).toEqual([
      ["a | b", "either"],
      ["x || y", "or"],
    ])
    expect(parsed.rows.every((row) => row.length === 2)).toBe(true)
  })

  it("does not let a trailing backslash swallow the cell separator", () => {
    const md = viewToMarkdownTable(table(["Path", "Kind"], [["C:\\", "dir"]]))!
    expect(md).toContain("| C:\\\\ | dir |")
    expect(parseTable(md).rows[0]).toHaveLength(2)
    expect(marked.parse(md, { async: false })).toContain("<td>C:\\</td>")
  })

  it("keeps empty cells and pads short rows to the header width", () => {
    const md = viewToMarkdownTable(
      table(["A", "B", "C"], [["1", "", "3"], ["only"]])
    )!
    expect(md.split("\n").slice(2)).toEqual(["| 1 |  | 3 |", "| only |  |  |"])
    expect(parseTable(md).rows).toEqual([
      ["1", "", "3"],
      ["only", "", ""],
    ])
  })

  it("copies unicode as written and turns line breaks into <br>", () => {
    const md = viewToMarkdownTable(
      table(
        ["都市", "天気"],
        [
          ["東京 🌸", "晴れ\n☀️"],
          ["Zürich", "—"],
        ]
      )
    )!
    expect(md).toContain("| 東京 🌸 | 晴れ<br>☀️ |")
    expect(md.split("\n")).toHaveLength(4)
    expect(parseTable(md).header).toEqual(["都市", "天気"])
  })

  it("aligns as the card does: end for numeric columns, start otherwise", () => {
    const md = viewToMarkdownTable(
      table(
        ["Year", "Revenue", "Note"],
        [
          ["2024", "1,200", "x"],
          ["2025", "45%", ""],
        ]
      )
    )!
    // The first column is a label column even when it is numeric.
    expect(parseTable(md).align).toEqual([null, "right", null])
  })

  it("writes a compare view with its row labels", () => {
    const compare = views.find((v) => v.type === "compare")!
    if (compare.type !== "compare") throw new Error("no compare")
    const parsed = parseTable(viewToMarkdownTable(compare)!)
    expect(parsed.header).toEqual(["", ...compare.compare.options])
    expect(parsed.rows.map((row) => row[0])).toEqual(
      compare.compare.rows.map((row) => row.label)
    )
  })

  it("offers nothing for views that are not tables", () => {
    for (const view of views) {
      if (view.type === "table" || view.type === "compare") continue
      expect(viewToMarkdownTable(view)).toBeNull()
    }
  })
})

describe("escapeMarkdownCell", () => {
  it("trims and escapes", () => {
    expect(escapeMarkdownCell("  a|b\\c\r\nd ")).toBe("a\\|b\\\\c<br>d")
  })
})
