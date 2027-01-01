import { type Component, createEffect, For, Show, untrack } from "solid-js"
import DOMPurify from "dompurify"
import { marked, Renderer } from "marked"
import { msg, useT } from "@/i18n"
import {
  decodeEscapedSafeMarkdownHtml,
  isSafeImageSrc,
  isSafeLinkHref,
  renderDittoLinkButton,
  renderLinkText,
  renderSafeStyledHtml,
} from "@/components/MarkdownRenderer"
import { useArtifactViewer } from "@/hooks/useArtifactViewer"
import { useDesktopAppLink } from "@/hooks/useDesktopAppLink"
import { useMemoryViewer } from "@/hooks/useMemoryViewer"
import { useSubjectViewer } from "@/hooks/useSubjectViewer"
import { sanitizeEmailHtml } from "@/components/chat-message/emailHtml"
import { withoutOutsideLoads } from "@/lib/inertHtml"
import { parseDittoLink } from "@/lib/ditto-links"
import {
  externalImageLabel,
  isFirstPartyAutoLoadImageSrc,
} from "@/lib/trustedImageUrl"
import { cn } from "@/lib/utils"

import MarkdownEditorToolbar, {
  MarkdownEditorPopover,
} from "./MarkdownEditorToolbar"
import { createMarkdownEditorTools } from "./createMarkdownEditorTools"
import {
  escapeOtherHtmlTags,
  safeStyledHtmlCandidatePattern,
  sourceOnlyMarkdownPattern,
  unescapedSafeStyledHtmlTags,
} from "./markdownHtmlEscapes"
import {
  moveEditorTableCell,
  needsRichFormatting,
  normalizeNativeFontElements,
} from "./markdownEditorFormatting"

const escapeEditableHtml = (value: string) =>
  value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;")

const underlineOpenTag = "<" + "u>"
const underlineCloseTag = "<" + "/u>"
const inlineCaretBoundaryText = "\u200b"
export type ArtifactImageURLResolver = (href: string) => string | undefined
export type ArtifactImageURLLoader = (
  href: string
) => Promise<string | undefined>
export interface MarkdownWysiwygEditorMessages {
  toggleTask: string
  loadingImageArtifact: string
}
const defaultEditorMessages: MarkdownWysiwygEditorMessages = {
  toggleTask: "Toggle task",
  loadingImageArtifact: "Loading image artifact",
}
export const markdownEditorFocusClasses =
  "outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset"
const transparentImageDataURL =
  "data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///ywAAAAAAQABAAACAUwAOw=="
export const artifactImageSelector =
  'img[data-markdown-src^="ditto://artifact/" i], img[data-markdown-src^="ditto:artifact/" i]'

const nextUnescapedBacktick = (value: string, start: number) => {
  let candidate = value.indexOf("`", start)
  while (candidate !== -1) {
    let precedingSlashes = 0
    for (
      let index = candidate - 1;
      index >= 0 && value[index] === "\\";
      index -= 1
    ) {
      precedingSlashes += 1
    }
    if (precedingSlashes % 2 === 0) return candidate
    candidate = value.indexOf("`", candidate + 1)
  }
  return -1
}

const hasInlineCodeSpan = (value: string) => {
  let cursor = 0
  while (cursor < value.length) {
    const openingStart = nextUnescapedBacktick(value, cursor)
    if (openingStart === -1) return false
    let openingEnd = openingStart
    while (value[openingEnd] === "`") openingEnd += 1
    const delimiterLength = openingEnd - openingStart
    let searchAt = openingEnd

    while (searchAt < value.length) {
      const closingStart = nextUnescapedBacktick(value, searchAt)
      if (closingStart === -1) break
      let closingEnd = closingStart
      while (value[closingEnd] === "`") closingEnd += 1
      if (closingEnd - closingStart === delimiterLength) return true
      searchAt = closingEnd
    }
    cursor = openingEnd
  }
  return false
}

// Underscores only mark emphasis at the edge of a word; inside one, as in
// API_KEY, they are text. No lookbehind: older iOS versions cannot parse it.
const wordCharacter = "[\\p{L}\\p{N}]"
const underscoreContent = `(?=[^\\s_])((?:${wordCharacter}_+(?=${wordCharacter})|[^_\\n])+)`
const underscoreStrongPattern = new RegExp(
  `(^|[^\\p{L}\\p{N}])__${underscoreContent}__(?![\\p{L}\\p{N}])`,
  "gu"
)
const underscoreEmphasisPattern = new RegExp(
  `(^|[^\\p{L}\\p{N}_])_${underscoreContent}_(?![\\p{L}\\p{N}_])`,
  "gu"
)

const editableCellBreakHtml = '<br data-markdown-cell-break="">'

const inlineMarkdownToEditableHtml = (value: string, inTableCell = false) => {
  const protectedHtml: string[] = []
  let longestTokenPrefixRun = 0
  let currentTokenPrefixRun = 0
  for (const character of value) {
    if (character === "\uE000") {
      currentTokenPrefixRun += 1
      longestTokenPrefixRun = Math.max(
        longestTokenPrefixRun,
        currentTokenPrefixRun
      )
    } else {
      currentTokenPrefixRun = 0
    }
  }
  const tokenPrefix = "\uE000".repeat(longestTokenPrefixRun + 1)
  const protect = (html: string) => {
    const token = `${tokenPrefix}${protectedHtml.length}\uE001`
    protectedHtml.push(html)
    return token
  }

  // Extract markdown links before HTML-escaping so renderDittoLinkButton /
  // renderLinkText can re-parse inline markdown inside the link label
  // (e.g. **bold**). The rendered HTML is stashed in protectedHtml; the
  // placeholder survives the escape and inline-markdown passes below, then
  // we restore at the end. The original markdown source is preserved on
  // the anchor/button via data-markdown-link so editableElementToMarkdown
  // round-trips it exactly. contenteditable="false" makes the link atomic
  // inside the editor so the user can't accidentally split it mid-text.
  const protectedMarkdown = protectEscapedMarkdown(protectInlineCode(value))
  // Lists/headings can contain styled spans while retaining their Markdown
  // structure. Balance equal tags so nested font spans remain one safe atom.
  // Use one static allowlisted pattern (never interpolate a captured tag into
  // RegExp) so CodeQL js/regexp-injection stays clear while nested same-name
  // tags still close correctly.
  const inlineTagTokenSource =
    "<(\\/?)(span|mark|u|strong|b|em|i|s|del|strike)\\b[^>]*>"
  let styledMarkdown = ""
  let styledCursor = 0
  for (const opening of protectedMarkdown.matchAll(
    new RegExp(inlineTagTokenSource, "gi")
  )) {
    if (opening.index! < styledCursor) continue
    // Closings cannot start a styled atom.
    if (opening[1]) continue
    const tag = opening[2]!.toLowerCase()
    const tags = new RegExp(inlineTagTokenSource, "gi")
    tags.lastIndex = opening.index!
    let depth = 0
    for (
      let match = tags.exec(protectedMarkdown);
      match;
      match = tags.exec(protectedMarkdown)
    ) {
      if (match[2]!.toLowerCase() !== tag) continue
      depth += match[1] ? -1 : 1
      if (depth !== 0) continue
      styledMarkdown += protectedMarkdown.slice(styledCursor, opening.index!)
      styledMarkdown += protect(
        renderSafeStyledHtml(
          protectedMarkdown.slice(opening.index!, tags.lastIndex)
        )
      )
      styledCursor = tags.lastIndex
      break
    }
  }
  styledMarkdown += protectedMarkdown.slice(styledCursor)
  const preprocessed = styledMarkdown.replace(
    /\[([^\]\n]+)\]\(((?:[^()\s]|\([^()\s]*\))+)(?:\s+(?:"([^"\n]*)"|'([^'\n]*)'|\(([^()\n]*)\)))?\)/g,
    (
      match,
      text: string,
      href: string,
      doubleQuotedTitle: string | undefined,
      singleQuotedTitle: string | undefined,
      parenthesizedTitle: string | undefined,
      offset: number
    ) => {
      const title = doubleQuotedTitle ?? singleQuotedTitle ?? parenthesizedTitle
      const titleAttr =
        title === undefined ? "" : ` title="${escapeEditableHtml(title)}"`
      const dataMarkdown = `data-markdown-link="${escapeEditableHtml(match)}"`
      // The image prefix is a separate text node after parsing. Keep its
      // source identity so a typed ! before an ordinary link can be escaped.
      const dataImage =
        styledMarkdown[offset - 1] === "!" ? " data-markdown-image" : ""
      const dittoLink = parseDittoLink(href)
      if (dittoLink) {
        return protect(
          renderDittoLinkButton({
            kind: dittoLink.kind,
            id: dittoLink.id,
            agentId: dittoLink.agentId,
            text,
            extraAttributes: `contenteditable="false"${titleAttr} ${dataMarkdown}${dataImage}`,
          })
        )
      }
      if (!isSafeLinkHref(href)) {
        return protect(renderLinkText(text))
      }
      const renderedText = renderLinkText(text)
      const escapedHref = escapeEditableHtml(href)
      return protect(
        `<a href="${escapedHref}" target="_blank" rel="noopener noreferrer" contenteditable="false"${titleAttr} ${dataMarkdown}${dataImage}>${renderedText}</a>`
      )
    }
  )

  const escapedMarkdown = preprocessed

  function protectEscapedMarkdown(markdown: string) {
    const escapable = new Set("\\`*_[]{}()#+.!|<>~=-".split(""))
    let result = ""

    for (let index = 0; index < markdown.length; index += 1) {
      if (markdown[index] !== "\\") {
        result += markdown[index]
        continue
      }

      let runEnd = index
      while (markdown[runEnd] === "\\") runEnd += 1
      const slashCount = runEnd - index
      const escapedCharacter = markdown[runEnd]
      if (slashCount % 2 === 1 && escapable.has(escapedCharacter)) {
        result += "\\".repeat(slashCount - 1)
        result += protect(
          `<span data-markdown-escaped="${escapeEditableHtml(escapedCharacter)}">${escapeEditableHtml(escapedCharacter)}</span>`
        )
        index = runEnd
        continue
      }

      result += "\\".repeat(slashCount)
      index = runEnd - 1
    }

    return result
  }

  function protectInlineCode(markdown: string) {
    let result = ""
    let cursor = 0

    while (cursor < markdown.length) {
      const openingStart = nextUnescapedBacktick(markdown, cursor)
      if (openingStart === -1) {
        result += markdown.slice(cursor)
        break
      }
      result += markdown.slice(cursor, openingStart)

      let openingEnd = openingStart
      while (markdown[openingEnd] === "`") openingEnd += 1
      const delimiterLength = openingEnd - openingStart
      let searchAt = openingEnd
      let closingStart = -1
      let closingEnd = -1

      while (searchAt < markdown.length) {
        const nextRunStart = nextUnescapedBacktick(markdown, searchAt)
        if (nextRunStart === -1) break
        if (markdown.slice(openingEnd, nextRunStart).includes("\n")) break
        let nextRunEnd = nextRunStart
        while (markdown[nextRunEnd] === "`") nextRunEnd += 1
        if (nextRunEnd - nextRunStart === delimiterLength) {
          closingStart = nextRunStart
          closingEnd = nextRunEnd
          break
        }
        searchAt = nextRunEnd
      }

      if (closingStart === -1) {
        result += markdown.slice(openingStart, openingEnd)
        cursor = openingEnd
        continue
      }

      const code = markdown.slice(openingEnd, closingStart)
      result += protect(
        `<code data-markdown-code-delimiter="${delimiterLength}">${escapeEditableHtml(code)}</code>`
      )
      cursor = closingEnd
    }

    return result
  }

  const escaped = escapeEditableHtml(escapedMarkdown)
  // A Markdown table row is one line, so its line breaks are written as <br>.
  const html = (
    inTableCell
      ? escaped.replace(/&lt;br\s*\/?&gt;/gi, editableCellBreakHtml)
      : escaped
  )
    .replace(/&lt;u&gt;([^<\n]+)&lt;\/u&gt;/gi, (_, text: string) =>
      protect(`${underlineOpenTag}${text}${underlineCloseTag}`)
    )
    .replace(/\*\*(?!\s(?:[^*\n]*\s)?\*)([^*\n]+)\*\*/g, "<strong>$1</strong>")
    .replace(underscoreStrongPattern, "$1<strong>$2</strong>")
    .replace(/~~([^~\n]+)~~/g, "<del>$1</del>")
    .replace(/(^|[^*])\*(?!\s(?:[^*\n]*\s)?\*)([^*\n]+)\*/g, "$1<em>$2</em>")
    .replace(underscoreEmphasisPattern, "$1<em>$2</em>")

  const protectedTokenPattern = new RegExp(`${tokenPrefix}(\\d+)\uE001`, "g")
  return html.replace(
    protectedTokenPattern,
    (token, index: string) => protectedHtml[Number(index)] ?? token
  )
}

