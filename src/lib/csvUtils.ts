/**
 * Dependency-free RFC 4180 CSV parse/stringify.
 *
 * Parsing is lenient where real-world files disagree with the RFC: records may
 * be separated by CRLF, LF, or a lone CR; a quote appearing mid-field is kept
 * literally instead of erroring.
 */

export function parseCsv(text: string): string[][] {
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

  while (i < text.length) {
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
    if (char === ",") {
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

export function stringifyCsv(rows: string[][]): string {
  return rows.map((row) => row.map(encodeCsvField).join(",")).join("\n")
}

function encodeCsvField(value: string): string {
  if (/[",\n\r]/.test(value)) {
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
