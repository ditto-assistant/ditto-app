import type { ComposerContextMention } from "@/lib/contextMentions"

export const LIST_INDENT = "  "
export const MAX_LIST_INDENT_DEPTH = 6

export type ListKind = "bullet" | "ordered"
export type MarkdownBlockKind =
  | "normal"
  | "bullet"
  | "ordered"
  | "heading"
  | "blockquote"

export interface ListLineInfo {
  kind: ListKind
  indent: string
  indentLevel: number
  /** Raw marker without trailing space: "-", "*", or "1." */
  marker: string
  /** Numeric value when kind === "ordered" */
  orderNumber?: number
  /** Full prefix including indent, marker, and the required space */
  prefix: string
  /** Text after the prefix on this line */
  content: string
  /** True when content contains only whitespace */
  isEmpty: boolean
  lineStart: number
  lineEnd: number
  contentStart: number
}

export interface MarkdownEditResult {
  value: string
  selectionStart: number
  selectionEnd: number
  action:
    | "continue-list"
    | "exit-list"
    | "indent-list"
    | "outdent-list"
    | "format-bold"
    | "format-italic"
    | "format-code"
    | "toggle-bullet-list"
    | "toggle-ordered-list"
}

export interface MarkdownEnterInput {
  value: string
  selectionStart: number
  selectionEnd: number
  shiftKey: boolean
  enterKeyBehavior: "send" | "newline"
  isMobile: boolean
}

export interface MarkdownTabInput {
  value: string
  selectionStart: number
  selectionEnd: number
  shiftKey: boolean
}

export interface MarkdownShortcutInput {
  value: string
  selectionStart: number
  selectionEnd: number
  key: string
  modKey: boolean
  shiftKey: boolean
  altKey: boolean
}

