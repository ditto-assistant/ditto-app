// A reply streams in token by token, so its tail is often half-written
// markdown: "**Day tw", "`npm ins", "[the guide](https://exa". Parsed as-is,
// those flash raw asterisks, backticks and bracket soup until the closing
// token arrives. `closeStreamingMarkdown` closes what is still open in the
// tail so the partial text renders the way it will once complete.
//
// It only touches the last paragraph, never text inside a code fence, and is
// meant for streaming sources: a finished message renders exactly as written.

const FENCE = /^ {0,3}(`{3,}|~{3,})/

/** Close an unterminated fenced code block so the rest is not swallowed raw. */
function openFence(lines: string[]): string | null {
  let open: string | null = null
  for (const line of lines) {
    const match = FENCE.exec(line)
    if (!match) continue
    const marker = match[1]
    if (open === null) open = marker
    else if (marker[0] === open[0] && marker.length >= open.length) open = null
  }
  return open
}

/** Count unescaped occurrences of `token` outside inline code spans. */
function countOutsideCode(text: string, token: string): number {
  let count = 0
  let inCode = false
  for (let i = 0; i < text.length; i++) {
    if (text[i] === "\\") {
      i++
      continue
    }
    if (text[i] === "`") {
      inCode = !inCode
      continue
    }
    if (!inCode && text.startsWith(token, i)) {
      count++
      i += token.length - 1
    }
  }
  return count
}

function countBackticks(text: string): number {
  let count = 0
  for (let i = 0; i < text.length; i++) {
    if (text[i] === "\\") i++
    else if (text[i] === "`") count++
  }
  return count
}

/** Drop a trailing link/image whose URL is still arriving, keeping its text. */
function trimPartialLink(tail: string): string {
  // "[label](https://partial" → "label"; "![alt](partial" → ""
  const partialUrl = /(!?)\[([^\]\n]*)\]\([^)\s]*$/.exec(tail)
  if (partialUrl) {
    const keep = partialUrl[1] ? "" : partialUrl[2]
    return tail.slice(0, partialUrl.index) + keep
  }
  // "[label" with no closing bracket yet → "label"
  const partialLabel = /(!?)\[([^\]\n]*)$/.exec(tail)
  if (partialLabel) {
    // "steeped[^" is a footnote's number still arriving, not a link's text.
    if (/^\^\S*$/.test(partialLabel[2]))
      return tail.slice(0, partialLabel.index)
    const keep = partialLabel[1] ? "" : partialLabel[2]
    return tail.slice(0, partialLabel.index) + keep
  }
  return tail
}

// GFM needs only one dash per delimiter cell: "| :-- | -: |" is a table.
const DELIMITER_CELL = /^\s*:?-+:?\s*$/

function tableCells(line: string): string[] {
  return line.trim().replace(/^\|/, "").replace(/\|$/, "").split("|")
}

/**
 * A table renders only once its delimiter row is complete; until then its
 * header arrives as raw pipes. Hold the table back until it can render.
 * After its first body row, the row still being written is held back too, so
 * a long table renders once per row rather than once per streamed token.
 */
function holdPartialTable(tail: string): string {
  const lines = tail.split("\n")
  let start = lines.length
  while (start > 0 && lines[start - 1].trimStart().startsWith("|")) start--
  const table = lines.slice(start)
  if (table.length === 0) return tail
  const header = tableCells(table[0])
  const delimiter = table[1] === undefined ? [] : tableCells(table[1])
  const complete =
    table.length >= 2 &&
    // The delimiter is done once a row follows it.
    table.length >= 3 &&
    delimiter.length === header.length &&
    delimiter.every((cell) => DELIMITER_CELL.test(cell))
  if (!complete) return lines.slice(0, start).join("\n").replace(/\s+$/, "")
  // The last line has no newline after it yet, so its row is still arriving.
  return table.length >= 4 ? lines.slice(0, -1).join("\n") : tail
}

export function closeStreamingMarkdown(source: string): string {
  if (!source) return source
  const lines = source.split("\n")
  const fence = openFence(lines)
  if (fence !== null) return `${source}\n${fence}`

  const lastBreak = source.lastIndexOf("\n\n")
  const head = lastBreak === -1 ? "" : source.slice(0, lastBreak + 2)
  let tail = lastBreak === -1 ? source : source.slice(lastBreak + 2)

  tail = holdPartialTable(tail)
  // A list marker with no item text yet ("2.") would draw an empty bullet.
  tail = tail.replace(/\n\s*(?:\d+[.)]|[-*+])\s*$/, "")
  tail = trimPartialLink(tail)
  // A footnote with no text yet ("[^1]:") would draw an empty note, and before
  // its colon arrives, a reference on a line of its own.
  tail = tail.replace(/(^|\n) {0,3}\[\^[^\]\s]+\]:?[ \t]*$/, "$1")

  // A lone trailing marker with nothing after it is a token still arriving.
  tail = tail.replace(/(\*{1,3}|_{1,3}|~{1,2}|`+)$/, (marker, _m, offset) =>
    offset === 0 || /\s/.test(tail[offset - 1] ?? "") ? "" : marker
  )

  let suffix = ""
  if (countBackticks(tail) % 2 === 1) suffix = "`"
  else {
    if (countOutsideCode(tail, "~~") % 2 === 1) suffix = "~~" + suffix
    const bold = countOutsideCode(tail, "**")
    if (bold % 2 === 1) suffix = "**" + suffix
    // Single asterisks that are not part of "**" and not list bullets.
    const singles = countOutsideCode(
      tail.replace(/\*\*/g, "").replace(/^\s*\* /gm, ""),
      "*"
    )
    if (singles % 2 === 1) suffix = "*" + suffix
  }
  // Emphasis cannot close after trailing whitespace; close against the text.
  if (suffix) tail = tail.replace(/\s+$/, "")
  return head + tail + suffix
}
