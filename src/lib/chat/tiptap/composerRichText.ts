import { opensTypedEmphasis } from "@/lib/typedMarkdown"

export type RichTextMark = "bold" | "italic" | "strike" | "code"

export interface RichTextSpan {
  text: string
  marks: RichTextMark[]
}

export const RICH_TEXT_DELIMITERS: Record<RichTextMark, string> = {
  bold: "**",
  italic: "*",
  strike: "~~",
  code: "`",
}

/** A run of `text` from `start` to `end` that parses with `marks`. */
interface SourcePiece {
  start: number
  end: number
  marks: RichTextMark[]
}

function sameMarks(
  left: readonly RichTextMark[],
  right: readonly RichTextMark[]
): boolean {
  return (
    left.length === right.length &&
    left.every((mark, index) => mark === right[index])
  )
}

// Consume Markdown tilde runs separately so a lone `~` can stay in a URL or path.
const PATH_TOKEN = /~{2,}|((?:[\p{L}\p{N}_/.:@%+=&?#-]|~(?!~))+)/gu
const FILE_EXTENSION = /^\.[a-z][a-z0-9]*(?::\d+){0,2}$/i
// `_yes_/_no_`: each side of a slash is its own emphasis span, so the word is not a path.
const EMPHASIS_ALTERNATIVES = /^_[^/]+_(?:\/_[^/]+_)+$/
// Word characters in any script; callers pass two code units so a letter outside the BMP matches whole.
const WORD_CHARACTER_BEFORE = /[\p{L}\p{M}\p{N}_]$/u
const WORD_CHARACTER_AFTER = /^[\p{L}\p{M}\p{N}_]/u

/**
 * Starts of underscore runs that belong to a URL, path, or filename, not to emphasis.
 * A run ending the token stays a delimiter so emphasis wrapped around the token still closes.
 */
function literalUnderscoreRuns(text: string): Set<number> {
  const literal = new Set<number>()
  if (!text.includes("_")) return literal
  for (const match of text.matchAll(PATH_TOKEN)) {
    const token = match[1]
    if (!token) continue
    let bodyEnd = token.length
    while (bodyEnd > 0 && ".:?".includes(token[bodyEnd - 1]!)) bodyEnd -= 1
    if (EMPHASIS_ALTERNATIVES.test(token.slice(0, bodyEnd))) continue
    while (bodyEnd > 0 && token[bodyEnd - 1] === "_") bodyEnd -= 1
    const body = token.slice(0, bodyEnd)
    const isPath = body.includes("/")
      ? /^~?\/|[.:]/.test(body)
      : FILE_EXTENSION.test(body.slice(body.lastIndexOf(".")))
    if (!isPath) continue
    let closesInside = false
    let start = body.indexOf("_")
    while (start !== -1) {
      let end = start
      while (body[end] === "_") end += 1
      if (start > 0) {
        literal.add(match.index + start)
        closesInside ||= !WORD_CHARACTER_AFTER.test(body.slice(end, end + 2))
      }
      start = body.indexOf("_", end)
    }
    if (
      body[0] === "_" &&
      (closesInside || (bodyEnd === token.length && body.includes("_", 1)))
    )
      literal.add(match.index)
  }
  return literal
}

// Pieces keep source offsets, so callers can map parsed text back onto the
// characters it came from; parsing only drops delimiters.
function parseInlineMarkdownPieces(
  text: string,
  underscores = true
): SourcePiece[] {
  const literalRuns = underscores
    ? literalUnderscoreRuns(text)
    : new Set<number>()
  const root: SourcePiece[] = []
  const stack: {
    delimiter: string
    mark: RichTextMark
    start: number
    pieces: SourcePiece[]
  }[] = []
  const push = (start: number, end: number, marks: RichTextMark[] = []) => {
    if (end <= start) return
    const pieces = stack.at(-1)?.pieces ?? root
    const last = pieces.at(-1)
    if (last?.end === start && sameMarks(last.marks, marks)) last.end = end
    else pieces.push({ start, end, marks })
  }
  let index = 0
  while (index < text.length) {
    const char = text[index]!
    if (char === "\\") {
      push(index, Math.min(index + 2, text.length))
      index += 2
      continue
    }
    if (char === "`") {
      const run = text.slice(index).match(/^`+/)![0]
      let close = -1
      let searchFrom = index + run.length
      let checkedThrough = searchFrom
      while (searchFrom < text.length) {
        const candidate = text.indexOf("`", searchFrom)
        if (candidate === -1) break
        if (text.slice(checkedThrough, candidate).includes("\n")) break
        let candidateEnd = candidate
        while (text[candidateEnd] === "`") candidateEnd += 1
        if (candidateEnd - candidate === run.length) {
          close = candidate
          break
        }
        searchFrom = candidateEnd
        checkedThrough = candidateEnd
      }
      if (close > index + run.length) {
        push(index + run.length, close, ["code"])
        index = close + run.length
      } else {
        push(index, index + run.length)
        index += run.length
      }
      continue
    }
    if (char !== "*" && (char !== "_" || !underscores) && char !== "~") {
      push(index, index + 1)
      index += 1
      continue
    }
    let end = index
    while (text[end] === char) end += 1
    if (literalRuns.has(index)) {
      push(index, end)
      index = end
      continue
    }
    const before = text[index - 1] ?? ""
    const after = text[end] ?? ""
    const wordAfter = WORD_CHARACTER_AFTER.test(text.slice(end, end + 2))
    const wordBefore = WORD_CHARACTER_BEFORE.test(
      text.slice(Math.max(0, index - 2), index)
    )
    const canClose =
      before !== "" && !/\s/.test(before) && (char !== "_" || !wordAfter)
    let canOpen =
      after !== "" &&
      !/\s/.test(after) &&
      (char === "_"
        ? !wordBefore
        : opensTypedEmphasis(text.slice(Math.max(0, index - 2), index)))
    while (index < end) {
      const top = stack.at(-1)
      const opensNestedBold =
        top?.mark === "italic" &&
        end - index === 2 &&
        canOpen &&
        !canClose &&
        (char === "*" || char === "_") &&
        !stack.some((frame) => frame.mark === "bold")
      if (
        !opensNestedBold &&
        canClose &&
        top &&
        text.startsWith(top.delimiter, index) &&
        index + top.delimiter.length <= end
      ) {
        stack.pop()
        for (const piece of top.pieces)
          push(piece.start, piece.end, [top.mark, ...piece.marks])
        index += top.delimiter.length
        // What is left of the run follows styled text, not a word: `**a***b*`.
        if (char !== "_") canOpen = after !== "" && !/\s/.test(after)
      } else if (canOpen && (char !== "~" || end - index >= 2)) {
        const length = char === "~" || end - index >= 2 ? 2 : 1
        const mark: RichTextMark =
          char === "~" ? "strike" : length === 2 ? "bold" : "italic"
        if (stack.some((frame) => frame.mark === mark)) {
          push(index, end)
          index = end
          continue
        }
        stack.push({
          delimiter: char.repeat(length),
          mark,
          start: index,
          pieces: [],
        })
        index += length
      } else {
        push(index, end)
        index = end
      }
    }
  }
  while (stack.length > 0) {
    const frame = stack.pop()!
    push(frame.start, frame.start + frame.delimiter.length)
    for (const piece of frame.pieces) push(piece.start, piece.end, piece.marks)
  }
  return root
}

/** With `underscores` off, `_` stays text, as in drafts the composer wrote with `*` emphasis. */
export function parseInlineMarkdown(
  text: string,
  underscores = true
): RichTextSpan[] {
  const spans: RichTextSpan[] = []
  for (const { start, end, marks } of parseInlineMarkdownPieces(
    text,
    underscores
  )) {
    const last = spans.at(-1)
    if (last && sameMarks(last.marks, marks)) {
      last.text += text.slice(start, end)
    } else {
      spans.push({ text: text.slice(start, end), marks })
    }
  }
  return spans
}

/** Marks text the composer shows as editable Markdown source while the caret is in it. */
export const MARKDOWN_SOURCE_MARK = "markdownSource"

/**
 * Marks for each UTF-16 unit of composer `text`, or null for a delimiter that parsing drops.
 * The composer writes emphasis with `*`, so `_` stays text.
 */
export function inlineMarkdownUnitMarks(
  text: string
): Array<RichTextMark[] | null> {
  const result: Array<RichTextMark[] | null> = Array.from(
    { length: text.length },
    () => null
  )
  for (const { start, end, marks } of parseInlineMarkdownPieces(text, false)) {
    result.fill(marks, start, end)
  }
  return result
}

/** CommonMark ordered markers allow at most nine digits. */
export function nextOrderedMarkerText(marker: string): string {
  const numberText = marker.slice(0, -1)
  const delimiter = marker.slice(-1)
  const next = String(Number.parseInt(numberText, 10) + 1).padStart(
    numberText.length,
    "0"
  )
  return `${next.length <= 9 ? next : numberText}${delimiter}`
}

/**
 * Whether an inline suggestion can be drawn after this draft. Plain text and
 * lists render at the suggestion's own text size. Headings, quotes, rules and
 * code blocks don't, so the grey text would not line up with them.
 */
export function canDrawSuggestionAfter(text: string): boolean {
  return !/(?:^|\n)[ \t]*(?:#{1,6} |> |```|~~~|---|___|\*\*\*)/.test(text)
}

/** Fast check for whether markdown text contains block structures that benefit from an expanded composer card. */
export function hasBlockMarkdownSyntax(text: string): boolean {
  if (!text) return false
  return /(?:^|\n)[ \t]*(?:[-*+] |\d+[.)] |#{1,6} |> |```|~~~|---|___|\*\*\*)/.test(
    text
  )
}