const BULLET_LINE_RE = /^([ \t]*)([-*]) (.*)$/
const ORDERED_LINE_RE = /^([ \t]*)(\d+)\. (.*)$/
const HEADING_LINE_RE = /^([ \t]*)(#{1,3}) (.*)$/
const BLOCKQUOTE_LINE_RE = /^([ \t]*)(>) (.*)$/

const MARKDOWN_QUICK_RE =
  /(?:^|\n)[ \t]*(?:[-*] |\d+\. |#{1,3} |> )|\*\*[^*\n]+\*\*|\*[^*\s][^*\n]*\*|(?<![\p{L}\p{N}_])_[^_\s][^_\n]*_(?![\p{L}\p{N}_])|`[^`\n]+`|~~[^~\n]+~~/u

const clamp = (value: number, min: number, max: number) =>
  Math.min(Math.max(value, min), max)

const indentLevelOf = (indent: string): number => {
  let spaces = 0
  for (const ch of indent) spaces += ch === "\t" ? 2 : 1
  return Math.floor(spaces / 2)
}

const lineBoundsAt = (
  value: string,
  pos: number
): { start: number; end: number } => {
  const clamped = clamp(pos, 0, value.length)
  const start = value.lastIndexOf("\n", clamped - 1) + 1
  const nextNl = value.indexOf("\n", clamped)
  const end = nextNl === -1 ? value.length : nextNl
  return { start, end }
}

/**
 * Parses a single line string for a bullet (`- ` / `* `) or ordered (`1. `)
 * list marker. Typing `-` alone without the trailing space returns null.
 */
export function parseListLineText(
  lineText: string,
  lineStart = 0
): ListLineInfo | null {
  const bullet = BULLET_LINE_RE.exec(lineText)
  if (bullet) {
    const indent = bullet[1]!
    const marker = bullet[2]!
    const content = bullet[3]!
    const prefix = `${indent}${marker} `
    return {
      kind: "bullet",
      indent,
      indentLevel: indentLevelOf(indent),
      marker,
      prefix,
      content,
      isEmpty: content.trim().length === 0,
      lineStart,
      lineEnd: lineStart + lineText.length,
      contentStart: lineStart + prefix.length,
    }
  }
  const ordered = ORDERED_LINE_RE.exec(lineText)
  if (ordered) {
    const indent = ordered[1]!
    const digits = ordered[2]!
    const content = ordered[3]!
    const marker = `${digits}.`
    const prefix = `${indent}${marker} `
    return {
      kind: "ordered",
      indent,
      indentLevel: indentLevelOf(indent),
      marker,
      orderNumber: Number.parseInt(digits, 10),
      prefix,
      content,
      isEmpty: content.trim().length === 0,
      lineStart,
      lineEnd: lineStart + lineText.length,
      contentStart: lineStart + prefix.length,
    }
  }
  return null
}

/** Parses the list item on the line containing `cursor`, if any. */
export function parseListLine(
  value: string,
  cursor: number
): ListLineInfo | null {
  const { start, end } = lineBoundsAt(value, cursor)
  return parseListLineText(value.slice(start, end), start)
}

/** Fast check for whether `text` contains any markdown syntax to style live. */
export function hasMarkdownSyntax(text: string): boolean {
  if (!text) return false
  return MARKDOWN_QUICK_RE.test(text)
}

/**
 * Renumbers contiguous sibling ordered-list items at `indent` starting at
 * `nextExpectedNumber` so inserting or removing an item keeps subsequent
 * numbering tidy. Deeper-indented nested list items between siblings are
 * skipped over rather than terminating the list.
 */
function renumberOrderedSiblings(
  textAfterInsert: string,
  indent: string,
  nextExpectedNumber: number
): string {
  if (!textAfterInsert.startsWith("\n")) return textAfterInsert
  const targetIndentLevel = indentLevelOf(indent)
  const lines = textAfterInsert.slice(1).split("\n")
  let expected = nextExpectedNumber
  let changed = false
  for (let i = 0; i < lines.length; i += 1) {
    const parsed = parseListLineText(lines[i]!)
    if (!parsed) break
    if (parsed.indentLevel > targetIndentLevel) continue
    if (parsed.kind !== "ordered" || parsed.indent !== indent) break
    if (parsed.orderNumber !== expected) {
      lines[i] = `${indent}${expected}. ${parsed.content}`
      changed = true
    }
    expected += 1
  }
  return changed ? `\n${lines.join("\n")}` : textAfterInsert
}

/**
 * Handles Enter / Shift+Enter inside bullet and numbered lists:
 * - Pressing Enter (with or without Shift) on an empty bullet/numbered item
 *   exits the list by clearing its marker without submitting.
 * - Pressing Shift+Enter (or Enter in newline/mobile mode) on a non-empty list
 *   item inserts a newline continuing the bullet or incrementing the number.
 * - Pressing plain Enter on a non-empty list item in desktop "send" mode
 *   returns null so the chat composer submits normally.
 */
export function handleMarkdownEnter(
  input: MarkdownEnterInput
): MarkdownEditResult | null {
  const { value, shiftKey, enterKeyBehavior, isMobile } = input
  const start = clamp(input.selectionStart, 0, value.length)
  const end = clamp(Math.max(input.selectionEnd, start), 0, value.length)
  const line = parseListLine(value, start)
  if (!line) return null

  const collapsed = start === end
  const wantsNewline = shiftKey || enterKeyBehavior === "newline" || isMobile

  // Empty bullet / numbered item: exit the list (never submit an empty bullet),
  // even when the collapsed caret sits inside the marker prefix. Clearing the
  // marker leaves the caret on an empty plain-text line so the user is truly
  // outside the list (removing the preceding newline would return the caret to
  // the previous list item). Because that empty line separates any following
  // ordered items into a new Markdown list, renumber them from 1.
  if (line.isEmpty && collapsed) {
    const suffix =
      line.kind === "ordered"
        ? renumberOrderedSiblings(value.slice(line.lineEnd), line.indent, 1)
        : value.slice(line.lineEnd)
    const nextValue = value.slice(0, line.lineStart) + suffix
    return {
      value: nextValue,
      selectionStart: line.lineStart,
      selectionEnd: line.lineStart,
      action: "exit-list",
    }
  }

  // Plain Enter on a non-empty list item in desktop "send" mode submits as usual.
  if (!wantsNewline) return null

  // A non-collapsed selection starting inside the list prefix replaces that
  // prefix rather than continuing the list with a generated marker.
  if (!collapsed && start < line.contentStart) {
    const nextValue = value.slice(0, start) + "\n" + value.slice(end)
    const caret = start + 1
    return {
      value: nextValue,
      selectionStart: caret,
      selectionEnd: caret,
      action: "continue-list",
    }
  }

  // Caret is before the list content (inside leading indent or marker): insert a
  // clean newline before the entire line so the marker is never split across lines.
  if (collapsed && start < line.contentStart) {
    const nextValue =
      value.slice(0, line.lineStart) + "\n" + value.slice(line.lineStart)
    return {
      value: nextValue,
      selectionStart: line.lineStart + 1,
      selectionEnd: line.lineStart + 1,
      action: "continue-list",
    }
  }

  const nextPrefix =
    line.kind === "ordered"
      ? `${line.indent}${(line.orderNumber ?? 1) + 1}. `
      : `${line.indent}${line.marker} `

  const before = value.slice(0, start)
  const after = value.slice(end)

  let trailing = after
  if (line.kind === "ordered") {
    const afterCurrentLineIdx = after.indexOf("\n")
    if (afterCurrentLineIdx !== -1) {
      const restOfCurrentLine = after.slice(0, afterCurrentLineIdx)
      const followingLines = renumberOrderedSiblings(
        after.slice(afterCurrentLineIdx),
        line.indent,
        (line.orderNumber ?? 1) + 2
      )
      trailing = restOfCurrentLine + followingLines
    }
  }

  const inserted = `\n${nextPrefix}`
  const nextValue = before + inserted + trailing
  const nextCaret = before.length + inserted.length
  return {
    value: nextValue,
    selectionStart: nextCaret,
    selectionEnd: nextCaret,
    action: "continue-list",
  }
}

/**
 * Handles Tab (indent) and Shift+Tab (outdent) on list items.
 * Returns null when no line in the selection is a list item so standard
 * keyboard focus navigation is preserved.
 */
export function handleMarkdownTab(
  input: MarkdownTabInput
): MarkdownEditResult | null {
  const { value, shiftKey } = input
  const start = clamp(input.selectionStart, 0, value.length)
  const end = clamp(Math.max(input.selectionEnd, start), 0, value.length)

  const firstBounds = lineBoundsAt(value, start)
  // If a multi-line selection ends at column 0 of the next line, don't indent
  // that untouched trailing line.
  const effectiveEndPos = end > start && value[end - 1] === "\n" ? end - 1 : end
  const lastBounds = lineBoundsAt(value, effectiveEndPos)

  const blockStart = firstBounds.start
  const blockEnd = lastBounds.end
  const selectedBlock = value.slice(blockStart, blockEnd)
  const lines = selectedBlock.split("\n")

  const hasAnyListLine = lines.some((line) => parseListLineText(line) !== null)
  if (!hasAnyListLine) return null

  let startDelta = 0
  let endDelta = 0
  let lineOffset = blockStart

  const updatedLines = lines.map((line, index) => {
    const lineStart = lineOffset
    const lineEnd = lineStart + line.length
    lineOffset = lineEnd + 1
    const affectsEnd = lineStart <= effectiveEndPos

    if (!shiftKey) {
      const parsed = parseListLineText(line)
      if (parsed && parsed.indentLevel >= MAX_LIST_INDENT_DEPTH) {
        return line
      }
      const nextLine = LIST_INDENT + line
      const added = LIST_INDENT.length
      if (index === 0) {
        startDelta += added
      }
      if (affectsEnd) {
        endDelta += added
      }
      return nextLine
    }

    // Shift+Tab: remove up to 2 leading spaces or 1 leading tab.
    let removed = 0
    if (line.startsWith("\t")) {
      removed = 1
    } else if (line.startsWith(LIST_INDENT)) {
      removed = LIST_INDENT.length
    } else if (line.startsWith(" ")) {
      removed = 1
    }

    if (removed === 0) return line

    if (index === 0) {
      startDelta -= Math.min(removed, Math.max(0, start - lineStart))
    }
    if (affectsEnd) {
      const endInsideThisLine = end <= lineEnd
      endDelta -= endInsideThisLine
        ? Math.min(removed, Math.max(0, end - lineStart))
        : removed
    }
    return line.slice(removed)
  })

  const nextValue =
    value.slice(0, blockStart) + updatedLines.join("\n") + value.slice(blockEnd)
  if (nextValue === value) return null
  const nextStart = clamp(start + startDelta, 0, nextValue.length)
  const nextEnd = clamp(
    Math.max(nextStart, end + endDelta),
    0,
    nextValue.length
  )

  return {
    value: nextValue,
    selectionStart: nextStart,
    selectionEnd: nextEnd,
    action: shiftKey ? "outdent-list" : "indent-list",
  }
}

const isWordChar = (ch: string | undefined): boolean =>
  !!ch && /[\p{L}\p{N}_]/u.test(ch)

/**
 * Checks whether `[start, end]` is wrapped directly outside by `delimiter`,
 * ensuring `*` (italic) does not misread `**` (bold) as italic.
 */
function hasOuterDelimiter(
  value: string,
  start: number,
  end: number,
  delimiter: string
): boolean {
  const len = delimiter.length
  if (start < len || end + len > value.length) return false
  if (
    value.slice(start - len, start) !== delimiter ||
    value.slice(end, end + len) !== delimiter
  ) {
    return false
  }
  if (delimiter === "*") {
    // Count consecutive '*' immediately before start and after end.
    // Odd count (1 or 3) means italic is active; even count (2) means bold only.
    let leftStars = 0
    for (let i = start - 1; i >= 0 && value[i] === "*"; i -= 1) leftStars += 1
    let rightStars = 0
    for (let i = end; i < value.length && value[i] === "*"; i += 1)
      rightStars += 1
    return leftStars % 2 === 1 && rightStars % 2 === 1
  }
  return true
}

function hasInnerDelimiter(selected: string, delimiter: string): boolean {
  const len = delimiter.length
  if (selected.length <= len * 2) return false
  if (!selected.startsWith(delimiter) || !selected.endsWith(delimiter)) {
    return false
  }
  const inner = selected.slice(len, selected.length - len)
  if (delimiter === "*") {
    let leftStars = 0
    while (leftStars < selected.length && selected[leftStars] === "*")
      leftStars += 1
    let rightStars = 0
    while (
      rightStars < selected.length &&
      selected[selected.length - 1 - rightStars] === "*"
    )
      rightStars += 1
    if (leftStars % 2 !== 1 || rightStars % 2 !== 1) return false
    // Strip any symmetric outer bold stars (e.g. ***word***) before verifying
    // no internal `*` spans exist inside the selected body.
    const core = selected.slice(leftStars, selected.length - rightStars)
    return core.length > 0 && !core.includes("*")
  }
  // Reject multi-span selections like "`a` and `b`" or "**a** x **b**" so
  // toggling never strips only the outer delimiters and corrupts the interior.
  return !inner.includes(delimiter)
}

function toggleInlineDelimiter(
  value: string,
  rawStart: number,
  rawEnd: number,
  delimiter: string,
  action: "format-bold" | "format-italic" | "format-code"
): MarkdownEditResult {
  const start = clamp(rawStart, 0, value.length)
  const end = clamp(Math.max(rawEnd, start), 0, value.length)
  const len = delimiter.length

  // Non-empty selection: unwrap or wrap while keeping the inner text selected.
  if (start < end) {
    const selected = value.slice(start, end)
    if (hasInnerDelimiter(selected, delimiter)) {
      const inner = selected.slice(len, selected.length - len)
      const nextValue = value.slice(0, start) + inner + value.slice(end)
      return {
        value: nextValue,
        selectionStart: start,
        selectionEnd: start + inner.length,
        action,
      }
    }
    if (hasOuterDelimiter(value, start, end, delimiter)) {
      const nextValue =
        value.slice(0, start - len) + selected + value.slice(end + len)
      return {
        value: nextValue,
        selectionStart: start - len,
        selectionEnd: end - len,
        action,
      }
    }
    const nextValue =
      value.slice(0, start) +
      delimiter +
      selected +
      delimiter +
      value.slice(end)
    return {
      value: nextValue,
      selectionStart: start + len,
      selectionEnd: end + len,
      action,
    }
  }

  // Collapsed caret right inside any empty inline delimiter pair (e.g. **|**,
  // *|*, `|`, ***|***): toggle it off when matching `delimiter`, or replace the
  // empty pair with `delimiter` instead of nesting/merging extra markers.
  const adjacentEmptyDelimiter = (["***", "**", "*", "`"] as const).find(
    (candidate) =>
      start >= candidate.length &&
      start + candidate.length <= value.length &&
      value.slice(start - candidate.length, start) === candidate &&
      value.slice(start, start + candidate.length) === candidate
  )
  if (adjacentEmptyDelimiter) {
    const existingLen = adjacentEmptyDelimiter.length
    const base = start - existingLen
    const stripped = value.slice(0, base) + value.slice(start + existingLen)
    if (adjacentEmptyDelimiter === delimiter) {
      return {
        value: stripped,
        selectionStart: base,
        selectionEnd: base,
        action,
      }
    }
    const nextValue =
      stripped.slice(0, base) + delimiter + delimiter + stripped.slice(base)
    return {
      value: nextValue,
      selectionStart: base + len,
      selectionEnd: base + len,
      action,
    }
  }

  // Collapsed caret inside a word: toggle formatting on that word.
  if (isWordChar(value[start - 1]) || isWordChar(value[start])) {
    let wordStart = start
    while (wordStart > 0 && isWordChar(value[wordStart - 1])) wordStart -= 1
    let wordEnd = start
    while (wordEnd < value.length && isWordChar(value[wordEnd])) wordEnd += 1

    if (hasOuterDelimiter(value, wordStart, wordEnd, delimiter)) {
      const word = value.slice(wordStart, wordEnd)
      const nextValue =
        value.slice(0, wordStart - len) + word + value.slice(wordEnd + len)
      const nextCaret = start - len
      return {
        value: nextValue,
        selectionStart: nextCaret,
        selectionEnd: nextCaret,
        action,
      }
    }

    const word = value.slice(wordStart, wordEnd)
    const nextValue =
      value.slice(0, wordStart) +
      delimiter +
      word +
      delimiter +
      value.slice(wordEnd)
    const nextCaret = start + len
    return {
      value: nextValue,
      selectionStart: nextCaret,
      selectionEnd: nextCaret,
      action,
    }
  }

  // Collapsed caret at whitespace/empty: insert paired delimiters with caret inside.
  const nextValue =
    value.slice(0, start) + delimiter + delimiter + value.slice(start)
  const nextCaret = start + len
  return {
    value: nextValue,
    selectionStart: nextCaret,
    selectionEnd: nextCaret,
    action,
  }
}

function toggleListShortcut(
  value: string,
  rawStart: number,
  rawEnd: number,
  kind: ListKind
): MarkdownEditResult {
  const start = clamp(rawStart, 0, value.length)
  const end = clamp(Math.max(rawEnd, start), 0, value.length)
  const firstBounds = lineBoundsAt(value, start)
  const effectiveEnd = end > start && value[end - 1] === "\n" ? end - 1 : end
  const lastBounds = lineBoundsAt(value, effectiveEnd)
  const blockStart = firstBounds.start
  const blockEnd = lastBounds.end
  const lines = value.slice(blockStart, blockEnd).split("\n")

  const nonBlankLines = lines.filter((line) => line.trim().length > 0)
  const allAlreadyKind =
    nonBlankLines.length > 0 &&
    nonBlankLines.every((line) => parseListLineText(line)?.kind === kind)

  let startDelta = 0
  let endDelta = 0
  let order = 1
  let lineOffset = blockStart

  const updated = lines.map((line, idx) => {
    const lineStart = lineOffset
    const lineEnd = lineStart + line.length
    lineOffset = lineEnd + 1
    if (lines.length > 1 && line.trim().length === 0) {
      return line
    }
    const parsed = parseListLineText(line)
    let nextLine: string
    if (allAlreadyKind && parsed) {
      nextLine = parsed.indent + parsed.content
    } else if (parsed) {
      const marker = kind === "bullet" ? "- " : `${order}. `
      order += 1
      nextLine = parsed.indent + marker + parsed.content
    } else {
      const leading = line.match(/^[ \t]*/)?.[0] ?? ""
      const rest = line.slice(leading.length)
      const marker = kind === "bullet" ? "- " : `${order}. `
      order += 1
      nextLine = leading + marker + rest
    }
    const diff = nextLine.length - line.length
    if (idx === 0) {
      startDelta +=
        diff < 0 ? -Math.min(-diff, Math.max(0, start - lineStart)) : diff
    }
    if (lineStart <= effectiveEnd) {
      const endInsideThisLine = end <= lineEnd
      endDelta +=
        diff < 0 && endInsideThisLine
          ? -Math.min(-diff, Math.max(0, end - lineStart))
          : diff
    }
    return nextLine
  })

  const nextValue =
    value.slice(0, blockStart) + updated.join("\n") + value.slice(blockEnd)
  const nextStart = clamp(start + startDelta, blockStart, nextValue.length)
  const nextEnd = clamp(
    Math.max(nextStart, end + endDelta),
    nextStart,
    nextValue.length
  )

  return {
    value: nextValue,
    selectionStart: nextStart,
    selectionEnd: nextEnd,
    action: kind === "bullet" ? "toggle-bullet-list" : "toggle-ordered-list",
  }
}

/**
 * Handles standard Obsidian / Notion markdown formatting keyboard shortcuts:
 * - Cmd/Ctrl+B: bold (`**...**`)
 * - Cmd/Ctrl+I: italic (`*...*`)
 * - Cmd/Ctrl+E or Cmd/Ctrl+`: inline code (`` `...` ``)
 * - Cmd/Ctrl+Shift+8: toggle bullet list (`- `)
 * - Cmd/Ctrl+Shift+7: toggle numbered list (`1. `)
 */
export function handleMarkdownFormatShortcut(
  input: MarkdownShortcutInput
): MarkdownEditResult | null {
  if (!input.modKey || input.altKey) return null
  const lower = input.key.toLowerCase()

  if (!input.shiftKey) {
    if (lower === "b") {
      return toggleInlineDelimiter(
        input.value,
        input.selectionStart,
        input.selectionEnd,
        "**",
        "format-bold"
      )
    }
    if (lower === "i") {
      return toggleInlineDelimiter(
        input.value,
        input.selectionStart,
        input.selectionEnd,
        "*",
        "format-italic"
      )
    }
    if (lower === "e" || input.key === "`") {
      return toggleInlineDelimiter(
        input.value,
        input.selectionStart,
        input.selectionEnd,
        "`",
        "format-code"
      )
    }
    return null
  }

  if (input.key === "8" || input.key === "*") {
    return toggleListShortcut(
      input.value,
      input.selectionStart,
      input.selectionEnd,
      "bullet"
    )
  }
  if (input.key === "7" || input.key === "&") {
    return toggleListShortcut(
      input.value,
      input.selectionStart,
      input.selectionEnd,
      "ordered"
    )
  }
  return null
}

// ============================================================================
// Incremental Line-Level Markdown + Mention Tokenizer
// ============================================================================

export type ComposerInlineToken =
  | { kind: "text"; key: string; text: string }
  | {
      kind: "mention"
      key: string
      text: string
      mention: ComposerContextMention
    }
  | {
      kind: "bullet-marker"
      key: string
      indent: string
      marker: string
      space: string
      depth: number
    }
  | {
      kind: "ordered-marker"
      key: string
      indent: string
      marker: string
      space: string
    }
  | {
      kind: "heading-marker"
      key: string
      indent: string
      marker: string
      space: string
      level: number
    }
  | {
      kind: "blockquote-marker"
      key: string
      indent: string
      marker: string
      space: string
    }
  | {
      kind: "code"
      key: string
      open: string
      content: string
      close: string
    }
  | {
      kind: "bold"
      key: string
      open: string
      content: string
      close: string
    }
  | {
      kind: "italic"
      key: string
      open: string
      content: string
      close: string
    }
  | {
      kind: "bold-italic"
      key: string
      open: string
      content: string
      close: string
    }
  | {
      kind: "strike"
      key: string
      open: string
      content: string
      close: string
    }

export interface ComposerDocumentLine {
  readonly id: number
  readonly text: string
  readonly blockKind: MarkdownBlockKind
  readonly tokens: readonly ComposerInlineToken[]
}

export interface IncrementalMarkdownDocument {
  readonly lines: readonly ComposerDocumentLine[]
  readonly mentionSignature: string
  /** Number of lines actually parsed in the latest reconciliation pass. */
  readonly parsedLineCount: number
  readonly nextLineId: number
}

const escapeRegExp = (value: string) =>
  value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")

const buildMentionMatcher = (
  mentions: readonly ComposerContextMention[]
): {
  byToken: Map<string, ComposerContextMention>
  matcher: RegExp | null
  signature: string
} => {
  const byToken = new Map<string, ComposerContextMention>()
  for (const mention of mentions) {
    if (mention.displayToken && !byToken.has(mention.displayToken)) {
      byToken.set(mention.displayToken, mention)
    }
  }
  if (byToken.size === 0) {
    return { byToken, matcher: null, signature: "" }
  }
  const sortedKeys = [...byToken.keys()].sort((a, b) => b.length - a.length)
  const matcher = new RegExp(sortedKeys.map(escapeRegExp).join("|"), "g")
  const signature = sortedKeys
    .map((token) => {
      const m = byToken.get(token)!
      return `${token}\0${m.mention.type}:${m.mention.id}\0${m.iconUrl ?? ""}\0${m.iconKind ?? ""}`
    })
    .join("\u0001")
  return { byToken, matcher, signature }
}

// Inline markdown matcher (runs only on non-mention slices of a single line).
// Order matters: inline code first, then bold+italic, bold, italic, strike.
const INLINE_MD_RE =
  /`([^`\n]+)`|\*\*\*([^*\n]+)\*\*\*|\*\*([^*\n]+)\*\*|~~([^~\n]+)~~|\*([^*\s](?:[^*\n]*?[^*\s])?)\*|(?<![\p{L}\p{N}_])_([^_\s](?:[^_\n]*?[^_\s])?)_(?![\p{L}\p{N}_])/gu

function tokenizeInlineMarkdownSlice(
  slice: string,
  out: ComposerInlineToken[],
  slotStart: number
): number {
  if (!slice) return slotStart
  let slot = slotStart
  let cursor = 0
  INLINE_MD_RE.lastIndex = 0
  let match: RegExpExecArray | null
  while ((match = INLINE_MD_RE.exec(slice)) !== null) {
    const idx = match.index
    if (idx > cursor) {
      out.push({
        kind: "text",
        key: `text:${slot}`,
        text: slice.slice(cursor, idx),
      })
      slot += 1
    }
    if (match[1] !== undefined) {
      out.push({
        kind: "code",
        key: `code:${slot}`,
        open: "`",
        content: match[1],
        close: "`",
      })
    } else if (match[2] !== undefined) {
      out.push({
        kind: "bold-italic",
        key: `bi:${slot}`,
        open: "***",
        content: match[2],
        close: "***",
      })
    } else if (match[3] !== undefined) {
      out.push({
        kind: "bold",
        key: `b:${slot}`,
        open: "**",
        content: match[3],
        close: "**",
      })
    } else if (match[4] !== undefined) {
      out.push({
        kind: "strike",
        key: `s:${slot}`,
        open: "~~",
        content: match[4],
        close: "~~",
      })
    } else if (match[5] !== undefined) {
      out.push({
        kind: "italic",
        key: `i:${slot}`,
        open: "*",
        content: match[5],
        close: "*",
      })
    } else if (match[6] !== undefined) {
      out.push({
        kind: "italic",
        key: `i:${slot}`,
        open: "_",
        content: match[6],
        close: "_",
      })
    }
    slot += 1
    cursor = idx + match[0].length
  }
  if (cursor < slice.length) {
    out.push({
      kind: "text",
      key: `text:${slot}`,
      text: slice.slice(cursor),
    })
    slot += 1
  }
  return slot
}

