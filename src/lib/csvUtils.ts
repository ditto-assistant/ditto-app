/**
 * Dependency-free RFC 4180 CSV parse/stringify.
 *
 * Parsing is lenient where real-world files disagree with the RFC: records may
 * be separated by CRLF, LF, or a lone CR; a quote appearing mid-field is kept
 * literally instead of erroring. The separator is read from the file, because
 * Excel saves semicolons wherever the comma is the decimal mark.
 */

export type CsvDelimiter = "," | ";" | "\t"

const DETECTION_ROWS = 100
const DETECTION_CHARS = 64 * 1024

/**
 * Find the separator a file uses. Comma is the default: another one is chosen
 * only when it splits the first row and more of the rows evenly than a comma
 * does, or as many when every comma could be a decimal mark (`Anna;1,5`).
 */
export function detectCsvDelimiter(content: string): CsvDelimiter {
  const text = detectionSample(content)
  let best: CsvDelimiter = ","
  let bestShare = evenRowShare(text, ",")
  for (const delimiter of [";", "\t"] as const) {
    if (!text.includes(delimiter)) continue
    const share = evenRowShare(text, delimiter)
    if (
      share > bestShare ||
      (share > 0 &&
        share === bestShare &&
        best === "," &&
        onlyDecimalCommas(text))
    ) {
      best = delimiter
      bestShare = share
    }
  }
  return best
}

/** The start of a large file, without the row the cut runs through. */
function detectionSample(content: string): string {
  if (content.length <= DETECTION_CHARS) return content
  const start = content.slice(0, DETECTION_CHARS)
  const lastBreak = Math.max(start.lastIndexOf("\n"), start.lastIndexOf("\r"))
  return lastBreak > 0 ? start.slice(0, lastBreak) : start
}

/**
 * Share of the first rows that have the most common column count, or 0 when
 * the separator doesn't split most rows. Separators other than a comma must
 * also split the first row, so prose with semicolons stays in one cell.
 */
function evenRowShare(text: string, delimiter: CsvDelimiter): number {
  const widths = parseCsv(text, delimiter, DETECTION_ROWS)
    .filter((row) => row.some((field) => field.trim() !== ""))
    .map((row) => row.length)
  if (widths.length === 0 || (delimiter !== "," && widths[0] === 1)) return 0
  const counts = new Map<number, number>()
  for (const width of widths) counts.set(width, (counts.get(width) ?? 0) + 1)
  const [width, count] = [...counts].reduce((a, b) => (b[1] > a[1] ? b : a))
  return width > 1 ? count / widths.length : 0
}

/** Ignores the header when there are more rows: `Amount, EUR;Name`. */
function onlyDecimalCommas(text: string): boolean {
  return !text
    .replace(/"[^"]*"/g, "")
    .replace(/^[^\r\n]*[\r\n]+(?=\S)/, "")
    .replace(/\d,(?=\d)/g, "")
    .includes(",")
}

export function parseCsv(
  text: string,
  delimiter: CsvDelimiter = detectCsvDelimiter(text),
  maxRows = Infinity
): string[][] {
  const rows: string[][] = []
  let row: string[] = []
  let field = ""
  let inQuotes = false
  let i = 0

  const pushField = () => {
    row.push(field)
    field = ""
  }
  const pushRow = () => {
    pushField()
    rows.push(row)
    row = []
  }

  while (i < text.length && rows.length < maxRows) {
    const char = text[i]
    if (inQuotes) {
      if (char === '"') {
        if (text[i + 1] === '"') {
          field += '"'
          i += 2
          continue
        }
        inQuotes = false
        i++
        continue
      }
      field += char
      i++
      continue
    }
    if (char === '"' && field === "") {
      inQuotes = true
      i++
      continue
    }
    if (char === delimiter) {
      pushField()
      i++
      continue
    }
    if (char === "\n") {
      pushRow()
      i++
      continue
    }
    if (char === "\r") {
      pushRow()
      i += text[i + 1] === "\n" ? 2 : 1
      continue
    }
    field += char
    i++
  }

  if (field !== "" || row.length > 0 || inQuotes) {
    pushRow()
  }
  return rows
}

export function stringifyCsv(
  rows: string[][],
  delimiter: CsvDelimiter = ","
): string {
  return rows
    .map((row) =>
      row.map((field) => encodeCsvField(field, delimiter)).join(delimiter)
    )
    .join("\n")
}

function encodeCsvField(value: string, delimiter: CsvDelimiter): string {
  if (/["\n\r]/.test(value) || value.includes(delimiter)) {
    return `"${value.replaceAll('"', '""')}"`
  }
  return value
}

/** Widest row length, so ragged CSVs still render a rectangular grid. */
export function csvColumnCount(rows: string[][]): number {
  return rows.reduce((max, row) => Math.max(max, row.length), 0)
}

/**
 * Unwrap CSV stored inside a single markdown code fence. The artifacts tool
 * wraps every document as a `.md` file, so agent-authored CSVs can arrive as
 * ```csv ... ``` bodies; anything that isn't one whole fence passes through.
 */
export function extractCsvBody(content: string): string {
  const fenceMatch = /^```[a-zA-Z0-9-]*\r?\n([\s\S]*?)\r?\n?```$/.exec(
    content.trim()
  )
  return fenceMatch ? fenceMatch[1] : content
}