const trailingInlineMarkdownPattern = new RegExp(
  "(?:\\*\\*[^*\\n]+\\*\\*|__[^_\\n]+__|\\*[^*\\n]+\\*|_[^_\\n]+_|`+[^\\n]+`+|" +
    `${underlineOpenTag}[^<\\n]+${underlineCloseTag})$`,
  "i"
)

const markdownTaskToEditableHtml = (
  value: string,
  messages: MarkdownWysiwygEditorMessages
) => {
  const task = /^\[( |x|X)\](?:\s+|$)(.*)$/.exec(value)
  if (!task) return inlineMarkdownToEditableHtml(value)

  const checked = task[1].toLowerCase() === "x"
  return `<input type="checkbox" data-markdown-task="true" contenteditable="false" aria-label="${escapeEditableHtml(messages.toggleTask)}" ${
    checked ? "checked" : ""
  }> ${inlineMarkdownToEditableHtml(task[2])}`
}

/** Holds the button of an outside image. It is never part of the document. */
export const externalImageGateSelector = "[data-external-image-gate]"
const externalImageButtonClass =
  "inline-flex items-center gap-1.5 rounded-md border px-2.5 py-1.5 text-xs text-muted-foreground hover:bg-muted/60"

/** Loads the outside image next to the button that the person pressed. */
export const loadExternalEditorImage = (gate: Element) => {
  const image = gate.parentElement?.querySelector<HTMLImageElement>(
    "img[data-markdown-src]"
  )
  const src = image?.dataset.markdownSrc ?? ""
  if (!image || !isSafeImageSrc(src)) return
  image.referrerPolicy = "no-referrer"
  image.src = src
  image.hidden = false
  image.classList.remove("hidden")
  image.classList.add("block")
  if (gate.contains(document.activeElement)) {
    // The button goes away; keep the focus here.
    image.tabIndex = -1
    image.focus({ preventScroll: true })
  }
  gate.remove()
}

const markdownImageToEditableHtml = (
  alt: string,
  href: string,
  title: string | undefined,
  resolveArtifactImageURL: ArtifactImageURLResolver | undefined,
  messages: MarkdownWysiwygEditorMessages
) => {
  const resolvedSrc = resolveArtifactImageURL?.(href)
  const isArtifactImage = parseDittoLink(href)?.kind === "artifact"
  // An outside image loads only when the person asks, as in chat.
  const isGated =
    !resolvedSrc && !isArtifactImage && !isFirstPartyAutoLoadImageSrc(href)
  const displaySrc =
    resolvedSrc || (isArtifactImage ? transparentImageDataURL : href)
  const srcAttr = isGated ? "" : ` src="${escapeEditableHtml(displaySrc)}"`
  const titleAttr = title
    ? ` title="${escapeEditableHtml(title)}" data-markdown-title="${escapeEditableHtml(title)}"`
    : ""
  const pendingAttr =
    isArtifactImage && !resolvedSrc ? ' data-artifact-image-pending="true"' : ""
  const fallback = isArtifactImage
    ? `<figcaption data-artifact-image-fallback="true" class="${resolvedSrc ? "hidden" : "flex"} min-h-24 items-center justify-center px-4 py-6 text-center text-sm text-muted-foreground">${escapeEditableHtml(messages.loadingImageArtifact)}</figcaption>`
    : isGated
      ? `<div data-external-image-gate="true" class="flex justify-center px-4 py-6"><button type="button" class="${externalImageButtonClass}">${escapeEditableHtml(externalImageLabel(href, alt))}</button></div>`
      : ""
  return `<figure data-markdown-image="true"${pendingAttr} contenteditable="false" class="my-4 overflow-hidden rounded-md border border-border bg-muted/20"><img${srcAttr} data-markdown-src="${escapeEditableHtml(href)}" alt="${escapeEditableHtml(alt)}"${titleAttr} class="${resolvedSrc || !(isArtifactImage || isGated) ? "block" : "hidden"} max-h-96 w-full object-contain" loading="lazy">${fallback}</figure>`
}

export const parseMarkdownImageLine = (line: string) => {
  const trimmed = line.trim()
  const image =
    /^!\[([^\]]*)\]\((\S+?)(?:\s+"([^"]+)")?\)$/.exec(trimmed) ||
    /^!\[([^\]]*)\]\((\S+?)(?:\s+"([^"]+)")?$/.exec(trimmed)
  if (!image) return null
  return {
    alt: image[1],
    href: image[2],
    title: image[3],
  }
}

export const rewriteArtifactImageMarkdown = (
  markdown: string,
  resolveArtifactImageURL?: ArtifactImageURLResolver
) => {
  if (!resolveArtifactImageURL) return markdown
  return markdown
    .replace(/\r\n/g, "\n")
    .split("\n")
    .map((line) => {
      const image = parseMarkdownImageLine(line)
      if (!image) return line
      const displaySrc = resolveArtifactImageURL(image.href)
      if (!displaySrc) return line
      return `![${image.alt}](${displaySrc}${image.title ? ` "${image.title}"` : ""})`
    })
    .join("\n")
}

const normalizeMarkdownImageLine = (line: string) => {
  const image = parseMarkdownImageLine(line)
  if (!image) return line
  return `![${image.alt}](${image.href}${image.title ? ` "${image.title}"` : ""})`
}

const _normalizeMarkdownImageLines = (markdown: string) =>
  markdown
    .replace(/\r\n/g, "\n")
    .split("\n")
    .map((line) => {
      if (!line.trimStart().startsWith("![")) return line
      return normalizeMarkdownImageLine(line)
    })
    .join("\n")

export const artifactImageLinksFromMarkdown = (markdown: string) => {
  const links = new Map<string, { id: string; agentId?: string }>()
  for (const line of markdown.replace(/\r\n/g, "\n").split("\n")) {
    const image = parseMarkdownImageLine(line)
    if (!image) continue
    const parsed = parseDittoLink(image.href)
    if (!parsed || parsed.kind !== "artifact") continue
    if (!isValidArtifactID(parsed.id)) continue
    links.set(parsed.id, { id: parsed.id, agentId: parsed.agentId })
  }
  return Array.from(links.values())
}

export const uniqueStrings = (values: Array<string | undefined | null>) =>
  Array.from(
    new Set(values.map((value) => value?.trim()).filter(Boolean) as string[])
  )

export const isValidArtifactID = (id: string) =>
  id.length > 0 &&
  id.length <= 512 &&
  id.trim() === id &&
  !Array.from(id).some((character) => {
    const codePoint = character.codePointAt(0) ?? 0
    return "\\/?#".includes(character) || codePoint < 32 || codePoint === 127
  })

// Escape delimiter pipes only (GFM: `\|` inside a cell is a literal pipe).
// Backslashes in serialized cell text are inline-layer escapes (`\*`, `\_`)
// that must stay single, so this deliberately does not double them; a literal
// backslash directly before a pipe is not representable in the inline grammar
// either way. splitMarkdownTableRow is the inverse.
const escapeMarkdownTablePipes = (text: string) =>
  text.replace(/\|/g, (pipe) => `\\${pipe}`)

const splitMarkdownTableRow = (line: string) => {
  const trimmed = line.trim().replace(/^\|/, "").replace(/\|$/, "")
  const cells: string[] = []
  let cell = ""
  let escaped = false

  for (const character of trimmed) {
    if (escaped) {
      cell += character === "|" ? character : `\\${character}`
      escaped = false
      continue
    }

    if (character === "\\") {
      escaped = true
      continue
    }

    if (character === "|") {
      cells.push(cell.trim())
      cell = ""
      continue
    }

    cell += character
  }

  if (escaped) cell += "\\"

  cells.push(cell.trim())
  return cells
}

const isMarkdownTableSeparator = (line: string) => {
  const cells = splitMarkdownTableRow(line)
  return (
    (cells.length > 1 || (cells.length === 1 && line.includes("|"))) &&
    cells.every((cell) => /^:?-{3,}:?$/.test(cell.trim()))
  )
}

const isMarkdownTableStart = (lines: string[], index: number) =>
  index + 1 < lines.length &&
  lines[index].includes("|") &&
  isMarkdownTableSeparator(lines[index + 1]) &&
  splitMarkdownTableRow(lines[index]).length ===
    splitMarkdownTableRow(lines[index + 1]).length