/**
 * Tokenizes a single line into optional block prefix token + inline mention and
 * markdown tokens. Mentions are matched before inline markdown so tokens like
 * `@my_repo` are never split by `_` or `*`.
 */
export function tokenizeMarkdownLine(
  line: string,
  byToken: ReadonlyMap<string, ComposerContextMention>,
  mentionMatcher: RegExp | null,
  enableMarkdown = true
): { blockKind: MarkdownBlockKind; tokens: ComposerInlineToken[] } {
  const tokens: ComposerInlineToken[] = []
  let body = line
  let blockKind: MarkdownBlockKind = "normal"

  if (enableMarkdown) {
    const bullet = BULLET_LINE_RE.exec(line)
    if (bullet) {
      blockKind = "bullet"
      const indent = bullet[1]!
      const marker = bullet[2]!
      body = bullet[3]!
      tokens.push({
        kind: "bullet-marker",
        key: "prefix:bullet",
        indent,
        marker,
        space: " ",
        depth: indentLevelOf(indent),
      })
    } else {
      const ordered = ORDERED_LINE_RE.exec(line)
      if (ordered) {
        blockKind = "ordered"
        const indent = ordered[1]!
        const marker = `${ordered[2]!}.`
        body = ordered[3]!
        tokens.push({
          kind: "ordered-marker",
          key: "prefix:ordered",
          indent,
          marker,
          space: " ",
        })
      } else {
        const heading = HEADING_LINE_RE.exec(line)
        if (heading) {
          blockKind = "heading"
          const indent = heading[1]!
          const marker = heading[2]!
          body = heading[3]!
          tokens.push({
            kind: "heading-marker",
            key: "prefix:heading",
            indent,
            marker,
            space: " ",
            level: marker.length,
          })
        } else {
          const quote = BLOCKQUOTE_LINE_RE.exec(line)
          if (quote) {
            blockKind = "blockquote"
            const indent = quote[1]!
            const marker = quote[2]!
            body = quote[3]!
            tokens.push({
              kind: "blockquote-marker",
              key: "prefix:blockquote",
              indent,
              marker,
              space: " ",
            })
          }
        }
      }
    }
  }

  if (!body) {
    return { blockKind, tokens }
  }

  const pushSlice = (slice: string, slotStart: number): number => {
    if (!slice) return slotStart
    if (!enableMarkdown) {
      tokens.push({ kind: "text", key: `text:${slotStart}`, text: slice })
      return slotStart + 1
    }
    return tokenizeInlineMarkdownSlice(slice, tokens, slotStart)
  }

  let slot = 0
  if (!mentionMatcher || byToken.size === 0) {
    pushSlice(body, slot)
    return { blockKind, tokens }
  }

  const seenMentions = new Map<string, number>()
  let cursor = 0
  mentionMatcher.lastIndex = 0
  let match: RegExpExecArray | null
  while ((match = mentionMatcher.exec(body)) !== null) {
    const index = match.index
    if (index > cursor) {
      slot = pushSlice(body.slice(cursor, index), slot)
    }
    const mention = byToken.get(match[0])!
    const identity = `${mention.mention.type}:${mention.mention.id}`
    const occurrence = seenMentions.get(identity) ?? 0
    seenMentions.set(identity, occurrence + 1)
    tokens.push({
      kind: "mention",
      key: `mention:${identity}:${occurrence}`,
      text: match[0],
      mention,
    })
    slot += 1
    cursor = index + match[0].length
  }
  if (cursor < body.length) {
    pushSlice(body.slice(cursor), slot)
  }
  return { blockKind, tokens }
}

