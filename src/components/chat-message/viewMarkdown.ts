import { isNumericColumn } from "@/a2ui/bridge/viewBridge"
import type { ViewValue } from "./viewProtocol"

type Align = "start" | "end"

/**
 * One table cell as GitHub-flavoured Markdown source.
 *
 * A pipe would end the cell, so it is escaped; a backslash is escaped first so
 * a cell that already ends in one cannot escape the pipe that follows it. A
 * line break would end the row, so it becomes `<br>`, which GFM renders inside
 * a cell. Everything else, unicode included, is copied as written.
 */
export function escapeMarkdownCell(cell: string): string {
  return cell
    .trim()
    .replace(/\\/g, "\\\\")
    .replace(/\|/g, "\\|")
    .replace(/\r\n?|\n/g, "<br>")
}

function markdownTable(
  header: string[],
  rows: string[][],
  align: Align[]
): string {
  const width = header.length
  const line = (cells: string[]) =>
    `| ${Array.from({ length: width }, (_, i) =>
      escapeMarkdownCell(cells[i] ?? "")
    ).join(" | ")} |`
  const rule = `| ${align.map((a) => (a === "end" ? "---:" : "---")).join(" | ")} |`
  return [line(header), rule, ...rows.map(line)].join("\n")
}

/**
 * The table a view card draws, as a GitHub-flavoured Markdown table, or null
 * for views that are not tables. Alignment follows the card: a numeric column
 * that the card right-aligns gets `---:`. Short rows are padded with empty
 * cells so every row has the header's width.
 */
export function viewToMarkdownTable(view: ViewValue): string | null {
  switch (view.type) {
    case "table": {
      const { columns, rows } = view.table
      return markdownTable(
        columns,
        rows,
        columns.map((_, i) =>
          i > 0 && isNumericColumn(rows, i) ? "end" : "start"
        )
      )
    }
    case "compare": {
      const { options, rows } = view.compare
      return markdownTable(
        ["", ...options],
        rows.map((row) => [row.label, ...row.cells]),
        ["start", ...options.map((): Align => "start")]
      )
    }
    default:
      return null
  }
}