const thematicBreakPattern = /^[ \t]{0,3}([-*_])(?:[ \t]*\1){2,}[ \t]*$/

const isThematicBreak = (line: string) => thematicBreakPattern.test(line)

const editableThematicBreakHtml =
  '<hr data-markdown-thematic-break="true" contenteditable="false" class="my-4 border-0 border-t border-border">'

const markdownTableToEditableHtml = (rows: string[]) => {
  const headerCells = splitMarkdownTableRow(rows[0])
  const separatorCells = splitMarkdownTableRow(rows[1])
  const bodyRows = rows.slice(2).map(splitMarkdownTableRow)
  const columnCount = Math.max(
    headerCells.length,
    separatorCells.length,
    ...bodyRows.map((row) => row.length)
  )
  const alignments = Array.from(
    { length: columnCount },
    (_, index) => separatorCells[index] ?? ""
  ).map((cell) => {
    const marker = cell.trim()
    const alignsLeft = marker.startsWith(":")
    const alignsRight = marker.endsWith(":")
    if (alignsLeft && alignsRight) return "center"
    if (alignsLeft) return "left"
    if (alignsRight) return "right"
    return ""
  })
  const header = Array.from(
    { length: columnCount },
    (_, index) => headerCells[index] ?? ""
  )
    .map((cell, index) => {
      const alignment = alignments[index]
      const alignmentAttributes = alignment
        ? ` data-markdown-alignment="${alignment}" style="text-align: ${alignment}"`
        : ""
      return `<th class="markdown-table-header"${alignmentAttributes}>${inlineMarkdownToEditableHtml(cell, true)}</th>`
    })
    .join("")
  const body = bodyRows
    .map((row) => {
      const cells = Array.from({ length: columnCount }, (_, index) => {
        const alignment = alignments[index]
        const alignmentAttributes = alignment
          ? ` data-markdown-alignment="${alignment}" style="text-align: ${alignment}"`
          : ""
        return `<td class="markdown-table-cell"${alignmentAttributes}>${inlineMarkdownToEditableHtml(row[index] ?? "", true)}</td>`
      })
      return `<tr class="markdown-table-row">${cells.join("")}</tr>`
    })
    .join("")

  return `<div class="table-wrapper"><table class="markdown-table"><thead class="markdown-table-head"><tr class="markdown-table-row">${header}</tr></thead><tbody class="markdown-table-body">${body}</tbody></table></div>`
}

const emptyEditableParagraphHtml = "<p>" + "<br>" + "</p>"
const blankLineParagraphHtml =
  '<p data-markdown-blank="true">' + "<br>" + "</p>"