/**
 * Incrementally updates the parsed markdown document by diffing common prefix
 * and suffix lines. On long messages, typing on a single line re-parses only
 * that single line and keeps identical object references + IDs for every
 * untouched line so Solid's keyed `<For>` does zero DOM work for them.
 */
export function reconcileMarkdownDocument(
  prev: IncrementalMarkdownDocument | null,
  message: string,
  mentions: readonly ComposerContextMention[],
  enableMarkdown = true
): IncrementalMarkdownDocument {
  const {
    byToken,
    matcher,
    signature: rawSignature,
  } = buildMentionMatcher(mentions)
  const signature = `${enableMarkdown ? "md:1" : "md:0"}\u0002${rawSignature}`
  const nextTexts = message.split("\n")

  if (!prev || prev.mentionSignature !== signature) {
    let nextId = prev?.nextLineId ?? 1
    const lines: ComposerDocumentLine[] = nextTexts.map((text, index) => {
      const existing = prev?.lines[index]
      const id = existing ? existing.id : nextId++
      const { blockKind, tokens } = tokenizeMarkdownLine(
        text,
        byToken,
        matcher,
        enableMarkdown
      )
      return { id, text, blockKind, tokens }
    })
    return {
      lines,
      mentionSignature: signature,
      parsedLineCount: nextTexts.length,
      nextLineId: nextId,
    }
  }

  const prevLines = prev.lines
  const prevLen = prevLines.length
  const nextLen = nextTexts.length
  const minLen = Math.min(prevLen, nextLen)

  // Common unchanged prefix lines.
  let prefix = 0
  while (prefix < minLen && prevLines[prefix]!.text === nextTexts[prefix]!) {
    prefix += 1
  }

  // Exact same document: return previous snapshot with zero work.
  if (prefix === prevLen && prefix === nextLen) {
    return {
      lines: prevLines,
      mentionSignature: signature,
      parsedLineCount: 0,
      nextLineId: prev.nextLineId,
    }
  }

  // Common unchanged suffix lines.
  let suffix = 0
  while (
    suffix < minLen - prefix &&
    prevLines[prevLen - 1 - suffix]!.text === nextTexts[nextLen - 1 - suffix]!
  ) {
    suffix += 1
  }

  const prevMiddleCount = prevLen - prefix - suffix
  const nextMiddleCount = nextLen - prefix - suffix
  let nextId = prev.nextLineId

  const result: ComposerDocumentLine[] = new Array(nextLen)
  for (let i = 0; i < prefix; i += 1) {
    result[i] = prevLines[i]!
  }

  for (let i = 0; i < nextMiddleCount; i += 1) {
    const text = nextTexts[prefix + i]!
    // Reuse the existing line's ID for in-place edits so the DOM node and any
    // mention chips/avatars on that line stay mounted.
    const id = i < prevMiddleCount ? prevLines[prefix + i]!.id : nextId++
    const { blockKind, tokens } = tokenizeMarkdownLine(
      text,
      byToken,
      matcher,
      enableMarkdown
    )
    result[prefix + i] = { id, text, blockKind, tokens }
  }

  for (let i = 0; i < suffix; i += 1) {
    result[nextLen - suffix + i] = prevLines[prevLen - suffix + i]!
  }

  return {
    lines: result,
    mentionSignature: signature,
    parsedLineCount: nextMiddleCount,
    nextLineId: nextId,
  }
}