const normalizeEditableCodeLanguage = (language?: string | null) => {
  const trimmed = (language ?? "").trim().split(/\s+/)[0] ?? ""
  return trimmed.replace(/[^a-zA-Z0-9_+.#-]/g, "").slice(0, 32)
}

const editableCodeBlockHtml = (
  code: string,
  language?: string | null,
  fenceLength = 3
) => {
  const infoString = (language ?? "").trim()
  const normalizedLanguage = normalizeEditableCodeLanguage(infoString)
  const normalizedFenceLength = Math.max(3, fenceLength)
  const languageAttr = infoString
    ? ` data-markdown-code-language="${escapeEditableHtml(infoString)}"`
    : ""
  const languageClass = normalizedLanguage
    ? ` class="language-${escapeEditableHtml(normalizedLanguage)}"`
    : ""
  const languageLabel = infoString || "code"
  return `<pre class="editable-code-block" data-markdown-code-fence="${normalizedFenceLength}"${languageAttr}><span class="code-block-header" contenteditable="false"><span class="code-language-label">${escapeEditableHtml(languageLabel)}</span></span><code${languageClass}>${escapeEditableHtml(code)}</code></pre>`
}

/** Lines whose styled HTML closes on a later line, with that line. */
export const safeStyledHtmlMultilineEnds = (lines: string[]) => {
  const openTagLines = new Map<string, number[]>()
  const endIndexes = new Map<number, number>()

  for (let lineIndex = 0; lineIndex < lines.length; lineIndex += 1) {
    if (!safeStyledHtmlCandidatePattern.test(lines[lineIndex])) continue
    const decodedLine = decodeEscapedSafeMarkdownHtml(lines[lineIndex])
    for (const { source, closing, tagName } of unescapedSafeStyledHtmlTags(
      decodedLine
    )) {
      if (tagName === "br" || /\/\s*>$/.test(source)) continue
      if (!closing) {
        const openings = openTagLines.get(tagName) ?? []
        openings.push(lineIndex)
        openTagLines.set(tagName, openings)
        continue
      }

      const openingLineIndex = openTagLines.get(tagName)?.pop()
      if (openingLineIndex !== undefined && openingLineIndex < lineIndex) {
        endIndexes.set(
          openingLineIndex,
          Math.max(endIndexes.get(openingLineIndex) ?? lineIndex, lineIndex)
        )
      }
    }
  }

  return endIndexes
}

const safeStyledHtmlSourceAt = (
  lines: string[],
  startIndex: number,
  multilineEnds: ReadonlyMap<number, number>
) => {
  if (
    !safeStyledHtmlCandidatePattern.test(lines[startIndex]) ||
    /^(?:#{1,6}\s|[-+*]\s|\d+\.\s|>\s|\|)/.test(lines[startIndex]) ||
    hasInlineCodeSpan(lines[startIndex])
  ) {
    return null
  }
  const endIndex = multilineEnds.get(startIndex) ?? startIndex
  return {
    endIndex,
    source: lines.slice(startIndex, endIndex + 1).join("\n"),
  }
}

const safeStyledHtmlToEditableHtml = (source: string) => {
  const decoded = decodeEscapedSafeMarkdownHtml(source)
  const rendered = renderSafeStyledHtml(escapeOtherHtmlTags(decoded))
  return rendered.trim()
    ? `<div data-markdown-styled-line="true">${rendered}</div>`
    : null
}

/** Move `start` and all that follows it in `block` to a copy of `block`. */
const splitElementBefore = (block: Element, start: Node): Element => {
  const parent = start.parentNode as Element
  const next = parent.cloneNode(false) as Element
  while (start.nextSibling) next.append(start.nextSibling)
  next.prepend(start)
  parent.after(next)
  // Formatting around the line break goes on in the new paragraph.
  return parent === block ? next : splitElementBefore(block, next)
}

/** Give every line of the paragraphs in `root` a paragraph of its own. */
const splitParagraphLines = (root: Element) => {
  const texts: Text[] = []
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT)
  while (walker.nextNode()) texts.push(walker.currentNode as Text)
  for (let text of texts) {
    let at = text.data.indexOf("\n")
    let paragraph: Element | null | undefined = text.parentElement?.closest("p")
    while (paragraph && at >= 0) {
      text = text.splitText(at)
      text.data = text.data.slice(1)
      paragraph = splitElementBefore(paragraph, text)
      at = text.data.indexOf("\n")
    }
  }
}

export const markdownToEditableHtml = (
  markdown: string,
  resolveArtifactImageURL?: ArtifactImageURLResolver,
  messages: MarkdownWysiwygEditorMessages = defaultEditorMessages,
  lineBreaks: "space" | "paragraph" = "space"
) =>
  withoutOutsideLoads(
    editableHtmlFromMarkdown(
      markdown,
      resolveArtifactImageURL,
      messages,
      lineBreaks
    ),
    (href) => resolveArtifactImageURL?.(href) || undefined
  )

/** One line as a paragraph, whatever block its first characters could start. */
export const markdownLineToEditableHtml = (line: string) =>
  withoutOutsideLoads(
    `<p>${inlineMarkdownToEditableHtml(line)}</p>`,
    () => undefined
  )

const editableHtmlFromMarkdown = (
  markdown: string,
  resolveArtifactImageURL: ArtifactImageURLResolver | undefined,
  messages: MarkdownWysiwygEditorMessages,
  lineBreaks: "space" | "paragraph"
) => {
  if (markdown.trim() === "") return emptyEditableParagraphHtml

  // Use the token parser for compound Markdown blocks that the legacy line
  // codec cannot represent. Keep its source metadata for ordinary documents.
  const compoundMarkdown =
    /(^[ \t]{2,}\S|^~{3,}|^> ?#|^>\S|^\+ |^\d+\)|^``[^`]|^.* {2}\n|^.*\\\n|&(?:#\d+|[A-Za-z]+);|\\[!"#$%&'()+,./:;<=>?@^{}])/m.test(
      markdown
    ) ||
    /^[^#>\n]+\n[^#>\n]+\n[=-]{2,}/m.test(markdown) ||
    /^#{7,}|^(?:\*{3,}|_{3,})\s*$|\* [^*]+\*|\\(?:\\|[A-Za-z\t])/m.test(
      markdown
    )
  if (compoundMarkdown && !sourceOnlyMarkdownPattern.test(markdown)) {
    const renderer = new Renderer()
    renderer.code = (token) => {
      const fence = token.raw.match(/^\s*(`{3,}|~{3,})/)
      return editableCodeBlockHtml(
        token.text,
        token.lang,
        Math.max(3, fence?.[1].length ?? 3)
      )
    }
    const renderList = renderer.list.bind(renderer)
    renderer.list = (token) => {
      const html = renderList(token)
      if (typeof html !== "string") return html
      if (token.ordered) {
        const delimiter = /^\s*\d+([.)])(?=\s)/.exec(token.raw)?.[1]
        return delimiter
          ? html.replace(
              /^<ol\b/,
              `<ol data-markdown-list-delimiter="${delimiter}"`
            )
          : html
      }
      const bullet = /^\s*([*+-])(?=\s)/.exec(token.raw)?.[1]
      return bullet
        ? html.replace(/^<ul\b/, `<ul data-markdown-list-bullet="${bullet}"`)
        : html
    }
    // Elements of an inert document load nothing while they are prepared.
    const root = document.implementation
      .createHTMLDocument("")
      .createElement("div")
    root.innerHTML = DOMPurify.sanitize(
      marked
        .parse(markdown, { renderer, async: false, breaks: false })
        .replace(
          /(<\/?(?:p|h[1-6]|blockquote|ul|ol|li|pre|hr)\b[^>]*>)\n+(?=<|$)/g,
          "$1"
        ),
      // Text with images never comes this way; if one did, it would stay empty.
      { USE_PROFILES: { html: true }, FORBID_ATTR: ["src", "srcset", "poster"] }
    )
    if (lineBreaks === "paragraph") splitParagraphLines(root)
    // CommonMark soft line endings render as spaces; explicit breaks and code
    // remain structural. Preserve other whitespace used by rich editing.
    const textNodes = document.createTreeWalker(root, NodeFilter.SHOW_TEXT)
    while (textNodes.nextNode()) {
      const node = textNodes.currentNode as Text
      if (!node.parentElement?.closest("pre"))
        node.data = node.data.replace(/\r\n?|\n/g, " ")
    }
    for (const block of root.children)
      block.setAttribute("data-markdown-standard", "")
    return root.innerHTML
  }

  const lines = markdown.replace(/\r\n/g, "\n").split("\n")
  const styledHtmlMultilineEnds = safeStyledHtmlMultilineEnds(lines)
  const html: string[] = []

  for (let index = 0; index < lines.length; index += 1) {
    const line = lines[index]
    const openingFence = /^(`{3,})(.*)$/.exec(line)
    if (openingFence) {
      const fenceLength = openingFence[1].length
      const language = openingFence[2].trim()
      const codeLines: string[] = []
      index += 1
      while (index < lines.length) {
        const closingFence = /^(`+)[ \t]*$/.exec(lines[index])
        if (closingFence && closingFence[1].length >= fenceLength) break
        codeLines.push(lines[index])
        index += 1
      }
      html.push(
        editableCodeBlockHtml(codeLines.join("\n"), language, fenceLength)
      )
      continue
    }

    const styledHtmlSource = safeStyledHtmlSourceAt(
      lines,
      index,
      styledHtmlMultilineEnds
    )
    const styledHtml = styledHtmlSource
      ? safeStyledHtmlToEditableHtml(styledHtmlSource.source)
      : null
    if (styledHtml) {
      html.push(styledHtml)
      index = styledHtmlSource?.endIndex ?? index
      continue
    }

    const image = parseMarkdownImageLine(line)
    if (image) {
      html.push(
        markdownImageToEditableHtml(
          image.alt,
          image.href,
          image.title,
          resolveArtifactImageURL,
          messages
        )
      )
      continue
    }

    if (isMarkdownTableStart(lines, index)) {
      const tableRows = [line, lines[index + 1]]
      index += 2
      while (index < lines.length && lines[index].includes("|")) {
        tableRows.push(lines[index])
        index += 1
      }
      index -= 1
      html.push(markdownTableToEditableHtml(tableRows))
      continue
    }

    const heading = /^(#{1,6})[ \t]+(.+)$/.exec(line)
    if (heading) {
      const level = heading[1].length
      html.push(
        `<h${level}>${inlineMarkdownToEditableHtml(heading[2])}</h${level}>`
      )
      continue
    }

    const setextUnderline =
      line.trim() === "" || index + 1 >= lines.length
        ? null
        : /^[ \t]{0,3}(=+|-+)[ \t]*$/.exec(lines[index + 1])
    if (setextUnderline) {
      const level = setextUnderline[1][0] === "=" ? 1 : 2
      html.push(
        `<h${level} data-markdown-setext="${escapeEditableHtml(lines[index + 1])}">${inlineMarkdownToEditableHtml(line)}</h${level}>`
      )
      index += 1
      continue
    }

    if (isThematicBreak(line)) {
      html.push(editableThematicBreakHtml)
      continue
    }

    if (/^[-*+]\s+/.test(line)) {
      html.push("<ul>")
      while (index < lines.length && /^[-*+]\s+/.test(lines[index])) {
        html.push(
          `<li>${markdownTaskToEditableHtml(lines[index].replace(/^[-*+]\s+/, ""), messages)}</li>`
        )
        index += 1
      }
      index -= 1
      html.push("</ul>")
      continue
    }

    if (/^\d+\.\s+/.test(line)) {
      const firstNumber = /^(\d+)\.\s+/.exec(line)?.[1] ?? "1"
      html.push(`<ol start="${firstNumber}">`)
      while (index < lines.length && /^\d+\.\s+/.test(lines[index])) {
        html.push(
          `<li>${inlineMarkdownToEditableHtml(lines[index].replace(/^\d+\.\s+/, ""))}</li>`
        )
        index += 1
      }
      index -= 1
      html.push("</ol>")
      continue
    }

    if (/^>\s?/.test(line)) {
      html.push(
        `<blockquote>${inlineMarkdownToEditableHtml(line.replace(/^>\s?/, ""))}</blockquote>`
      )
      continue
    }

    if (line.trim() === "") {
      html.push(blankLineParagraphHtml)
      continue
    }

    html.push(`<p>${inlineMarkdownToEditableHtml(line)}</p>`)
  }

  return html.join("")
}

const markdownTextFromNode = (node: Node): string => {
  if (node.nodeType === Node.TEXT_NODE) {
    const text = (node.textContent ?? "")
      .replace(/\u00a0/g, " ")
      .replaceAll(inlineCaretBoundaryText, "")
    if (node.parentElement?.closest("code,pre,[data-markdown-escaped]"))
      return text
    if (node.parentElement?.closest("[data-markdown-standard]"))
      // Marked decodes entities when this source is reopened. Encode literal
      // ampersands once so text such as &lt; cannot change on each save.
      return text
        .replace(/&/g, "&amp;")
        .replace(/([\\`*_#![\]<>+()~=.-])/g, "\\$1")
    if (
      node.nextSibling instanceof HTMLElement &&
      node.nextSibling.matches("a[href],[data-markdown-link]") &&
      !node.nextSibling.hasAttribute("data-markdown-image")
    ) {
      // A typed ! before an ordinary link must remain text after saving.
      return text.replace(
        /(\\*)!$/,
        (_match, slashes: string) => `${"\\".repeat(slashes.length * 2 + 1)}!`
      )
    }
    return text
  }
  if (!(node instanceof Element)) return ""

  if (node instanceof HTMLElement && node.dataset.markdownLink) {
    return node.dataset.markdownLink
  }

  const childText = Array.from(node.childNodes)
    .map(markdownTextFromNode)
    .join("")
  if (node instanceof HTMLElement && "markdownEscaped" in node.dataset) {
    return childText === node.dataset.markdownEscaped
      ? `\\${childText}`
      : childText
  }
  const tagName = node.tagName.toLowerCase()
  if (tagName === "a") {
    const href = node.getAttribute("href") ?? ""
    if (!href || !isSafeLinkHref(href)) return childText
    // Standard Markdown descendants already escape their literal text.
    const label = node.closest("[data-markdown-standard]")
      ? childText
      : childText.replace(/([\\[\]])/g, "\\$1")
    const title = node.getAttribute("title")
    const titleMarkdown = title ? ` "${title.replace(/([\\"])/g, "\\$1")}"` : ""
    return `[${label}](${href}${titleMarkdown})`
  }
  if (tagName === "strong" || tagName === "b") return `**${childText}**`
  if (tagName === "em" || tagName === "i") return `*${childText}*`
  if (["s", "del", "strike"].includes(tagName)) return `~~${childText}~~`
  if (
    node instanceof HTMLElement &&
    (tagName === "font" ||
      (["span", "mark"].includes(tagName) && needsRichFormatting(node)))
  )
    return markdownStyledHtmlElementSource(node)
  if (tagName === "u")
    return `${underlineOpenTag}${childText}${underlineCloseTag}`
  if (tagName === "code") {
    const storedDelimiterLength =
      node instanceof HTMLElement
        ? Number.parseInt(node.dataset.markdownCodeDelimiter ?? "1", 10)
        : 1
    const longestBacktickRun = Array.from(childText.matchAll(/`+/g)).reduce(
      (longest, match) => Math.max(longest, match[0].length),
      0
    )
    const delimiterLength = Math.max(
      1,
      Number.isSafeInteger(storedDelimiterLength) ? storedDelimiterLength : 1,
      longestBacktickRun + 1
    )
    const delimiter = "`".repeat(delimiterLength)
    return `${delimiter}${childText}${delimiter}`
  }
  if (tagName === "input") return ""
  if (tagName === "br" && node.hasAttribute("data-markdown-cell-break"))
    return "<br>"
  if (tagName === "br")
    return node.closest("[data-markdown-standard]") ? "  \n" : "\n"
  return childText
}

const markdownTextFromElement = (element: Element) =>
  markdownTextFromNode(element).trimEnd()

const markdownImageFromElement = (element: Element) => {
  if (!element.matches("img[data-markdown-src],figure[data-markdown-image]"))
    return null
  const image =
    element instanceof HTMLImageElement && element.dataset.markdownSrc
      ? element
      : element.querySelector<HTMLImageElement>("img[data-markdown-src]")
  if (!image) return null
  const src = image.dataset.markdownSrc || image.getAttribute("src") || ""
  if (!src) return null
  const alt = image.getAttribute("alt") || ""
  const title = image.dataset.markdownTitle || image.getAttribute("title") || ""
  return `![${alt}](${src}${title ? ` "${title}"` : ""})`
}

const markdownCodeBlockFromElement = (element: Element) => {
  const codeElement =
    element.tagName.toLowerCase() === "code"
      ? element
      : element.querySelector("code")
  const language =
    element instanceof HTMLElement
      ? (element.dataset.markdownCodeLanguage ?? "").trim()
      : ""
  const codeText = codeElement?.textContent ?? element.textContent ?? ""
  const storedFenceLength =
    element instanceof HTMLElement
      ? Number.parseInt(element.dataset.markdownCodeFence ?? "3", 10)
      : 3
  const longestCodeFence = Array.from(codeText.matchAll(/`+/g)).reduce(
    (longest, match) => Math.max(longest, match[0].length),
    0
  )
  const fenceLength = Math.max(
    3,
    Number.isSafeInteger(storedFenceLength) ? storedFenceLength : 3,
    longestCodeFence + 1
  )
  const fence = "`".repeat(fenceLength)
  return codeText === ""
    ? `${fence}${language}\n${fence}`
    : `${fence}${language}\n${codeText}\n${fence}`
}

const markdownStyledHtmlElementSource = (element: Element) => {
  const container = document.createElement("div")
  container.append(element.cloneNode(true))
  normalizeNativeFontElements(container)
  const clone = container.firstElementChild as HTMLElement
  const preserveDittoLinks = (root: ParentNode) => {
    for (const button of Array.from(
      root.querySelectorAll<HTMLElement>("[data-ditto-kind][data-ditto-id]")
    )) {
      const kind = button.dataset.dittoKind ?? ""
      const id = button.dataset.dittoId ?? ""
      const agent =
        kind === "artifact" && button.dataset.agentid
          ? `${encodeURIComponent(button.dataset.agentid)}/`
          : ""
      const href = `ditto://${kind}/${agent}${encodeURIComponent(id)}`
      if (!parseDittoLink(href)) continue
      const link = document.createElement("a")
      link.href = href
      link.textContent = button.textContent
      button.replaceWith(link)
    }
  }
  preserveDittoLinks(container)
  const scrubEditorAttributes = (node: Element) => {
    node.removeAttribute("contenteditable")
    if (node instanceof HTMLElement) {
      node.classList.remove("markdown-html-block", "markdown-html-inline")
      if (node.classList.length === 0) node.removeAttribute("class")
      for (const key of Object.keys(node.dataset)) {
        delete node.dataset[key]
      }
    }

    for (const child of Array.from(node.children)) {
      scrubEditorAttributes(child)
    }
  }
  scrubEditorAttributes(clone)

  const sanitized = document.createElement("template")
  sanitized.innerHTML = renderSafeStyledHtml(clone.outerHTML)
  preserveDittoLinks(sanitized.content)
  for (const child of Array.from(sanitized.content.children)) {
    scrubEditorAttributes(child)
  }
  return sanitized.innerHTML
}

const markdownStyledHtmlFromElement = (element: Element) => {
  if (!(element instanceof HTMLElement)) return null
  if (
    element.matches("pre") ||
    element.querySelector(
      "input[data-markdown-task],figure[data-markdown-image],pre"
    )
  )
    return null
  if (
    !element.classList.contains("markdown-html-block") &&
    !element.classList.contains("markdown-html-inline") &&
    !needsRichFormatting(element)
  ) {
    return null
  }
  return markdownStyledHtmlElementSource(element)
}

const markdownStyledLineFromElement = (element: Element) => {
  if (
    !(element instanceof HTMLElement) ||
    element.dataset.markdownStyledLine !== "true"
  ) {
    return null
  }

  return Array.from(element.childNodes)
    .map((child) => {
      if (child.nodeType === Node.TEXT_NODE) return child.textContent ?? ""
      return child instanceof Element
        ? markdownStyledHtmlElementSource(child)
        : ""
    })
    .join("")
}

const isEditableMarkdownBlockElement = (element: HTMLElement) => {
  const tagName = element.tagName.toLowerCase()
  return (
    tagName === "p" ||
    tagName === "li" ||
    tagName === "blockquote" ||
    tagName === "pre" ||
    /^h[1-6]$/.test(tagName)
  )
}

export const getEditableMarkdownBlock = (root: HTMLElement) => {
  if (typeof window === "undefined") return null
  const selection = window.getSelection()
  if (!selection?.anchorNode || !root.contains(selection.anchorNode))
    return null
  let node: Node | null = selection.anchorNode
  if (node.nodeType === Node.TEXT_NODE) node = node.parentElement

  while (node && node !== root) {
    if (node instanceof HTMLElement) {
      if (isEditableMarkdownBlockElement(node)) {
        return node
      }
    }
    node = node.parentElement
  }

  return null
}

const textBeforeCaretIn = (element: HTMLElement) => {
  if (typeof window === "undefined") return ""
  const selection = window.getSelection()
  if (!selection?.rangeCount) return ""
  const range = selection.getRangeAt(0)
  if (!range.collapsed || !element.contains(range.startContainer)) return ""
  const before = range.cloneRange()
  before.selectNodeContents(element)
  before.setEnd(range.startContainer, range.startOffset)
  return before
    .toString()
    .replace(/\u00a0/g, " ")
    .replaceAll(inlineCaretBoundaryText, "")
}

const textAfterCaretIn = (element: HTMLElement) => {
  if (typeof window === "undefined") return ""
  const selection = window.getSelection()
  if (!selection?.rangeCount) return ""
  const range = selection.getRangeAt(0)
  if (!range.collapsed || !element.contains(range.startContainer)) return ""
  const after = range.cloneRange()
  after.selectNodeContents(element)
  after.setStart(range.startContainer, range.startOffset)
  return after
    .toString()
    .replace(/\u00a0/g, " ")
    .replaceAll(inlineCaretBoundaryText, "")
}

const setCaretAtEnd = (element: HTMLElement) => {
  if (typeof window === "undefined") return
  const target =
    element.isContentEditable && !isEditableMarkdownBlockElement(element)
      ? Array.from(element.children)
          .reverse()
          .find(
            (child): child is HTMLElement =>
              child instanceof HTMLElement &&
              isEditableMarkdownBlockElement(child)
          )
      : element
  element.focus()
  const selection = window.getSelection()
  const range = document.createRange()
  range.selectNodeContents(target ?? element)
  range.collapse(false)
  selection?.removeAllRanges()
  selection?.addRange(range)
}

const setCaretAfterInlineBoundary = (element: HTMLElement) => {
  if (typeof window === "undefined") return
  element.focus()
  const boundary = document.createTextNode(inlineCaretBoundaryText)
  element.append(boundary)

  const selection = window.getSelection()
  const range = document.createRange()
  range.setStart(boundary, inlineCaretBoundaryText.length)
  range.collapse(true)
  selection?.removeAllRanges()
  selection?.addRange(range)
}

const makeEmptyEditableElement = (tagName: string) => {
  const element = document.createElement(tagName)
  element.append(document.createElement("br"))
  return element
}

// Chromium inherits the active contenteditable block when it pastes plain
// multiline text. After Cmd+A in a heading, that turns every pasted line into
// another heading. Parse the clipboard as Markdown and splice top-level blocks
// explicitly so the editor DOM and saved Markdown keep the same structure.
export const insertMarkdownPaste = (
  root: HTMLElement,
  markdown: string,
  messages: MarkdownWysiwygEditorMessages = defaultEditorMessages
): boolean => {
  if (typeof window === "undefined" || markdown === "") return false
  const selection = window.getSelection()
  if (!selection?.rangeCount) return false
  const range = selection.getRangeAt(0)
  if (
    !root.contains(range.startContainer) ||
    !root.contains(range.endContainer)
  ) {
    return false
  }

  const template = document.createElement("template")
  // Clipboard text is untrusted. markdownToEditableHtml escapes text and
  // allowlists styled HTML, but run the result through DOMPurify as well so
  // the paste path never depends on that pipeline alone.
  template.innerHTML = DOMPurify.sanitize(
    markdownToEditableHtml(markdown, undefined, messages),
    { USE_PROFILES: { html: true }, ADD_ATTR: ["target", "contenteditable"] }
  )
  const pastedNodes = Array.from(template.content.childNodes)
  if (pastedNodes.length === 0) return false

  const fragmentHasContent = (fragment: DocumentFragment) => {
    const container = document.createElement("div")
    container.append(fragment.cloneNode(true))
    return (
      (container.textContent ?? "")
        .replaceAll(inlineCaretBoundaryText, "")
        .trim() !== "" ||
      !!container.querySelector(
        "figure,img,hr,table,input,pre,code,[data-markdown-link]"
      )
    )
  }

  const wholeEditorRange = document.createRange()
  wholeEditorRange.selectNodeContents(root)
  const beforeSelection = wholeEditorRange.cloneRange()
  beforeSelection.setEnd(range.startContainer, range.startOffset)
  const afterSelection = wholeEditorRange.cloneRange()
  afterSelection.setStart(range.endContainer, range.endOffset)
  const replacesEverything =
    !fragmentHasContent(beforeSelection.cloneContents()) &&
    !fragmentHasContent(afterSelection.cloneContents())

  const lastPastedNode = pastedNodes.at(-1) ?? null
  if (replacesEverything) {
    root.replaceChildren(...pastedNodes)
  } else if (range.startContainer === root && range.endContainer === root) {
    range.deleteContents()
    range.insertNode(template.content)
  } else {
    const topLevelChild = (node: Node, offset: number, isEnd = false) => {
      if (node === root) {
        return root.childNodes[isEnd ? offset - 1 : offset] ?? null
      }
      let current: Node | null = node
      while (current?.parentNode && current.parentNode !== root) {
        current = current.parentNode
      }
      return current?.parentNode === root ? current : null
    }
    const startBlock = topLevelChild(range.startContainer, range.startOffset)
    const endBlock = topLevelChild(range.endContainer, range.endOffset, true)
    if (!(startBlock instanceof Element) || !(endBlock instanceof Element)) {
      return false
    }

    const beforeBlock = startBlock.cloneNode(false)
    if (range.startContainer !== root) {
      const beforeBlockRange = document.createRange()
      beforeBlockRange.selectNodeContents(startBlock)
      beforeBlockRange.setEnd(range.startContainer, range.startOffset)
      beforeBlock.appendChild(beforeBlockRange.cloneContents())
    }

    const afterBlock = endBlock.cloneNode(false)
    if (range.endContainer !== root) {
      const afterBlockRange = document.createRange()
      afterBlockRange.selectNodeContents(endBlock)
      afterBlockRange.setStart(range.endContainer, range.endOffset)
      afterBlock.appendChild(afterBlockRange.cloneContents())
    }

    const selectedTopLevelNodes: Node[] = []
    let selectedNode: Node | null = startBlock
    while (selectedNode) {
      selectedTopLevelNodes.push(selectedNode)
      if (selectedNode === endBlock) break
      selectedNode = selectedNode.nextSibling
    }
    if (selectedTopLevelNodes.at(-1) !== endBlock) return false

    const replacementNodes: Node[] = []
    const beforeFragment = document.createDocumentFragment()
    beforeFragment.append(beforeBlock)
    if (fragmentHasContent(beforeFragment)) replacementNodes.push(beforeBlock)
    replacementNodes.push(...pastedNodes)
    const afterFragment = document.createDocumentFragment()
    afterFragment.append(afterBlock)
    if (fragmentHasContent(afterFragment)) replacementNodes.push(afterBlock)

    for (const node of replacementNodes) root.insertBefore(node, startBlock)
    for (const node of selectedTopLevelNodes) root.removeChild(node)
  }

  if (lastPastedNode?.isConnected) {
    const caret = document.createRange()
    caret.setStartAfter(lastPastedNode)
    caret.collapse(true)
    selection.removeAllRanges()
    selection.addRange(caret)
  } else {
    setCaretAtEnd(root)
  }
  root.normalize()
  return true
}

const markdownPasteBlockPattern =
  /^(?: {0,3}#{1,6}\s+| {0,3}(?:[-*+] |\d+\. |> ?|```)| {0,3}(?:[-*_][ \t]*){3,}$)/m

const shouldInsertMarkdownPaste = (root: HTMLElement, markdown: string) => {
  // Keep ordinary one-line paste native inside a paragraph. Multiline/block
  // Markdown and whole-document replacement need the structured path above.
  if (/\r?\n/.test(markdown) || markdownPasteBlockPattern.test(markdown)) {
    return true
  }
  if (typeof window === "undefined") return false
  const selection = window.getSelection()
  if (!selection?.rangeCount) return false
  const range = selection.getRangeAt(0)
  if (
    !root.contains(range.startContainer) ||
    !root.contains(range.endContainer)
  ) {
    return false
  }
  const editorText = (root.textContent ?? "").replaceAll(
    inlineCaretBoundaryText,
    ""
  )
  return range.toString() === editorText
}

/** The place in the text under a point. Firefox only has the newer way. */
const caretAt = (x: number, y: number): Range | null => {
  const position = document.caretPositionFromPoint?.(x, y)
  if (!position) return document.caretRangeFromPoint?.(x, y) ?? null
  const range = document.createRange()
  range.setStart(position.offsetNode, position.offset)
  return range
}

/** Puts HTML from the clipboard at the cursor, with plain text styles only. */
export const insertCleanHTML = (html: string) =>
  document.execCommand("insertHTML", false, sanitizeEmailHtml(html))

export const clipboardHTMLHasImage = (html: string) =>
  /<img(?:\s|>)/i.test(html)

// Native rich-text paste can add ordinary anchors and top-level text nodes
// that are not part of the editor's generated Markdown DOM. Normalize those
// nodes before every sync so the rendered content and persisted source cannot
// diverge after a paste.
export const normalizeEditableMarkdownDOM = (root: HTMLElement) => {
  for (const anchor of Array.from(
    root.querySelectorAll<HTMLAnchorElement>("a:not([data-markdown-link])")
  )) {
    const href = anchor.getAttribute("href") ?? ""
    if (!href || !isSafeLinkHref(href)) {
      anchor.replaceWith(document.createTextNode(anchor.textContent ?? ""))
      continue
    }
    anchor.dataset.markdownLink = markdownTextFromNode(anchor)
    anchor.setAttribute("contenteditable", "false")
    anchor.setAttribute("target", "_blank")
    anchor.setAttribute("rel", "noopener noreferrer")
  }

  for (const child of Array.from(root.childNodes)) {
    if (child.nodeType !== Node.TEXT_NODE) continue
    const text = (child.textContent ?? "").replace(/\u00a0/g, " ")
    if (text.trim() === "") {
      child.remove()
      continue
    }
    const paragraph = document.createElement("p")
    paragraph.textContent = text
    child.replaceWith(paragraph)
  }
}

export const editableElementToMarkdown = (root: HTMLElement) => {
  const blocks: string[] = []

  if (root.children.length === 0) {
    return markdownTextFromElement(root)
  }

  for (const childNode of Array.from(root.childNodes)) {
    if (childNode.nodeType === Node.TEXT_NODE) {
      const text = markdownTextFromNode(childNode)
      if (text.trim() !== "") blocks.push(text)
      continue
    }
    if (!(childNode instanceof Element)) continue
    const child = childNode
    const tagName = child.tagName.toLowerCase()
    const imageMarkdown = markdownImageFromElement(child)
    if (imageMarkdown) {
      blocks.push(imageMarkdown)
      continue
    }
    if (child.querySelector("figure[data-markdown-image]")) {
      blocks.push(editableElementToMarkdown(child as HTMLElement))
      continue
    }
    const styledHtmlLineMarkdown = markdownStyledLineFromElement(child)
    if (styledHtmlLineMarkdown !== null) {
      blocks.push(styledHtmlLineMarkdown)
      continue
    }
    const styledHtmlMarkdown = markdownStyledHtmlFromElement(child)
    if (styledHtmlMarkdown) {
      blocks.push(styledHtmlMarkdown)
      continue
    }
    const tableElement =
      tagName === "div" &&
      child.classList.contains("table-wrapper") &&
      child.querySelector("table")
        ? child.querySelector("table")
        : null
    const markdownBlock = tableElement ?? child
    const blockTagName = markdownBlock.tagName.toLowerCase()

    if (blockTagName === "hr") {
      blocks.push("---")
      continue
    }

    if (/^h[1-6]$/.test(blockTagName)) {
      // ATX headings cannot represent a physical hard break. Persist the safe
      // HTML heading through the existing rich-content serializer instead.
      if (markdownBlock.querySelector("br")) {
        blocks.push(markdownStyledHtmlElementSource(markdownBlock))
        continue
      }
      const level = Math.min(Number(blockTagName.slice(1)), 6)
      const setextUnderline =
        markdownBlock instanceof HTMLElement
          ? markdownBlock.dataset.markdownSetext
          : undefined
      if (setextUnderline !== undefined) {
        blocks.push(
          `${markdownTextFromElement(markdownBlock)}\n${setextUnderline}`.trimEnd()
        )
        continue
      }
      blocks.push(
        `${"#".repeat(level)} ${markdownTextFromElement(markdownBlock).replace(/\s*\n\s*/g, " ")}`.trimEnd()
      )
      continue
    }

    if (blockTagName === "ul" || blockTagName === "ol") {
      const orderedStart =
        blockTagName === "ol"
          ? Number.parseInt(markdownBlock.getAttribute("start") ?? "1", 10)
          : 1
      const safeOrderedStart = Number.isSafeInteger(orderedStart)
        ? orderedStart
        : 1
      const recordedDelimiter = markdownBlock.getAttribute(
        "data-markdown-list-delimiter"
      )
      const orderedDelimiter =
        recordedDelimiter === ")" || recordedDelimiter === "."
          ? recordedDelimiter
          : "."
      const recordedBullet = markdownBlock.getAttribute(
        "data-markdown-list-bullet"
      )
      const unorderedBullet =
        recordedBullet === "-" ||
        recordedBullet === "+" ||
        recordedBullet === "*"
          ? recordedBullet
          : "-"
      const listItemMarkdown = (item: Element) =>
        item.closest("[data-markdown-standard]") &&
        item.querySelector(
          ":scope > p,:scope > ul,:scope > ol,:scope > blockquote,:scope > pre"
        )
          ? editableElementToMarkdown(item as HTMLElement)
          : markdownTextFromElement(item)
      const items = Array.from(markdownBlock.children)
        .filter((item) => item.tagName.toLowerCase() === "li")
        .map((item, index) => {
          if (blockTagName === "ol") {
            const prefix = `${safeOrderedStart + index}${orderedDelimiter} `
            return `${prefix}${listItemMarkdown(item).replace(/\n/g, `\n${" ".repeat(prefix.length)}`)}`
          }

          const taskInput = item.querySelector<HTMLInputElement>(
            "input[data-markdown-task]"
          )
          if (taskInput) {
            const marker = taskInput.checked ? "[x]" : "[ ]"
            const prefix = `- ${marker} `
            return `${prefix}${markdownTextFromElement(item)
              .trimStart()
              .replace(/\n/g, `\n${" ".repeat(prefix.length)}`)}`.trimEnd()
          }

          return `${unorderedBullet} ${listItemMarkdown(item).replace(/\n/g, "\n  ")}`
        })
      blocks.push(
        `${child.previousElementSibling?.matches("ul,ol") && !child.hasAttribute("data-markdown-standard") ? "\n" : ""}${items.join("\n")}`
      )
      continue
    }

    if (blockTagName === "blockquote") {
      blocks.push(
        `> ${(markdownBlock.hasAttribute("data-markdown-standard") ? editableElementToMarkdown(markdownBlock as HTMLElement) : markdownTextFromElement(markdownBlock)).replace(/\n/g, "\n> ")}`.trimEnd()
      )
      continue
    }

    if (blockTagName === "pre") {
      blocks.push(markdownCodeBlockFromElement(markdownBlock))
      continue
    }

    if (blockTagName === "table") {
      const headerCellElements = Array.from(
        markdownBlock.querySelectorAll<HTMLTableCellElement>("thead th")
      )
      const headerCells = headerCellElements.map(markdownTextFromElement)
      const bodyRows = Array.from(
        markdownBlock.querySelectorAll<HTMLTableRowElement>("tbody tr")
      ).map((row) =>
        Array.from(row.querySelectorAll<HTMLTableCellElement>("td")).map(
          (cell) => escapeMarkdownTablePipes(markdownTextFromElement(cell))
        )
      )
      if (headerCells.length === 0) continue

      const header = `| ${headerCells.map(escapeMarkdownTablePipes).join(" | ")} |`
      const separator = `| ${headerCellElements
        .map((cell) => {
          const alignment = cell.dataset.markdownAlignment
          if (alignment === "left") return ":---"
          if (alignment === "center") return ":---:"
          if (alignment === "right") return "---:"
          return "---"
        })
        .join(" | ")} |`
      const rows = bodyRows.map(
        (row) =>
          `| ${headerCells.map((_, index) => row[index] ?? "").join(" | ")} |`
      )
      blocks.push([header, separator, ...rows].join("\n"))
      continue
    }

    const text = markdownTextFromNode(markdownBlock)
    blocks.push(text === "\n" ? "" : text)
  }

  return blocks
    .filter(
      (block, index) => block !== "" || index === 0 || blocks[index - 1] !== ""
    )
    .join(
      root.closest("[data-markdown-standard]") ||
        Array.from(root.children).some((child) =>
          child.hasAttribute("data-markdown-standard")
        )
        ? "\n\n"
        : "\n"
    )
}

export const orderedListStartFromMarker = (marker: string) => {
  const match = /^(\d+)\.\s?$/.exec(marker)
  if (!match) return null
  const start = Number.parseInt(match[1], 10)
  return Number.isSafeInteger(start) ? start : null
}

export const splitListAroundItem = (item: HTMLElement) => {
  const list = item.parentElement
  if (!list || item.tagName.toLowerCase() !== "li") return null
  const tagName = list.tagName.toLowerCase()
  if (tagName !== "ul" && tagName !== "ol") return null

  const itemIndex = Array.from(list.children).indexOf(item)
  const trailingList = list.cloneNode(false) as HTMLElement
  while (item.nextElementSibling) trailingList.append(item.nextElementSibling)
  item.remove()

  if (tagName === "ol" && trailingList.children.length > 0) {
    const start = Number.parseInt(list.getAttribute("start") ?? "1", 10)
    const safeStart = Number.isSafeInteger(start) ? start : 1
    trailingList.setAttribute("start", String(safeStart + itemIndex + 1))
  }

  const paragraph = makeEmptyEditableElement("p")
  list.after(paragraph)
  if (trailingList.children.length > 0) paragraph.after(trailingList)
  if (list.children.length === 0) list.remove()
  return paragraph
}

export const editorDittoLinkButtonFromTarget = (target: EventTarget | null) =>
  target instanceof Element
    ? target.closest<HTMLButtonElement>(".ditto-link-button")
    : null

const artifactImageRequestGenerations = new WeakMap<HTMLImageElement, number>()

const supersedeArtifactImageRequest = (image: HTMLImageElement) => {
  artifactImageRequestGenerations.set(
    image,
    (artifactImageRequestGenerations.get(image) ?? 0) + 1
  )
}

export const beginArtifactImageRequest = (
  root: HTMLElement,
  image: HTMLImageElement,
  markdownSrc: string
) => {
  supersedeArtifactImageRequest(image)
  const generation = artifactImageRequestGenerations.get(image)
  return () =>
    root.contains(image) &&
    image.dataset.markdownSrc === markdownSrc &&
    artifactImageRequestGenerations.get(image) === generation
}

export const MarkdownWysiwygEditor: Component<{
  content: string
  setContent: (value: string) => void
  onSave: () => void | Promise<void>
  restoreToken: number
  imageHydrationToken: number
  focusToken?: number
  canEdit: boolean
  /** Opt-in manual tools; legacy surfaces retain their existing chrome. */
  ariaLabel?: string
  showToolbar?: boolean
  documentLayout?: boolean
  resolveArtifactImageURL?: ArtifactImageURLResolver
  loadArtifactImageURL?: ArtifactImageURLLoader
}> = (props) => {
  const t = useT()
  const editorMessages = (): MarkdownWysiwygEditorMessages => ({
    toggleTask: t(msg("Toggle task")),
    loadingImageArtifact: t(msg("Loading image artifact")),
  })
  let renderedMarkdown = ""
  let appliedRestoreToken = untrack(() => props.restoreToken)
  let appliedImageHydrationToken = untrack(() => props.imageHydrationToken)
  let appliedFocusToken = 0
  // eslint-disable-next-line no-unassigned-vars -- Solid ref binding assigns this in JSX
  let editorRef: HTMLDivElement | undefined

  // Ditto-link buttons inside the editor are contenteditable=false. Reuse
  // the same viewer hooks the read-only MarkdownRenderer uses so clicking
  // a subject/memory/artifact link in the editor opens the corresponding
  // panel.
  const { viewArtifact } = useArtifactViewer()
  const followDesktopLink = useDesktopAppLink()
  const { viewMemory } = useMemoryViewer()
  const { viewSubjectById } = useSubjectViewer()

  const editorHasFocus = () => {
    if (
      !editorRef ||
      typeof document === "undefined" ||
      typeof window === "undefined"
    ) {
      return false
    }
    const selection = window.getSelection()
    return (
      document.activeElement === editorRef ||
      !!(selection?.anchorNode && editorRef.contains(selection.anchorNode))
    )
  }

  const tools = createMarkdownEditorTools({
    root: () => editorRef,
    enabled: () => !!props.showToolbar,
    canEdit: () => props.canEdit,
    sync: () => syncFromEditor(),
  })
  const documentLayout = () => !!(props.documentLayout || props.showToolbar)

  const replaceBlock = (block: HTMLElement, replacement: HTMLElement) => {
    block.replaceWith(replacement)
    setCaretAtEnd(replacement)
    syncFromEditor()
  }

  const applyMarkdownShortcut = (event: KeyboardEvent) => {
    if (!editorRef || event.key !== " ") return false
    const block = getEditableMarkdownBlock(editorRef)
    if (!block) return false
    const tagName = block.tagName.toLowerCase()
    if (tagName !== "p" && tagName !== "blockquote") return false
    const before = textBeforeCaretIn(block)
    const after = textAfterCaretIn(block)
    if (after.trim() !== "") return false

    const heading = /^(#{1,6})$/.exec(before)
    if (heading) {
      event.preventDefault()
      replaceBlock(block, makeEmptyEditableElement(`h${heading[1].length}`))
      return true
    }

    if (before === "-" || before === "*") {
      event.preventDefault()
      const list = document.createElement("ul")
      const item = makeEmptyEditableElement("li")
      list.append(item)
      block.replaceWith(list)
      setCaretAtEnd(item)
      syncFromEditor()
      return true
    }

    const orderedStart = orderedListStartFromMarker(before)
    if (orderedStart !== null) {
      event.preventDefault()
      const list = document.createElement("ol")
      list.start = orderedStart
      const item = makeEmptyEditableElement("li")
      list.append(item)
      block.replaceWith(list)
      setCaretAtEnd(item)
      syncFromEditor()
      return true
    }

    if (before === ">") {
      event.preventDefault()
      replaceBlock(block, makeEmptyEditableElement("blockquote"))
      return true
    }

    if (before === "```") {
      event.preventDefault()
      const pre = document.createElement("pre")
      const code = makeEmptyEditableElement("code")
      pre.append(code)
      block.replaceWith(pre)
      setCaretAtEnd(code)
      syncFromEditor()
      return true
    }

    return false
  }

  const applyMarkdownInputShortcut = () => {
    if (!editorRef) return false
    const block = getEditableMarkdownBlock(editorRef)
    if (!block) return false
    const tagName = block.tagName.toLowerCase()
    if (tagName !== "p" && tagName !== "blockquote") return false

    const text = markdownTextFromNode(block)
    const heading = /^(#{1,6})\s$/.exec(text)
    if (heading) {
      replaceBlock(block, makeEmptyEditableElement(`h${heading[1].length}`))
      return true
    }

    if (text === "- " || text === "* ") {
      const list = document.createElement("ul")
      const item = makeEmptyEditableElement("li")
      list.append(item)
      block.replaceWith(list)
      setCaretAtEnd(item)
      syncFromEditor()
      return true
    }

    const orderedStart = orderedListStartFromMarker(text)
    if (orderedStart !== null) {
      const list = document.createElement("ol")
      list.start = orderedStart
      const item = makeEmptyEditableElement("li")
      list.append(item)
      block.replaceWith(list)
      setCaretAtEnd(item)
      syncFromEditor()
      return true
    }

    if (text === "> ") {
      replaceBlock(block, makeEmptyEditableElement("blockquote"))
      return true
    }

    if (text === "``` ") {
      const pre = document.createElement("pre")
      const code = makeEmptyEditableElement("code")
      pre.append(code)
      block.replaceWith(pre)
      setCaretAtEnd(code)
      syncFromEditor()
      return true
    }

    return false
  }

  const applyInlineMarkdownShortcut = () => {
    if (!editorRef) return false
    const block = getEditableMarkdownBlock(editorRef)
    if (!block || block.querySelector("input[data-markdown-task]")) return false

    const tagName = block.tagName.toLowerCase()
    if (tagName === "pre") return false

    const before = textBeforeCaretIn(block)
    const after = textAfterCaretIn(block)
    if (after.trim() !== "" || !trailingInlineMarkdownPattern.test(before)) {
      return false
    }

    const nextHtml = inlineMarkdownToEditableHtml(
      markdownTextFromElement(block)
    )
    if (block.innerHTML === nextHtml) return false

    block.innerHTML = nextHtml
    setCaretAfterInlineBoundary(block)
    syncFromEditor()
    return true
  }

  const exitStructuredBlock = (event: KeyboardEvent) => {
    if (!editorRef || event.key !== "Enter") return false
    const block = getEditableMarkdownBlock(editorRef)
    if (!block) return false
    const tagName = block.tagName.toLowerCase()
    const before = textBeforeCaretIn(block)
    const after = textAfterCaretIn(block)
    if (after.trim() !== "") return false

    if (/^h[1-6]$/.test(tagName)) {
      event.preventDefault()
      const paragraph = makeEmptyEditableElement("p")
      block.after(paragraph)
      setCaretAtEnd(paragraph)
      syncFromEditor()
      return true
    }

    if (
      (tagName === "li" || tagName === "blockquote") &&
      before.trim() === ""
    ) {
      event.preventDefault()
      const parent = block.parentElement
      if (tagName === "li" && parent) {
        const splitParagraph = splitListAroundItem(block)
        if (!splitParagraph) return false
        setCaretAtEnd(splitParagraph)
      } else {
        const paragraph = makeEmptyEditableElement("p")
        block.after(paragraph)
        block.remove()
        setCaretAtEnd(paragraph)
      }
      syncFromEditor()
      return true
    }

    return false
  }

  const showHydratedArtifactImage = (image: HTMLImageElement, url: string) => {
    const figure = image.closest<HTMLElement>("figure[data-markdown-image]")
    const fallback = figure?.querySelector<HTMLElement>(
      "[data-artifact-image-fallback]"
    )
    image.src = url
    image.classList.remove("hidden")
    image.classList.add("block")
    fallback?.classList.add("hidden")
    fallback?.classList.remove("flex")
    if (figure) delete figure.dataset.artifactImagePending
  }

  const showArtifactImageFallback = (
    image: HTMLImageElement,
    message = t(msg("Image artifact preview is unavailable"))
  ) => {
    const figure = image.closest<HTMLElement>("figure[data-markdown-image]")
    const fallback = figure?.querySelector<HTMLElement>(
      "[data-artifact-image-fallback]"
    )
    if (!fallback) return
    image.classList.add("hidden")
    image.classList.remove("block")
    fallback.textContent = message
    fallback.classList.remove("hidden")
    fallback.classList.add("flex")
    if (figure) delete figure.dataset.artifactImagePending
  }

  const hydrateArtifactImages = () => {
    if (!editorRef) return
    const images = Array.from(
      editorRef.querySelectorAll<HTMLImageElement>(artifactImageSelector)
    )
    for (const image of images) {
      const markdownSrc = image.dataset.markdownSrc
      if (!markdownSrc) continue
      const resolvedURL = props.resolveArtifactImageURL?.(markdownSrc)
      if (resolvedURL) {
        supersedeArtifactImageRequest(image)
        showHydratedArtifactImage(image, resolvedURL)
        continue
      }
      const parsed = parseDittoLink(markdownSrc)
      if (
        !parsed ||
        parsed.kind !== "artifact" ||
        !isValidArtifactID(parsed.id)
      ) {
        supersedeArtifactImageRequest(image)
        showArtifactImageFallback(
          image,
          t(msg("Image artifact link is invalid"))
        )
        continue
      }
      const loadArtifactImageURL = props.loadArtifactImageURL
      if (!loadArtifactImageURL) continue
      const requestIsCurrent = beginArtifactImageRequest(
        editorRef,
        image,
        markdownSrc
      )
      void loadArtifactImageURL(markdownSrc)
        .then((loadedURL) => {
          if (!requestIsCurrent()) return
          if (!loadedURL) {
            showArtifactImageFallback(
              image,
              t(msg("Image artifact preview is unavailable"))
            )
            return
          }
          showHydratedArtifactImage(image, loadedURL)
        })
        .catch(() => {
          if (!requestIsCurrent()) return
          showArtifactImageFallback(
            image,
            t(msg("Image artifact preview is unavailable"))
          )
        })
    }
  }

  createEffect(
    () =>
      [
        props.content,
        props.restoreToken,
        props.imageHydrationToken,
        props.focusToken ?? 0,
        props.canEdit,
      ] as const,
    ([content, restoreToken, _imageHydrationToken, focusToken, canEdit]) => {
      const shouldRestore = restoreToken !== appliedRestoreToken
      const shouldHydrateImages =
        _imageHydrationToken !== appliedImageHydrationToken
      const shouldFocus = canEdit && focusToken !== appliedFocusToken
      const editorIsEmpty = editorRef?.childNodes.length === 0
      if (
        !editorRef ||
        (!editorIsEmpty &&
          content === renderedMarkdown &&
          !shouldRestore &&
          !shouldHydrateImages)
      ) {
        return
      }
      if (typeof document === "undefined") return
      if (shouldHydrateImages) {
        appliedImageHydrationToken = _imageHydrationToken
        hydrateArtifactImages()
        if (!shouldRestore && content === renderedMarkdown) return
      }
      if (editorHasFocus() && !shouldRestore) {
        renderedMarkdown = editableElementToMarkdown(editorRef)
        return
      }
      tools.reset()
      editorRef.innerHTML = markdownToEditableHtml(
        content,
        props.resolveArtifactImageURL,
        editorMessages()
      )
      hydrateArtifactImages()
      renderedMarkdown = content
      tools.refreshContent()
      appliedRestoreToken = restoreToken
      if (canEdit && (shouldRestore || shouldFocus)) {
        appliedFocusToken = focusToken
        setCaretAtEnd(editorRef)
      }
    }
  )

  createEffect(
    () => [props.focusToken ?? 0, props.canEdit] as const,
    ([focusToken, canEdit]) => {
      if (!editorRef || !canEdit || focusToken === appliedFocusToken) return
      appliedFocusToken = focusToken
      if (typeof window === "undefined") return
      const frame = window.requestAnimationFrame(() => setCaretAtEnd(editorRef))
      return () => window.cancelAnimationFrame(frame)
    }
  )

  const syncFromEditor = () => {
    if (!editorRef) return
    normalizeEditableMarkdownDOM(editorRef)
    const nextContent = editableElementToMarkdown(editorRef)
    renderedMarkdown = nextContent
    props.setContent(nextContent)
    tools.refreshContent()
  }

  const handleMarkdownPaste = (event: ClipboardEvent) => {
    if (!editorRef || !props.canEdit) return
    const markdown = event.clipboardData?.getData("text/plain") ?? ""
    const html = event.clipboardData?.getData("text/html") ?? ""
    const richImagePaste = clipboardHTMLHasImage(html)
    if (
      !richImagePaste &&
      (!markdown || !shouldInsertMarkdownPaste(editorRef, markdown))
    ) {
      if (!html) return
      // Never as it is: a style sheet or a background would load at once.
      event.preventDefault()
      insertCleanHTML(html)
      return
    }
    if (html) event.preventDefault()
    if (!markdown) return
    if (!insertMarkdownPaste(editorRef, markdown, editorMessages())) {
      if (html) insertCleanHTML(html)
      return
    }
    event.preventDefault()
    hydrateArtifactImages()
    syncFromEditor()
  }

  // Moving the editor's own text stays with the browser. Anything else that is
  // dropped goes in like a formatted paste.
  let dragged: Node | null = null
  const handleDrop = (event: DragEvent) => {
    const html = event.dataTransfer?.getData("text/html") ?? ""
    const own = !!dragged && !!editorRef?.contains(dragged)
    dragged = null
    if (own || !html) return
    event.preventDefault()
    if (!editorRef || !props.canEdit) return
    const caret = caretAt(event.clientX, event.clientY)
    editorRef.focus()
    if (caret && editorRef.contains(caret.startContainer)) {
      const selection = window.getSelection()
      selection?.removeAllRanges()
      selection?.addRange(caret)
    }
    insertCleanHTML(html)
  }

  return (
    <div
      class={cn(
        "flex h-full min-h-0 cursor-text flex-col overflow-auto overscroll-contain bg-background px-5 pb-40 pt-4 sm:px-8 sm:pb-44 sm:pt-6",
        documentLayout() && "document-editor"
      )}
      style={{
        "touch-action": "pan-y",
        "-webkit-overflow-scrolling": "touch",
      }}
    >
      <Show when={props.showToolbar}>
        <MarkdownEditorToolbar tools={tools} canEdit={props.canEdit} />
        <MarkdownEditorPopover tools={tools} canEdit={props.canEdit} />
      </Show>
      <div class={documentLayout() ? "document-content-scroll" : "contents"}>
        <div
          ref={editorRef}
          contenteditable={props.canEdit ? "true" : "false"}
          style={{ zoom: documentLayout() ? `${tools.zoom()}%` : undefined }}
          role="textbox"
          aria-label={props.ariaLabel ?? t(msg("Markdown artifact content"))}
          aria-multiline="true"
          spellcheck="true"
          onPaste={handleMarkdownPaste}
          onDragStart={(event) => {
            dragged = event.target instanceof Node ? event.target : null
          }}
          onDragEnd={() => {
            dragged = null
          }}
          onDrop={handleDrop}
          onInput={() => {
            if (applyMarkdownInputShortcut()) return
            if (applyInlineMarkdownShortcut()) return
            syncFromEditor()
          }}
          onClick={(event) => {
            const target = event.target
            if (target instanceof Element) {
              const gate = target.closest("button")
                ? target.closest(externalImageGateSelector)
                : null
              if (gate) {
                event.preventDefault()
                event.stopPropagation()
                loadExternalEditorImage(gate)
                return
              }
              const dittoButton = editorDittoLinkButtonFromTarget(target)
              if (dittoButton) {
                event.preventDefault()
                event.stopPropagation()
                const kind = dittoButton.dataset.dittoKind
                const id = dittoButton.dataset.dittoId
                if (id) {
                  if (kind === "artifact") {
                    const ownerAgentId = dittoButton.dataset.agentid
                    if (ownerAgentId) viewArtifact(id, ownerAgentId)
                    else viewArtifact(id)
                  } else if (kind === "subject") void viewSubjectById(id)
                  else if (kind === "memory") void viewMemory(id)
                }
                return
              }
              // Regular markdown links: contenteditable treats anchor clicks
              // as selection rather than navigation, so open them explicitly.
              // data-markdown-link marks anchors that came from a [text](href)
              // source span — not arbitrary <a> the user might paste in.
              const editorLink = target.closest<HTMLAnchorElement>(
                "a[data-markdown-link]"
              )
              if (editorLink?.href) {
                event.stopPropagation()
                if (!props.canEdit && followDesktopLink(event)) return
                event.preventDefault()
                if (props.showToolbar && props.canEdit)
                  tools.openLink(editorLink)
                else
                  window.open(editorLink.href, "_blank", "noopener,noreferrer")
                return
              }
            }
            if (
              target instanceof HTMLInputElement &&
              target.matches("input[data-markdown-task]")
            ) {
              syncFromEditor()
            }
          }}
          onBlur={syncFromEditor}
          onKeyDown={(event) => {
            if (
              props.showToolbar &&
              props.canEdit &&
              event.key === "Tab" &&
              !event.metaKey &&
              !event.ctrlKey &&
              !event.altKey &&
              moveEditorTableCell(event.currentTarget, event.shiftKey)
            ) {
              event.preventDefault()
              tools.refresh()
              return
            }
            if (
              props.showToolbar &&
              props.canEdit &&
              (event.metaKey || event.ctrlKey) &&
              event.key.toLowerCase() === "k"
            ) {
              event.preventDefault()
              tools.openLink()
              return
            }
            if (applyMarkdownShortcut(event)) return
            if (exitStructuredBlock(event)) return
            handleArtifactSaveShortcut(event, syncFromEditor, props.onSave)
          }}
          class={cn(
            "artifact-markdown-preview mx-auto min-h-full w-full max-w-3xl flex-1 cursor-text text-sm leading-6 after:block after:h-40 after:content-[''] lg:max-w-none sm:after:h-44",
            markdownEditorFocusClasses,
            "[&>*:first-child]:mt-0 [&>*:last-child]:mb-0 [&>blockquote]:border-l [&>blockquote]:border-border [&>blockquote]:pl-4 [&>blockquote]:text-muted-foreground",
            "[&>h1]:mb-2 [&>h1]:mt-4 [&>h1]:text-2xl [&>h1]:font-bold [&>h2]:mb-1.5 [&>h2]:mt-3 [&>h2]:text-xl [&>h2]:font-semibold [&>h3]:mb-1 [&>h3]:mt-3 [&>h3]:text-base [&>h3]:font-semibold",
            "[&>ol]:my-2 [&>ol]:list-decimal [&>ol]:pl-6 [&>p]:my-1.5 [&>ul]:my-2 [&>ul]:list-disc [&>ul]:pl-6",
            "[&>h1+p]:mt-1 [&>h2+p]:mt-1 [&>h3+p]:mt-1 [&>h1+ul]:mt-1 [&>h2+ul]:mt-1 [&>h3+ul]:mt-1 [&>h1+ol]:mt-1 [&>h2+ol]:mt-1 [&>h3+ol]:mt-1",
            "[&_li]:my-0.5 [&_li>p]:my-0",
            "[&_input[data-markdown-task]]:mr-2 [&_input[data-markdown-task]]:cursor-pointer [&_input[data-markdown-task]]:align-middle [&_li:has(input[data-markdown-task])]:list-none"
          )}
        />
      </div>
      <Show when={documentLayout()}>
        <footer class="document-status">
          <span>
            {tools.wordCount() === 1
              ? t(msg("1 word"))
              : t(msg("{{count}} words"), { count: tools.wordCount() })}
          </span>
          <select
            class="document-status-zoom"
            aria-label={t(msg("Zoom"))}
            value={tools.zoom()}
            onChange={(event) =>
              tools.setZoom(Number(event.currentTarget.value))
            }
          >
            <For each={[75, 100, 125, 150]}>
              {(zoom) => <option value={zoom}>{zoom}%</option>}
            </For>
          </select>
        </footer>
      </Show>
    </div>
  )
}

export const handleArtifactSaveShortcut = (
  event: Pick<
    KeyboardEvent,
    "key" | "metaKey" | "ctrlKey" | "altKey" | "preventDefault"
  >,
  syncDraft: () => void,
  save: () => void | Promise<void>
): boolean => {
  if (
    event.altKey ||
    event.key.toLowerCase() !== "s" ||
    (!event.metaKey && !event.ctrlKey)
  ) {
    return false
  }
  event.preventDefault()
  syncDraft()
  void save()
  return true
}
