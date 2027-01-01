import { queryData } from "@/lib/queryData"
import DOMPurify, { type Config as DOMPurifyConfig } from "dompurify"
import { marked, Marked, type Token, type Tokens } from "marked"
import { closeStreamingMarkdown } from "@/lib/streamingMarkdown"
import {
  createEffect,
  createMemo,
  createRenderEffect,
  createSignal,
  For,
  onCleanup,
  Show,
} from "solid-js"
import { Portal } from "@solidjs/web"
import {
  BlockHtmlCache,
  type InlineLexState,
  lexBlocks,
  patchMarkdownBlocks,
  type PlacedBlock,
  spliceTableRows,
} from "@/lib/markdownBlocks"
import { watchTableEdges } from "@/lib/scrollEdges"
import { toast } from "@/lib/toast"
import {
  externalImageLabel,
  isFirstPartyAutoLoadImageSrc,
} from "@/lib/trustedImageUrl"
import { msg, useT } from "@/i18n"
import { useArtifactViewer } from "@/hooks/useArtifactViewer"
import { useDesktopAppLink } from "@/hooks/useDesktopAppLink"
import { useMemoryViewer } from "@/hooks/useMemoryViewer"
import { useSubjectViewer } from "@/hooks/useSubjectViewer"
import { copyTextToClipboard } from "@/lib/clipboard"
import {
  type DittoLinkKind,
  parseDittoLink,
  parseDittoLinkInCode,
} from "@/lib/ditto-links"
import { HapticPattern, triggerHaptic } from "@/lib/haptics"
import { brandedConnectorsVersion } from "@/lib/brandedConnectors"
import {
  type ContextMentionKind,
  decorateContextMentionsForMarkdown,
  resolveContextMentionDisplay,
} from "@/lib/contextMentionPresentation"
import { artifactMentionId } from "@/lib/contextMentions"
import {
  type Footnotes,
  markdownFootnotes,
  numberFootnotes,
  renderFootnotes,
  withFootnotes,
  writeOutFootnotes,
} from "@/lib/markdownFootnotes"
import { markdownMath, mathRendererReady, withMath } from "@/lib/markdownMath"
import { typedListMarker, TypedTextTokenizer } from "@/lib/typedMarkdown"
import { useArtifactMention } from "@/hooks/useArtifactMention"
import { useMemoryShare } from "@/hooks/useMemoryShare"
import { useAgentMentionName } from "@/hooks/useAgentMentionName"
import { useWorkflowMentionName } from "@/hooks/useWorkflowMentionName"
import { isShareId } from "@/lib/memoryLinks"
import { ArtifactMentionPreview } from "@/components/ArtifactMentionPreview"
import { LinkPreviewCard } from "@/components/chat-message/LinkPreviewCard"
import { InlineLinkPreviewPopover } from "@/components/chat-message/InlineLinkPreviewPopover"
import {
  buildCompactLinkFallback,
  formatLinkTail,
  isCustomLinkLabel,
  isPreviewableLinkUrl,
} from "@/lib/linkPreview"
import "./MarkdownRenderer.css"

// Markup parsed here is never inserted as-is: elements created in this inert
// document do not fetch images or run inline handlers, unlike a detached
// element owned by the live document.
const inertDocument = document.implementation.createHTMLDocument("")

// Reusable elements for HTML escaping/unescaping (avoids allocation on each call)
const escapeDiv = document.createElement("div")
// Text-node escaping only: it leaves quotes alone, so never use it inside an
// attribute value. Use escapeHtmlAttribute there.
const escapeHtml = (text: string) => {
  escapeDiv.textContent = text
  return escapeDiv.innerHTML
}
const escapeHtmlAttribute = (text: string) =>
  escapeHtml(text).replace(/"/g, "&quot;").replace(/'/g, "&#39;")

const normalizeCodeLanguage = (language?: string | null) => {
  const trimmed = (language ?? "").trim().split(/\s+/)[0] ?? ""
  return trimmed.replace(/[^a-zA-Z0-9_+.#-]/g, "").slice(0, 32)
}

const unescapeTextarea = document.createElement("textarea")
const unescapeHtml = (html: string) => {
  unescapeTextarea.innerHTML = html
  return unescapeTextarea.value
}

// Plain-text extraction for the blockquote copy button: block boundaries and
// <br>s become newlines so multi-paragraph quotes copy readably.
const quoteTextContainer = inertDocument.createElement("div")
const extractQuotePlainText = (html: string) => {
  quoteTextContainer.innerHTML = html
  writeOutFootnotes(quoteTextContainer)
  quoteTextContainer
    .querySelectorAll("br")
    .forEach((br) => br.replaceWith("\n"))
  quoteTextContainer
    .querySelectorAll("p, li, blockquote, pre, h1, h2, h3, h4, h5, h6")
    .forEach((block) => block.append("\n"))
  const text = quoteTextContainer.textContent ?? ""
  quoteTextContainer.innerHTML = ""
  return text.replace(/\n{3,}/g, "\n\n").trim()
}

// Copy buttons read their payload from the rendered DOM at click time rather
// than from a data- attribute: the final DOMPurify pass strips attributes whose
// value looks like markup (`-->`, `]>`, `</script>`), which is ordinary code.
export const copyButtonPayload = (button: HTMLElement): string | null => {
  if (button.matches(".quote-copy-button")) {
    const quote = button
      .closest(".blockquote-wrapper")
      ?.querySelector(":scope > blockquote")
    return quote ? extractQuotePlainText(quote.innerHTML) : null
  }
  const code = button.matches(".inline-copy-button")
    ? button.closest(".inline-code-container")?.querySelector(":scope > code")
    : button
        .closest(".code-block-wrapper")
        ?.querySelector(":scope > .code-container code")
  return code?.textContent ?? null
}

const escapedSafeHtmlTagPattern =
  /&lt;(\/?)(span|div|mark|b|strong|i|em|u|s|del|strike|br|p|h[1-6]|ul|ol|li|blockquote|table|thead|tbody|tr|th|td|hr|a|code|pre)\b([^\n]*?)&gt;/gi

export const decodeEscapedSafeMarkdownHtml = (markdown: string) =>
  markdown.replace(
    escapedSafeHtmlTagPattern,
    (_match, closingSlash: string, tagName: string, attrs: string) =>
      `<${closingSlash}${tagName}${unescapeHtml(attrs)}>`
  )

const styledHtmlTags = new Set([
  "SPAN",
  "DIV",
  "MARK",
  "B",
  "STRONG",
  "I",
  "EM",
  "U",
  "S",
  "DEL",
  "STRIKE",
  "BR",
  "P",
  "H1",
  "H2",
  "H3",
  "H4",
  "H5",
  "H6",
  "UL",
  "OL",
  "LI",
  "BLOCKQUOTE",
  "TABLE",
  "THEAD",
  "TBODY",
  "TR",
  "TH",
  "TD",
  "HR",
  "A",
  "CODE",
  "PRE",
])

const stylableHtmlTags = new Set([
  "SPAN",
  "DIV",
  "MARK",
  "P",
  "H1",
  "H2",
  "H3",
  "H4",
  "H5",
  "H6",
  "LI",
  "BLOCKQUOTE",
  "TH",
  "TD",
])

const safeColorPattern =
  /^(#[0-9a-f]{3,8}|rgba?\(\s*\d{1,3}\s*,\s*\d{1,3}\s*,\s*\d{1,3}(?:\s*,\s*(?:0|1|0?\.\d+))?\s*\)|hsla?\(\s*[\d.]+(?:deg|rad|turn)?\s*,\s*[\d.]+%\s*,\s*[\d.]+%(?:\s*,\s*(?:0|1|0?\.\d+))?\s*\)|var\(--[a-z0-9-]+\)|currentColor)$/i

const safeGradientPattern =
  /^linear-gradient\(\s*(?:to\s+(?:top|right|bottom|left)(?:\s+(?:top|right|bottom|left))?|-?\d+(?:deg|rad|turn)|#[0-9a-f]{3,8}|rgba?\([^)]+\)|hsla?\([^)]+\)|var\(--[a-z0-9-]+\)|[a-z]+)(?:\s*,\s*(?:#[0-9a-f]{3,8}|rgba?\([^)]+\)|hsla?\([^)]+\)|var\(--[a-z0-9-]+\)|[a-z]+)(?:\s+\d{1,3}%)?){1,}\s*\)$/i

const safeLengthPattern =
  /^(?:0?\.\d+|1(?:\.\d+)?|2(?:\.0)?)rem$|^(?:0?\.\d+|1(?:\.\d+)?|2(?:\.0)?)em$|^(?:1[0-9]|2[0-4])px$/i

// Document headings and the native font picker need larger type than inline
// styling; keep the wider pixel range specific to font-size.
const safeFontPixelSizePattern = /^(?:[89]|[1-8][0-9]|9[0-6])px$/i

const safeFontFamilies = new Map([
  ["arial", "Arial"],
  ["georgia", "Georgia"],
  ["courier new", '"Courier New"'],
  ["inter", "Inter"],
  ["open sans", '"Open Sans"'],
  ["nunito", "Nunito"],
  ["lora", "Lora"],
  ["playfair display", '"Playfair Display"'],
  ["source serif 4", '"Source Serif 4"'],
  ["jetbrains mono", '"JetBrains Mono"'],
  ["ditto brand local", '"Ditto Brand Local"'],
  ["system-ui", "system-ui"],
  ["serif", "serif"],
  ["sans-serif", "sans-serif"],
  ["monospace", "monospace"],
])

const sanitizeFontFamily = (value: string): string | null => {
  const families = value.split(",").map((family) => {
    const normalized = family.trim().replace(/^(["'])(.*)\1$/, "$2")
    return safeFontFamilies.get(normalized.toLowerCase())
  })
  return families.every(Boolean) ? families.join(", ") : null
}

const sanitizeStyleDeclaration = (property: string, value: string) => {
  const normalizedProperty = property.trim().toLowerCase()
  const normalizedValue = value.trim()
  const lowerValue = normalizedValue.toLowerCase()

  if (!normalizedValue || lowerValue.includes("url(")) return null

  if (
    normalizedProperty === "line-height" &&
    /^(?:[12](?:\.\d+)?|3(?:\.0+)?)$/.test(normalizedValue)
  ) {
    return `line-height: ${Number(normalizedValue)}`
  }

  if (normalizedProperty === "font-family") {
    const family = sanitizeFontFamily(normalizedValue)
    return family ? `font-family: ${family}` : null
  }

  if (
    normalizedProperty === "text-align" &&
    ["left", "center", "right", "justify"].includes(lowerValue)
  ) {
    return `text-align: ${lowerValue}`
  }

  if (
    ["color", "background-color"].includes(normalizedProperty) &&
    (safeColorPattern.test(normalizedValue) || lowerValue === "transparent")
  ) {
    return `${normalizedProperty}: ${normalizedValue}`
  }

  if (
    normalizedProperty === "background" &&
    safeGradientPattern.test(normalizedValue)
  ) {
    return `${normalizedProperty}: ${normalizedValue}`
  }

  if (
    ["background-clip", "-webkit-background-clip"].includes(
      normalizedProperty
    ) &&
    lowerValue === "text"
  ) {
    return `${normalizedProperty}: text`
  }

  if (
    normalizedProperty === "-webkit-text-fill-color" &&
    (safeColorPattern.test(normalizedValue) || lowerValue === "transparent")
  ) {
    return `${normalizedProperty}: ${normalizedValue}`
  }

  if (
    normalizedProperty === "font-size" &&
    (safeLengthPattern.test(normalizedValue) ||
      safeFontPixelSizePattern.test(normalizedValue))
  ) {
    return `${normalizedProperty}: ${normalizedValue}`
  }

  if (
    normalizedProperty === "font-style" &&
    ["italic", "normal"].includes(lowerValue)
  ) {
    return `${normalizedProperty}: ${lowerValue}`
  }

  if (
    normalizedProperty === "font-weight" &&
    /^(normal|bold|[1-9]00)$/.test(lowerValue)
  ) {
    return `${normalizedProperty}: ${lowerValue}`
  }

  if (
    normalizedProperty === "text-decoration" &&
    ["none", "underline", "line-through"].includes(lowerValue)
  ) {
    return `${normalizedProperty}: ${lowerValue}`
  }

  return null
}

const sanitizeInlineStyle = (style: string) =>
  style
    .split(";")
    .map((declaration) => {
      const separatorIndex = declaration.indexOf(":")
      if (separatorIndex === -1) return null

      return sanitizeStyleDeclaration(
        declaration.slice(0, separatorIndex),
        declaration.slice(separatorIndex + 1)
      )
    })
    .filter(Boolean)
    .join("; ")

const sanitizeStyledHtmlNode = (node: Node): string => {
  if (node.nodeType === Node.TEXT_NODE) {
    return escapeHtml(node.textContent ?? "")
  }

  if (!(node instanceof HTMLElement)) {
    return ""
  }

  const children = Array.from(node.childNodes)
    .map((child) => sanitizeStyledHtmlNode(child))
    .join("")

  // Styled blocks can contain the same internal links as ordinary Markdown.
  // Rebuild only canonical Ditto buttons, making repeated sanitization safe
  // without accepting arbitrary button attributes or event handlers.
  if (node.tagName === "BUTTON") {
    const kind = node.dataset.dittoKind
    const id = node.dataset.dittoId
    if (["artifact", "memory", "subject"].includes(kind ?? "") && id) {
      const label = node.querySelector("[data-ditto-link-label]")
      const labelHtml = label
        ? Array.from(label.childNodes).map(sanitizeStyledHtmlNode).join("")
        : children
      if (dittoLinksDisabled) {
        return labelHtml
      }
      return renderDittoLinkButton({
        kind: kind as DittoLinkKind,
        id,
        agentId: kind === "artifact" ? node.dataset.agentid : undefined,
        text: labelHtml,
        title: node.getAttribute("title"),
      })
    }
    return children
  }

  if (!styledHtmlTags.has(node.tagName)) {
    return children
  }

  const tagName = node.tagName.toLowerCase()
  if (tagName === "br" || tagName === "hr") return `<${tagName}>`

  if (tagName === "a") {
    const href = node.getAttribute("href") ?? ""
    const title = node.getAttribute("title")
    const dittoLink = parseDittoLink(href)
    if (dittoLink) {
      if (dittoLinksDisabled) {
        return children
      }
      return renderDittoLinkButton({ ...dittoLink, text: children, title })
    }
    if (!href || !isSafeLinkHref(href)) return children
    const titleAttribute = title ? ` title="${escapeHtmlAttribute(title)}"` : ""
    return `<a href="${escapeHtmlAttribute(href)}" target="_blank" rel="noopener noreferrer"${titleAttribute}>${children}</a>`
  }

  const style =
    stylableHtmlTags.has(node.tagName) && node.getAttribute("style")
      ? sanitizeInlineStyle(node.getAttribute("style") ?? "")
      : ""
  const styleAttribute = style ? ` style="${escapeHtmlAttribute(style)}"` : ""
  const classAttribute =
    node.tagName === "DIV"
      ? ' class="markdown-html-block"'
      : ["SPAN", "MARK"].includes(node.tagName)
        ? ' class="markdown-html-inline"'
        : ""

  const start = node.tagName === "OL" ? node.getAttribute("start") : null
  const startAttribute =
    start && /^[1-9]\d*$/.test(start) && Number.isSafeInteger(Number(start))
      ? ` start="${start}"`
      : ""

  return `<${tagName}${classAttribute}${styleAttribute}${startAttribute}>${children}</${tagName}>`
}

export const renderSafeStyledHtml = (html: string) => {
  const template = document.createElement("template")
  template.innerHTML = html

  return Array.from(template.content.childNodes)
    .map((node) => sanitizeStyledHtmlNode(node))
    .join("")
}

const styledHtmlElementPattern = /<(span|div|mark)\b([^>]*?)>([\s\S]*?)<\/\1>/gi

/** Sanitize styled HTML before marked parses it so inline tags keep their content. */
export const sanitizeStyledHtmlInMarkdown = (markdown: string) =>
  markdown.replace(styledHtmlElementPattern, (match) =>
    renderSafeStyledHtml(match)
  )

const inlineOpeningTagPattern = /^<([a-z][a-z0-9]*)\b/i
const inlineClosingTagPattern = /^<\/([a-z][a-z0-9]*)\s*>$/i

/**
 * Inline raw HTML reaches the renderer one tag at a time: "a <b>bold</b> word"
 * is the tokens `<b>`, `bold` and `</b>`. Rendering each tag as a whole
 * element would close `<b>` before its text, so an opening tag renders as the
 * sanitized element's opening tag alone and a closing tag as itself. The
 * block's final DOMPurify pass balances whatever is left open, so a tag can
 * never reach past the block it is in.
 */
const renderSafeInlineHtmlTag = (tag: string) => {
  const closing = inlineClosingTagPattern.exec(tag.trim())
  if (closing) {
    const name = closing[1]!.toUpperCase()
    return styledHtmlTags.has(name) && name !== "BR" && name !== "HR"
      ? `</${name.toLowerCase()}>`
      : ""
  }
  const rendered = renderSafeStyledHtml(tag)
  const name = inlineOpeningTagPattern.exec(tag.trim())?.[1]?.toLowerCase()
  const end = `</${name}>`
  // A tag the sanitizer rebuilt as something else (a Ditto link button) or
  // dropped is kept as rendered.
  return name && rendered.startsWith(`<${name}`) && rendered.endsWith(end)
    ? rendered.slice(0, -end.length)
    : rendered
}

const allowedLinkTextTags = new Set(["EM", "STRONG", "U"])
const disallowedLinkTextTags = new Set(["SCRIPT", "STYLE"])

const sanitizeLinkTextNode = (node: Node): string => {
  if (node.nodeType === Node.TEXT_NODE) {
    return escapeHtml(node.textContent ?? "")
  }

  if (!(node instanceof HTMLElement)) {
    return ""
  }

  if (disallowedLinkTextTags.has(node.tagName)) {
    return ""
  }

  const children = Array.from(node.childNodes)
    .map((child) => sanitizeLinkTextNode(child))
    .join("")

  if (!allowedLinkTextTags.has(node.tagName)) {
    return children
  }

  const tagName = node.tagName.toLowerCase()
  return `<${tagName}>${children}</${tagName}>`
}

// Separate Marked instance for parsing link text — does NOT have a custom link
// renderer, which prevents infinite recursion when the global marked instance's
// link renderer calls renderLinkText → parseInline → link renderer → ...
const linkTextParser = new Marked({ gfm: true, breaks: true })

const sanitizeLinkText = (html: string) => {
  const template = document.createElement("template")
  template.innerHTML = html

  return Array.from(template.content.childNodes)
    .map((node) => sanitizeLinkTextNode(node))
    .join("")
}

export const renderLinkText = (text: string) =>
  sanitizeLinkText(linkTextParser.parseInline(text) as string)

export const getAccessibleLinkText = (text: string) => {
  const template = document.createElement("template")
  template.innerHTML = renderLinkText(text)
  return (template.content.textContent ?? "").replace(/\s+/g, " ").trim()
}

const dittoLinkIcons: Record<DittoLinkKind, string> = {
  artifact:
    '<svg data-v2-icon="doc" aria-hidden="true" xmlns="http://www.w3.org/2000/svg" width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" class="artifact-link-icon"><path d="M6.6 4.6 H14.2 L17.4 7.8 V19.4 H6.6 Z"/><path d="M14.2 4.6 V7.8 H17.4"/></svg>',
  memory:
    '<svg data-v2-icon="bookmark" aria-hidden="true" xmlns="http://www.w3.org/2000/svg" width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" class="memory-link-icon"><path d="M6.6 4.6 H17.4 V19.4 L12 14.9 L6.6 19.4 Z"/></svg>',
  subject:
    '<svg data-v2-icon="graph" aria-hidden="true" xmlns="http://www.w3.org/2000/svg" width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" class="subject-link-icon"><rect x="9.75" y="3.3" width="4.5" height="4.5" fill="currentColor" stroke="none"/><rect x="3.5" y="16.2" width="4.5" height="4.5" fill="currentColor" stroke="none"/><rect x="16" y="16.2" width="4.5" height="4.5" fill="currentColor" stroke="none"/><path d="M10.7 7.8 L7 16.2 M13.3 7.8 L17 16.2 M8 18.45 H16"/></svg>',
}

const dittoLinkLabels: Record<DittoLinkKind, string> = {
  artifact: "Open artifact",
  memory: "View memory",
  subject: "View subject",
}

const blurButtonBeforePanelOpen = (button: HTMLButtonElement) => {
  button.blur()
}

export const renderDittoLinkButton = ({
  kind,
  id,
  text,
  title,
  agentId,
  extraAttributes = "",
}: {
  kind: DittoLinkKind
  id: string
  text: string
  title?: string | null
  agentId?: string
  /** Extra HTML attribute string spliced into the <button> opening tag.
      Caller is responsible for escaping. Used by the WYSIWYG editor to add
      contenteditable="false" and data-markdown-link for round-tripping. */
  extraAttributes?: string
}) => {
  const renderedText = renderLinkText(text)
  const accessibleText = escapeHtmlAttribute(getAccessibleLinkText(text))
  const escapedTitle = title ? ` title="${escapeHtmlAttribute(title)}"` : ""
  const escapedId = escapeHtmlAttribute(id)
  const escapedAgent = agentId
    ? ` data-agentid="${escapeHtmlAttribute(agentId)}"`
    : ""
  const className = `${kind}-link-button ditto-link-button`
  const dataAttribute =
    kind === "memory"
      ? `data-pairid="${escapedId}"`
      : kind === "subject"
        ? `data-subjectid="${escapedId}"`
        : `data-artifactid="${escapedId}"`
  const extras = extraAttributes ? ` ${extraAttributes}` : ""

  return `<button type="button" class="${className}" data-ditto-kind="${kind}" data-ditto-id="${escapedId}"${escapedAgent} ${dataAttribute}${escapedTitle}${extras} aria-label="${dittoLinkLabels[kind]}: ${accessibleText}">${dittoLinkIcons[kind]}<span data-ditto-link-label>${renderedText}</span></button>`
}

/** Hydrate only the label, preserving the markdown DOM, focus and scroll. */
function MarkdownFileMention(props: {
  id: string
  container: () => HTMLDivElement | undefined
  /** The rendered blocks: when they change, the labels are written again. */
  blocks: readonly string[]
}) {
  const { title } = useArtifactMention(() => props.id)
  createEffect(
    () => ({
      blocks: props.blocks,
      label: title(),
      id: props.id,
      container: props.container(),
    }),
    ({ label, id, container }) => {
      container
        ?.querySelectorAll<HTMLButtonElement>("[data-context-file-id]")
        .forEach((button) => {
          if (button.dataset.contextFileId !== id) return
          const text = button.querySelector("[data-ditto-link-label]")
          if (text) text.textContent = label
          button.setAttribute("aria-label", `Open artifact: ${label}`)
          button.title = label
        })
    }
  )
  return <ArtifactMentionPreview id={props.id} thumbnailOnly />
}

/** Relabel rendered memory references in place; renders nothing itself. */
function MarkdownMemoryMention(props: {
  shareId: string
  container: () => HTMLDivElement | undefined
  /** The rendered blocks: when they change, the labels are written again. */
  blocks: readonly string[]
}) {
  const t = useT()
  const share = useMemoryShare(() => props.shareId)
  createEffect(
    () => ({
      blocks: props.blocks,
      data: queryData(share),
      isError: share.isError,
      shareId: props.shareId,
      container: props.container(),
      unavailableLabel: t(msg("Unavailable memory")),
    }),
    ({ data, isError, shareId, container, unavailableLabel }) => {
      const unavailable = isError || data === null
      const title = data?.title
      if (!unavailable && !title) return
      const label = unavailable ? unavailableLabel : title!
      const accessible = unavailable
        ? label
        : t(msg("Memory link: {{title}}"), { title: label })
      container
        ?.querySelectorAll<HTMLAnchorElement>("[data-memory-share-id]")
        .forEach((link) => {
          if (link.dataset.memoryShareId !== shareId) return
          const text = link.querySelector("[data-ditto-link-label]")
          if (text) text.textContent = label
          link.setAttribute("aria-label", accessible)
          link.title = accessible
          link.toggleAttribute("data-memory-unavailable", unavailable)
        })
    }
  )
  return null
}

/**
 * Names rendered agent or workflow mentions in place; renders nothing itself.
 */
function MarkdownNamedMention(props: {
  kind: "agent" | "workflow"
  mentionId: string
  name: string | undefined
  container: () => HTMLDivElement | undefined
  /** The rendered blocks: when they change, the labels are written again. */
  blocks: readonly string[]
}) {
  createEffect(
    () => ({
      blocks: props.blocks,
      display: resolveContextMentionDisplay(
        props.kind,
        props.mentionId,
        props.name
      ),
      container: props.container(),
    }),
    ({ display, container }) => {
      container
        ?.querySelectorAll<HTMLElement>(`[data-${display.kind}-mention]`)
        .forEach((chip) => {
          if (chip.getAttribute(`data-${display.kind}-mention`) !== display.id)
            return
          const text = chip.querySelector("[data-ditto-link-label]")
          if (text) text.textContent = display.label
          chip.setAttribute("aria-label", display.accessibleLabel)
          chip.title = display.accessibleLabel
        })
    }
  )
  return null
}

interface NamedMentionProps {
  mentionId: string
  container: () => HTMLDivElement | undefined
  blocks: readonly string[]
}

function MarkdownWorkflowMention(props: NamedMentionProps) {
  const name = useWorkflowMentionName(() => props.mentionId)
  return (
    <MarkdownNamedMention
      kind="workflow"
      mentionId={props.mentionId}
      name={name()}
      container={props.container}
      blocks={props.blocks}
    />
  )
}

function MarkdownAgentMention(props: NamedMentionProps) {
  const name = useAgentMentionName(() => props.mentionId)
  return (
    <MarkdownNamedMention
      kind="agent"
      mentionId={props.mentionId}
      name={name()}
      container={props.container}
      blocks={props.blocks}
    />
  )
}

// marked v18 removed its cleanUrl step, so hrefs reach the renderer verbatim —
// without a scheme check, `[open](javascript:...)` becomes a live link (and the
// same for data:, vbscript:, and any other script-capable scheme). Allowlist
// the schemes we actually want; anything else renders as plain text.
const allowedLinkSchemes = new Set(["http:", "https:", "mailto:"])
const allowedImageSchemes = new Set(["http:", "https:"])

const getUrlScheme = (url: string): string | null => {
  try {
    // new URL() normalizes the tab/newline obfuscations browsers tolerate
    // ("jav\tascript:...") before we read the scheme.
    return new URL(url).protocol
  } catch {
    // No parseable absolute scheme — a relative URL.
    return null
  }
}

/** True when the URL is relative or uses an allowlisted scheme. */
export const isSafeUrl = (url: string, allowedSchemes: Set<string>) => {
  const scheme = getUrlScheme(url)
  return scheme === null || allowedSchemes.has(scheme)
}

export const isSafeLinkHref = (href: string) =>
  isSafeUrl(href, allowedLinkSchemes)

export const isSafeImageSrc = (src: string) =>
  isSafeUrl(src, allowedImageSchemes)

// Scoped toggle mirroring `withMath` so signed-out local surfaces render
// Ditto artifact/memory/subject links as non-interactive text instead of
// focusable buttons whose cloud viewers are unavailable.
let dittoLinksDisabled = false
const withDittoLinksDisabled = <T,>(run: () => T): T => {
  const previous = dittoLinksDisabled
  dittoLinksDisabled = true
  try {
    return run()
  } finally {
    dittoLinksDisabled = previous
  }
}

// Scoped toggle mirroring `withDittoLinksDisabled` so chat messages render
// public HTTP(S) links with an icon inline in prose (with a preview on
// hover or long press) and a link alone in its paragraph as a full preview
// card, while non-chat surfaces render the exact plain anchor HTML as before.
let linkPreviewsEnabled = false
// Set while rendering text a person typed: indents, runs of spaces, HTML codes
// and list numbers show as typed, and a bare link shows its path as well as its
// site.
let typedText = false
const withTypedText = <T,>(run: () => T): T => {
  const previous = typedText
  typedText = true
  try {
    return run()
  } finally {
    typedText = previous
  }
}
// Set while rendering a paragraph whose only content is one previewable link.
let standaloneLinkParagraph = false
// Set while rendering footnotes, where a source's link stays a line of text.
let inFootnotes = false

/** The one previewable link a paragraph consists of, ignoring whitespace. */
const isStandaloneLinkParagraph = (tokens: Token[]): boolean => {
  const meaningful = tokens.filter(
    (token) =>
      token.type !== "br" && !(token.type === "text" && !token.raw.trim())
  )
  const only = meaningful[0]
  return (
    meaningful.length === 1 &&
    only?.type === "link" &&
    isPreviewableLinkUrl((only as Tokens.Link).href)
  )
}
const withLinkPreviewsEnabled = <T,>(run: () => T): T => {
  const previous = linkPreviewsEnabled
  linkPreviewsEnabled = true
  try {
    return run()
  } finally {
    linkPreviewsEnabled = previous
  }
}

// Configure marked with custom renderer using marked.use() (v5+ API)
marked.use({
  gfm: true,
  breaks: true,
  renderer: {
    code({ text, lang }: { text: string; lang?: string }) {
      const language = normalizeCodeLanguage(lang)
      const languageClass = language || "text"
      const copyButton = `<div class="copy-button-container">
          <button class="copy-button" title="Copy code" aria-label="Copy code to clipboard">
            <svg data-v2-icon="copy" aria-hidden="true" xmlns="http://www.w3.org/2000/svg" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round"><rect x="8.2" y="7.8" width="10.6" height="11"/><path d="M15.8 7.8 V5.2 H5.2 V16.2 H8.2"/></svg>
          </button>
        </div>`
      // In the header when there is one, so both stay on the same line.
      const top = language
        ? `<div class="code-block-header"><span class="code-language-label">${escapeHtml(language)}</span>${copyButton}</div>`
        : copyButton
      const escapedCode = escapeHtml(text)

      return `<div class="code-block-wrapper"${language ? ` data-code-language="${escapeHtmlAttribute(language)}"` : ""}>
        ${top}
        <div class="code-container">
          <pre><code class="language-${languageClass}">${escapedCode}</code></pre>
        </div>
      </div>`
    },
    blockquote({ tokens }: Tokens.Blockquote) {
      const body = this.parser.parse(tokens) as string
      // Agent replies often put copy-worthy prose in quotes, so quotes get a
      // copy button like code blocks. The rendered plain text (not the raw
      // markdown) is what lands on the clipboard.
      return `<div class="blockquote-wrapper">
        <button class="quote-copy-button" title="Copy quote" aria-label="Copy quote to clipboard">
          <svg data-v2-icon="copy" aria-hidden="true" xmlns="http://www.w3.org/2000/svg" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round"><rect x="8.2" y="7.8" width="10.6" height="11"/><path d="M15.8 7.8 V5.2 H5.2 V16.2 H8.2"/></svg>
        </button>
        <blockquote>${body}</blockquote>
      </div>`
    },
    codespan({ text }: { text: string }) {
      // A Ditto link the model put in backticks is still a link (FB-148).
      const dittoLinkInCode = parseDittoLinkInCode(text)
      if (dittoLinkInCode) {
        const { link, label } = dittoLinkInCode
        const linkText = label ?? dittoLinkLabels[link.kind]
        if (dittoLinksDisabled) {
          return `<span class="ditto-link-text">${renderLinkText(linkText)}</span>`
        }
        return renderDittoLinkButton({
          kind: link.kind,
          id: link.id,
          agentId: link.agentId,
          text: linkText,
        })
      }
      const escapedCode = escapeHtml(text)
      return `<span class="inline-code-container"><code>${escapedCode}</code><button class="inline-copy-button" title="Copy code" aria-label="Copy code to clipboard"><svg data-v2-icon="copy" aria-hidden="true" xmlns="http://www.w3.org/2000/svg" width="10" height="10" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round"><rect x="8.2" y="7.8" width="10.6" height="11"/><path d="M15.8 7.8 V5.2 H5.2 V16.2 H8.2"/></svg></button></span>`
    },
    paragraph({ tokens }: Tokens.Paragraph) {
      const open = typedText ? '<p class="typed-text">' : "<p>"
      if (
        !linkPreviewsEnabled ||
        inFootnotes ||
        !isStandaloneLinkParagraph(tokens)
      ) {
        return `${open}${this.parser.parseInline(tokens)}</p>\n`
      }
      standaloneLinkParagraph = true
      try {
        return `<p>${this.parser.parseInline(tokens)}</p>\n`
      } finally {
        standaloneLinkParagraph = false
      }
    },
    list({ items, ordered }: Tokens.List) {
      if (!typedText || !ordered) return false
      // Each item keeps its own number: "2. 5. 9." answers questions 2, 5, 9.
      const markers = items.map((item) => typedListMarker(item.raw) ?? "")
      const body = items.map((item, index) => {
        const marker = markers[index]!
        const number = Number.parseInt(marker, 10)
        // The browser writes "5."; "5)" and "05." are spelled out.
        const style =
          marker === `${number}.`
            ? ""
            : ` style="list-style-type: '${marker} '"`
        return `<li value="${number}"${style}>${this.parser.parse(item.tokens)}</li>\n`
      })
      // Markers hang in the list's indent, which fits two digits.
      const widest = Math.max(...markers.map((marker) => marker.length))
      const indent =
        widest > 3 ? ` style="padding-left: ${widest * 0.6 + 0.3}em"` : ""
      return `<ol${indent}>\n${body.join("")}</ol>\n`
    },
    text(token: Tokens.Text | Tokens.Escape) {
      if (!typedText) return false
      // Only a list item's own line is a text block with inline tokens.
      return "tokens" in token && token.tokens
        ? `<span class="typed-text">${this.parser.parseInline(token.tokens)}</span>`
        : escapeHtml(token.text)
    },
    html({ text, block }: Tokens.HTML | Tokens.Tag) {
      return block ? renderSafeStyledHtml(text) : renderSafeInlineHtmlTag(text)
    },
    link({ href, title, text, tokens }: Tokens.Link) {
      const labelHtml = () =>
        typedText
          ? sanitizeLinkText(this.parser.parseInline(tokens))
          : renderLinkText(text)
      const contextMention = href.match(
        /^ditto-context:\/\/(app|mcp_server|github_repo|artifact|memory|workflow|agent|user|space)\/(.+)$/
      )
      if (contextMention) {
        const kind = contextMention[1] as ContextMentionKind
        const id = contextMention[2] ?? ""
        const display = resolveContextMentionDisplay(kind, id)
        const fileId = kind === "artifact" ? artifactMentionId(id) : null
        if (fileId) {
          if (dittoLinksDisabled) {
            return `<span class="context-mention integration-mention integration-mention-artifact">${escapeHtml("Attached file")}</span>`
          }
          return renderDittoLinkButton({
            kind: "artifact",
            id: fileId,
            text: "Attached file",
            extraAttributes: `data-context-file-id="${fileId}"`,
          })
        }
        const label = escapeHtml(display.label)
        const accessibleLabel = escapeHtmlAttribute(display.accessibleLabel)
        const icon = `<span class="context-mention-icon" aria-hidden="true">${display.iconMarkup}</span>`
        // A memory reference: MarkdownMemoryMention relabels it with the
        // linked turn's title once the share is read.
        // A memory id that is not a share id cannot be a link; render it as
        // a plain mention rather than letting the generic branch link it.
        if (kind === "memory" && (!isShareId(id) || dittoLinksDisabled))
          return `<span class="context-mention integration-mention integration-mention-memory" title="${accessibleLabel}" aria-label="${accessibleLabel}">${icon}${label}</span>`
        if (kind === "memory" && display.href)
          return `<a href="${escapeHtmlAttribute(display.href)}" target="_blank" rel="noopener noreferrer" class="context-mention memory-mention" data-memory-share-id="${id}" title="${accessibleLabel}" aria-label="${accessibleLabel}">${icon}<span data-ditto-link-label>${label}</span></a>`
        if (display.href) {
          return `<a href="${escapeHtmlAttribute(display.href)}" target="_blank" rel="noopener noreferrer" class="context-mention repo-mention" title="${accessibleLabel}" aria-label="${accessibleLabel}">${icon}${label}</a>`
        }
        // MarkdownNamedMention gives it the agent's or workflow's real name:
        // the token only holds a simplified one.
        if (kind === "workflow" || kind === "agent")
          return `<span class="context-mention integration-mention integration-mention-${kind}" data-${kind}-mention="${escapeHtmlAttribute(id)}" title="${accessibleLabel}" aria-label="${accessibleLabel}">${icon}<span data-ditto-link-label>${label}</span></span>`
        const classKind = kind === "mcp_server" ? "mcp" : kind
        return `<span class="context-mention integration-mention integration-mention-${classKind}" title="${accessibleLabel}" aria-label="${accessibleLabel}">${icon}${label}</span>`
      }
      const dittoLink = parseDittoLink(href)
      if (dittoLink) {
        if (dittoLinksDisabled) {
          return `<span class="ditto-link-text">${renderLinkText(text)}</span>`
        }
        return renderDittoLinkButton({
          kind: dittoLink.kind,
          id: dittoLink.id,
          agentId: dittoLink.agentId,
          text,
          title,
        })
      }
      // Disallowed schemes (javascript:, data:, ...) render as plain text.
      if (!isSafeLinkHref(href ?? "")) {
        return labelHtml()
      }
      if (linkPreviewsEnabled && isPreviewableLinkUrl(href)) {
        const escapedHref = escapeHtmlAttribute(href)
        const accessibleLabel = getAccessibleLinkText(text)
        const customLabel = isCustomLinkLabel(accessibleLabel, href)
          ? accessibleLabel
          : ""
        const labelAttr = customLabel
          ? ` data-link-preview-label="${escapeHtmlAttribute(customLabel)}"`
          : ""
        const fallback = buildCompactLinkFallback(
          href,
          customLabel || undefined
        )
        if (standaloneLinkParagraph) {
          // Alone in its paragraph: a full preview card mounts here.
          const placeholderText = escapeHtml(fallback.title || fallback.domain)
          return `<span class="chat-link-preview-slot" data-link-preview-url="${escapedHref}"${labelAttr}><a class="chat-link-preview-placeholder" href="${escapedHref}" target="_blank" rel="noopener noreferrer">${placeholderText}</a></span>`
        }
        // In prose: a globe and the link text, underlined. The preview (with
        // Copy) opens on hover, focus or long press. A bare URL reads as its
        // domain; the full URL is in the preview. In a person's own message it
        // reads as domain and path, so two links to one site differ. The globe
        // is drawn by our own CSS, so showing a reply loads nothing.
        const icon = `<span class="chat-inline-link-icon" aria-hidden="true"></span>`
        const label = customLabel
          ? labelHtml()
          : escapeHtml(fallback.domain || href)
        const tail =
          typedText && !customLabel && !fallback.intentBadge
            ? formatLinkTail(href)
            : ""
        const ariaLabel = customLabel
          ? ""
          : ` aria-label="${escapeHtmlAttribute(href)}"`
        // The icon stays on the line of the label's first word.
        const firstSpace = label.indexOf(" ")
        // A label with inline markup is left whole so it can still wrap.
        const plainLabel = !label.includes("<")
        const glued =
          plainLabel && firstSpace > 0
            ? `<span class="chat-inline-link-lead">${icon}${label.slice(0, firstSpace)}</span>${label.slice(firstSpace)}`
            : plainLabel
              ? `<span class="chat-inline-link-lead">${icon}${label}</span>${tail && `<wbr>${escapeHtml(tail)}`}`
              : `${icon}${label}`
        return `<a class="chat-inline-link" href="${escapedHref}" target="_blank" rel="noopener noreferrer" data-inline-link-url="${escapedHref}"${labelAttr}${ariaLabel}><span class="chat-inline-link-label">${glued}</span></a>`
      }
      // Regular links - open in new tab
      const escapedHref = href ? escapeHtmlAttribute(href) : ""
      const renderedText = labelHtml()
      const escapedTitle = title ? ` title="${escapeHtmlAttribute(title)}"` : ""
      return `<a href="${escapedHref}" target="_blank" rel="noopener noreferrer"${escapedTitle}>${renderedText}</a>`
    },
    image({
      href,
      title,
      text,
    }: {
      href: string
      title?: string | null
      text: string
    }) {
      // Disallowed schemes render as the alt text instead of an <img>.
      if (!isSafeImageSrc(href ?? "")) {
        return text ? escapeHtml(text) : ""
      }
      const escapedHref = href ? escapeHtmlAttribute(href) : ""
      const escapedAlt = text ? escapeHtmlAttribute(text) : ""
      const escapedTitle = title ? ` title="${escapeHtmlAttribute(title)}"` : ""
      // Defer third-party remote images behind click-to-load (P2-5 / DITTO-3914)
      // so prompt-injected markdown images cannot exfiltrate data on render.
      if (!isFirstPartyAutoLoadImageSrc(href ?? "")) {
        const label = escapeHtml(externalImageLabel(href ?? "", text))
        return `<div class="image-container markdown-external-image-gate"><button type="button" class="markdown-load-external-image inline-flex items-center gap-1.5 rounded-md border px-2.5 py-1.5 text-xs text-muted-foreground hover:bg-muted/60" data-external-image-src="${escapedHref}" data-external-image-alt="${escapedAlt}"${escapedTitle}>${label}</button></div>`
      }
      // The `loaded` class is added by a delegated listener, not an inline
      // handler, so rendered markdown never needs inline script.
      return `<div class="image-container"><img src="${escapedHref}" alt="${escapedAlt}"${escapedTitle} class="markdown-image" loading="lazy" referrerpolicy="no-referrer" /></div>`
    },
  },
})

// Typeset \(…\), $…$, \[…\] and $$…$$ (DITTO-1496). Registered on the
// shared instance but inert outside withMath, which the `math` prop and chat
// copy (MessageActions) turn on.
marked.use(markdownMath())

// Footnotes (DITTO-5278), inert outside withFootnotes.
marked.use(markdownFootnotes())

// Last line of defence over the whole rendered string. The renderers above
// already escape and allowlist, so this should be a no-op; it exists so one
// missed escape cannot become script. It keeps what they legitimately emit:
// styles, data-/aria- attributes, copy buttons, inline SVG icons and links'
// target="_blank".
// KaTeX's MathML wraps each formula in <semantics> with its TeX in an
// <annotation>; both hold only text, so they are kept for screen readers
// (annotation-xml, which can carry HTML, stays forbidden).
const renderedMarkdownPurifyConfig: DOMPurifyConfig = {
  ADD_ATTR: ["target", "encoding", "referrerpolicy"],
  ADD_TAGS: ["semantics", "annotation"],
}

// A purifier of its own with the config set once: passing a config to every
// sanitize call makes DOMPurify rebuild its allowlists each time, a large
// share of the time spent on a streaming block. Its own instance also keeps
// this config away from the app's other DOMPurify callers.
const markdownPurifier = DOMPurify(window)
markdownPurifier.setConfig(renderedMarkdownPurifyConfig)

const sanitizeRenderedMarkdown = (parsed: string) =>
  markdownPurifier.sanitize(parsed)

// Rendered HTML of one top-level block, by everything that decides it: the
// block's source, whether math is on and typeset, and the document's link
// reference definitions (the lexer resolves [text][ref] against them).
const blockHtmlCache = new BlockHtmlCache()
// The block a reply is still writing, kept apart so its many intermediate
// versions do not crowd finished blocks out of blockHtmlCache. It still needs
// a cache: a pass whose new text is held back (a half-written link or table
// row) asks for the same version again.
const streamingTailCache = new BlockHtmlCache(8)
// The tables replies are writing, as last rendered. A streaming table renders
// once per row (closeStreamingMarkdown holds back the row still arriving), and
// rendering and sanitizing only that row, then splicing it in, keeps each
// row's cost from growing with the table. A few are kept so replies streaming
// at the same time each find their own; a table finds the one it extends.
interface StreamingTable {
  context: string
  raw: string
  rows: number
  html: string
  /** marked's inline state after its last cell; the next row starts there. */
  state: InlineLexState
}
const streamingTables: StreamingTable[] = []

/**
 * Render markdown as its top-level blocks, each lexed once with the whole
 * source and then parsed and sanitized on its own (cached by its source), so
 * a growing reply re-renders only its last block. A cached block is not even
 * inline-lexed (lexBlocks). Joined, the blocks are the same HTML a single
 * marked.parse of the source produces: this marked instance has no hooks or
 * walkTokens, and its parser renders tokens independently. (One exception,
 * from lexBlocks: an unclosed raw <a>, <pre>, <code>, <kbd> or <script> tag
 * no longer changes how later blocks lex.)
 *
 * Footnotes are the one thing blocks share: their numbers depend on the whole
 * source, and the notes are one more block at the end. Text a person typed has
 * none; the message box shows "[^1]" as text.
 *
 * While `streaming`, the last block is still being written, and its versions
 * go to streamingTailCache instead: kept in blockHtmlCache, every
 * intermediate version of a long code block stayed alive until the LRU
 * evicted it.
 */
export const renderMarkdownBlocks = (
  source: string,
  math = false,
  streaming = false,
  disableDittoLinks = false,
  linkPreviews = false,
  typed = false
) => {
  const run = () =>
    typed ? renderBlocks() : withFootnotes(renderBlocks, streaming)
  const renderBlocks = (footnotes?: Footnotes) => {
    const preprocessed = decorateContextMentionsForMarkdown(
      typed
        ? source
        : sanitizeStyledHtmlInMarkdown(decodeEscapedSafeMarkdownHtml(source))
    )
    const { blocks: tokens, lexInline } = lexBlocks(
      preprocessed,
      typed
        ? { ...marked.defaults, tokenizer: new TypedTextTokenizer() }
        : marked.defaults
    )
    const links = Object.keys(tokens.links ?? {}).length
      ? JSON.stringify(tokens.links)
      : ""
    const mode = math ? (mathRendererReady() ? "math+" : "math") : "plain"
    const dittoMode = disableDittoLinks ? "nolinks" : "links"
    // A branded connector's mention draws as its app once its server list
    // has loaded; a block rendered before that renders again.
    const brands = /ditto-context:\/\/mcp_server\//.test(preprocessed)
      ? brandedConnectorsVersion()
      : 0
    // Numbers need every reference, so the blocks that may hold one are always
    // inline-lexed, cached or not.
    const mayHoldFootnotes = (token: Token) =>
      !!footnotes && token.raw.includes("[^")
    tokens.forEach((token, index) => {
      if (mayHoldFootnotes(token)) lexInline(index)
    })
    const notes = footnotes
      ? numberFootnotes(tokens.filter(mayHoldFootnotes), footnotes)
      : []
    const numbering = footnotes?.numbers.size
      ? `\u0000${JSON.stringify([...footnotes.numbers])}`
      : ""
    const render = (token: Token) =>
      sanitizeRenderedMarkdown(
        (typed
          ? withTypedText(() => marked.parser([token]))
          : marked.parser([token])) as string
      )
    let growing = -1
    if (streaming)
      for (let index = tokens.length - 1; index >= 0; index -= 1)
        if (tokens[index]!.type !== "space") {
          growing = index
          break
        }
    const documentContext = `${mode}\u0000${dittoMode}\u0000${brands}\u0000${links}${linkPreviews ? "\u0000linkcards" : ""}${typed ? "\u0000typed" : ""}`
    // The growing table with the rows it gained since it was last rendered.
    const renderTable = (
      table: Tokens.Table,
      index: number,
      context: string
    ) => {
      const at = streamingTables.findIndex(
        (previous) =>
          previous.context === context &&
          previous.rows > 0 &&
          table.rows.length > previous.rows &&
          // Every row it had is a finished line, unchanged.
          table.raw.startsWith(`${previous.raw}\n`)
      )
      const previous = at === -1 ? undefined : streamingTables[at]
      let html: string | undefined
      // marked's inline state after the table's last cell.
      let state: InlineLexState | undefined
      if (previous) {
        const rows = table.rows.slice(previous.rows)
        // The new cells start where the table's earlier cells left marked's
        // inline state (an unclosed raw <code> in one cell reaches the next).
        state = lexInline(
          index,
          new Set(rows.flat().map((cell) => cell.tokens)),
          previous.state
        )
        html = spliceTableRows(
          previous.html,
          render({ ...table, header: [], rows } as Tokens.Table)
        )
      }
      if (html === undefined || state === undefined) {
        // Whatever is not lexed yet: every cell, or the header and the rows
        // before the new ones (which then come first, as in a full lex).
        const rest = lexInline(index)
        state ??= rest
        html = render(table)
      }
      if (previous) streamingTables.splice(at, 1)
      streamingTables.unshift({
        context,
        raw: table.raw,
        rows: table.rows.length,
        html,
        state,
      })
      streamingTables.length = Math.min(streamingTables.length, 4)
      return html
    }
    const rendered = tokens.map((token, index) => {
      const context =
        documentContext + (mayHoldFootnotes(token) ? numbering : "")
      const key = `${context}\u0000${token.raw}`
      const renderBlock = () => {
        lexInline(index)
        return render(token)
      }
      if (index === growing)
        return streamingTailCache.get(key, () =>
          token.type === "table"
            ? renderTable(token as Tokens.Table, index, context)
            : renderBlock()
        )
      // A block that just stopped growing was last rendered as the tail.
      return blockHtmlCache.get(
        key,
        () => streamingTailCache.peek(key) ?? renderBlock()
      )
    })
    if (footnotes && notes.length) {
      const source = notes.map((note) => note.raw).join("")
      const cache = streaming ? streamingTailCache : blockHtmlCache
      rendered.push(
        cache.get(
          `${documentContext}${numbering}\u0000footnotes\u0000${source}`,
          () => {
            inFootnotes = true
            try {
              return sanitizeRenderedMarkdown(renderFootnotes(notes, footnotes))
            } finally {
              inFootnotes = false
            }
          }
        )
      )
    }
    return rendered
  }
  const runWithLinks = () =>
    disableDittoLinks ? withDittoLinksDisabled(run) : run()
  const runWithPreviews = () =>
    linkPreviews ? withLinkPreviewsEnabled(runWithLinks) : runWithLinks()
  return math ? withMath(runWithPreviews) : runWithPreviews()
}

const markLoadedMarkdownImage = (event: Event) => {
  const target = event.target
  if (target instanceof HTMLImageElement && target.matches(".markdown-image"))
    target.classList.add("loaded")
}

// Mention ids of one rendered block, by attribute. Every pass asks again for
// every block, and a block's HTML is the same string from pass to pass, so
// the answer (most often "none") is cached with the block: scanning the whole
// reply's HTML on each pass cost more than rendering its last block. The last
// block is scanned uncached: while a reply streams it is a new string on every
// pass, and caching each version would keep them all alive.
const blockMentionCaches = new Map<string, Map<string, readonly string[]>>()
const noMentions: readonly string[] = []
const scanMentionIds = (
  html: string,
  attribute: string,
  read: (node: HTMLElement) => string
): readonly string[] => {
  if (!html.includes(`${attribute}=`)) return noMentions
  const template = document.createElement("template")
  template.innerHTML = html
  return Array.from(
    template.content.querySelectorAll<HTMLElement>(`[${attribute}]`)
  ).map(read)
}
const blockMentionIds = (
  html: string,
  attribute: string,
  read: (node: HTMLElement) => string
): readonly string[] => {
  let cache = blockMentionCaches.get(attribute)
  if (!cache) blockMentionCaches.set(attribute, (cache = new Map()))
  const hit = cache.get(html)
  if (hit) return hit
  const ids = scanMentionIds(html, attribute, read)
  cache.set(html, ids)
  if (cache.size > 2000) {
    const oldest = cache.keys().next().value
    if (oldest !== undefined) cache.delete(oldest)
  }
  return ids
}

/**
 * The rendered markdown container. Its children are written only here, block
 * by block (patchMarkdownBlocks): a block whose HTML did not change keeps its
 * DOM nodes, so finished paragraphs, tables and code blocks of a streaming
 * reply stay mounted while the last block grows.
 */
function MarkdownBlocks(props: {
  blocks: readonly string[]
  class: string
  onClick: (event: MouseEvent) => void
  ref: (element: HTMLDivElement) => void
}) {
  const element = (
    <div class={props.class} onClick={props.onClick} />
  ) as HTMLDivElement
  // load does not bubble, so listen in the capture phase.
  element.addEventListener("load", markLoadedMarkdownImage, true)
  const tableEdges = watchTableEdges(element)
  onCleanup(tableEdges.stop)
  props.ref(element)
  let placed: PlacedBlock[] = []
  createRenderEffect(
    () => props.blocks,
    (next) => {
      placed = patchMarkdownBlocks(element, placed, next)
      tableEdges.sync()
    }
  )
  return element
}

interface MarkdownRendererProps {
  class?: string
  className?: string
  children?: string
  /** The source is still streaming: render its half-written tail cleanly. */
  streaming?: boolean
  /**
   * Typeset \(…\), $…$, \[…\] and $$…$$ (chat replies). Off elsewhere: in
   * CommonMark documents "\(" is an escaped parenthesis.
   */
  math?: boolean
  /**
   * Disable signed-in Ditto cloud link viewers and mention queries (used by
   * the signed-out desktop local-first shell).
   */
  disableDittoLinks?: boolean
  /**
   * Chat links: public HTTP(S) links render with an icon in prose, with a
   * preview card (and Copy) on hover, focus or long press, and a link alone in
   * its paragraph renders as the full preview card.
   */
  linkPreviews?: boolean
  /**
   * A person typed this in the message box: show the characters the box
   * showed ("2*3*4", "__init__.py") instead of reading them as styling.
   */
  typed?: boolean
}

interface LinkPreviewSlot {
  host: HTMLElement
  url: string
  label?: string
}

// Cap concurrently mounted preview cards per rendered message so a link-heavy
// message cannot fan out an unbounded burst of metadata requests at once.
const MAX_ACTIVE_LINK_PREVIEWS = 8

interface MarkdownRendererBodyProps extends MarkdownRendererProps {
  viewArtifact?: (artifactID: string, agentID?: string) => void
  viewMemory?: (pairID: string) => Promise<void> | void
  viewSubjectById?: (subjectID: string) => Promise<void> | void
}

const MarkdownRendererBody = (props: MarkdownRendererBodyProps) => {
  const t = useT()
  const followDesktopLink = useDesktopAppLink()
  const cssClass = () => props.class || props.className || ""

  // Coalesce parses with a leading+trailing throttle. `marked.parse` runs over
  // the ENTIRE accumulated string and replaces innerHTML, so re-parsing on every
  // streamed token is O(n²) and janks long replies. The throttle parses the
  // first change IMMEDIATELY (so static content — the common case — is identical
  // to before, no first-paint delay) and then at most once per window plus a
  // final trailing parse, bounding streaming work without a `streaming` prop.
  const MARKDOWN_THROTTLE_MS = 60
  const currentSource = () =>
    typeof props.children === "string" ? props.children : ""
  const [parseSource, setParseSource] = createSignal(currentSource())
  let lastParseAt = 0
  let trailingTimer: ReturnType<typeof setTimeout> | undefined
  createEffect(currentSource, (src) => {
    const now = performance.now()
    if (now - lastParseAt >= MARKDOWN_THROTTLE_MS) {
      // Leading edge — apply immediately.
      if (trailingTimer) {
        clearTimeout(trailingTimer)
        trailingTimer = undefined
      }
      lastParseAt = now
      setParseSource(src)
    } else if (!trailingTimer) {
      // Within the window — schedule one trailing parse with the latest value.
      trailingTimer = setTimeout(
        () => {
          trailingTimer = undefined
          lastParseAt = performance.now()
          setParseSource(currentSource())
        },
        MARKDOWN_THROTTLE_MS - (now - lastParseAt)
      )
    }
  })
  onCleanup(() => {
    if (trailingTimer) clearTimeout(trailingTimer)
  })

  // The rendered blocks. Math re-renders once KaTeX has loaded (until then
  // it shows its TeX source); renderMarkdownBlocks reads that signal.
  const blocks = createMemo(() => {
    const source = parseSource()
    if (!source) return [] as string[]
    const markdown = props.streaming ? closeStreamingMarkdown(source) : source
    return renderMarkdownBlocks(
      markdown,
      !!props.math,
      !!props.streaming,
      !!props.disableDittoLinks,
      !!props.linkPreviews,
      !!props.typed
    )
  })
  let contentElement: HTMLDivElement | undefined
  const [linkPreviewSlots, setLinkPreviewSlots] = createSignal<
    LinkPreviewSlot[]
  >([])
  let previousLinkSlots = new Map<HTMLElement, LinkPreviewSlot>()
  let linkPreviewObserver: IntersectionObserver | undefined
  let visibleLinkHosts = new WeakSet<HTMLElement>()
  onCleanup(() => {
    linkPreviewObserver?.disconnect()
    linkPreviewObserver = undefined
  })

  const syncLinkPreviewSlots = (enabled: boolean) => {
    // Choose the budget in document order before observing. Scrolling up
    // must never evict a mounted card (or its original clickable link).
    const nodes: HTMLElement[] = []
    if (contentElement && props.linkPreviews) {
      for (const host of contentElement.querySelectorAll<HTMLElement>(
        "[data-link-preview-url]"
      )) {
        const eligible = nodes.length < MAX_ACTIVE_LINK_PREVIEWS
        host.classList.toggle("is-preview-reserved", eligible)
        if (eligible) nodes.push(host)
        else linkPreviewObserver?.unobserve(host)
      }
    }
    if (!enabled || !contentElement) {
      linkPreviewObserver?.disconnect()
      linkPreviewObserver = undefined
      if (previousLinkSlots.size > 0) {
        previousLinkSlots = new Map()
        setLinkPreviewSlots([])
      }
      return
    }
    const canObserve = typeof IntersectionObserver === "function"
    if (canObserve) {
      if (!linkPreviewObserver) {
        linkPreviewObserver = new IntersectionObserver(
          (entries) => {
            let changed = false
            for (const entry of entries) {
              if (entry.isIntersecting && entry.target instanceof HTMLElement) {
                if (!visibleLinkHosts.has(entry.target)) {
                  visibleLinkHosts.add(entry.target)
                  changed = true
                }
                linkPreviewObserver?.unobserve(entry.target)
              }
            }
            if (changed)
              syncLinkPreviewSlots(!!props.linkPreviews && !props.streaming)
          },
          { rootMargin: "200px 0px" }
        )
      }
      for (const host of nodes) {
        if (!visibleLinkHosts.has(host)) {
          linkPreviewObserver.observe(host)
        }
      }
    }

    const nextMap = new Map<HTMLElement, LinkPreviewSlot>()
    const nextList: LinkPreviewSlot[] = []
    for (const host of nodes) {
      const url = host.dataset.linkPreviewUrl ?? ""
      if (!url) continue
      if (canObserve && !visibleLinkHosts.has(host)) continue
      const label = host.dataset.linkPreviewLabel || undefined
      const existing = previousLinkSlots.get(host)
      const hasMountedCard =
        host.querySelector('[data-testid="link-preview-card"]') !== null
      if (
        existing &&
        hasMountedCard &&
        existing.url === url &&
        existing.label === label
      ) {
        nextMap.set(host, existing)
        nextList.push(existing)
      } else {
        const slot: LinkPreviewSlot = { host, url, label }
        nextMap.set(host, slot)
        nextList.push(slot)
      }
    }
    previousLinkSlots = nextMap
    setLinkPreviewSlots(nextList)
  }

  createEffect(
    () => ({
      enabled: !!props.linkPreviews,
      rendered: blocks(),
      streaming: !!props.streaming,
    }),
    ({ enabled, streaming }) => {
      syncLinkPreviewSlots(enabled && !streaming)
    }
  )
  const mentionIds = (attribute: string, read: (node: HTMLElement) => string) =>
    createMemo(() => {
      const found = new Set<string>()
      const all = blocks()
      // The last block with content: a trailing blank line renders empty.
      let last = all.length - 1
      while (last > 0 && !all[last]) last -= 1
      all.forEach((html, index) => {
        const ids =
          index === last
            ? scanMentionIds(html, attribute, read)
            : blockMentionIds(html, attribute, read)
        for (const id of ids) found.add(id)
      })
      return [...found]
    })
  const memoryMentionIds = mentionIds(
    "data-memory-share-id",
    (node) => node.dataset.memoryShareId!
  )
  const workflowMentionIds = mentionIds(
    "data-workflow-mention",
    (node) => node.dataset.workflowMention!
  )
  const agentMentionIds = mentionIds(
    "data-agent-mention",
    (node) => node.dataset.agentMention!
  )
  const fileMentionIds = mentionIds(
    "data-context-file-id",
    (node) => node.dataset.contextFileId!
  )

  // Handle copy button clicks via event delegation
  const handleClick = async (e: MouseEvent) => {
    const target = e.target as HTMLElement

    // Explicit click-to-load gate for third-party markdown images (P2-5)
    const loadImageButton = target.closest(
      ".markdown-load-external-image"
    ) as HTMLButtonElement | null
    if (loadImageButton && loadImageButton.dataset.externalImageSrc) {
      e.preventDefault()
      e.stopPropagation()
      const src = loadImageButton.dataset.externalImageSrc
      if (isSafeImageSrc(src)) {
        const img = document.createElement("img")
        img.src = src
        img.alt = loadImageButton.dataset.externalImageAlt ?? ""
        if (loadImageButton.title) img.title = loadImageButton.title
        img.className = "markdown-image"
        img.loading = "lazy"
        img.referrerPolicy = "no-referrer"
        img.setAttribute("referrerpolicy", "no-referrer")
        const container = loadImageButton.closest(".image-container")
        if (container) {
          container.classList.remove("markdown-external-image-gate")
          container.replaceChildren(img)
        } else {
          loadImageButton.replaceWith(img)
        }
      }
      return
    }
    if (followDesktopLink(e)) return

    // Check for artifact link button
    const artifactButton = target.closest(
      ".artifact-link-button"
    ) as HTMLButtonElement
    if (
      artifactButton &&
      artifactButton.dataset.artifactid &&
      props.viewArtifact
    ) {
      e.preventDefault()
      e.stopPropagation()
      blurButtonBeforePanelOpen(artifactButton)

      const artifactID = artifactButton.dataset.artifactid
      artifactButton.classList.add("loading")

      try {
        const agentID = artifactButton.dataset.agentid
        if (agentID) props.viewArtifact(artifactID, agentID)
        else props.viewArtifact(artifactID)
      } finally {
        artifactButton.classList.remove("loading")
      }
      return
    }

    // Check for subject link button
    const subjectButton = target.closest(
      ".subject-link-button"
    ) as HTMLButtonElement
    if (
      subjectButton &&
      subjectButton.dataset.subjectid &&
      props.viewSubjectById
    ) {
      e.preventDefault()
      e.stopPropagation()
      blurButtonBeforePanelOpen(subjectButton)

      const subjectID = subjectButton.dataset.subjectid
      subjectButton.classList.add("loading")

      try {
        await props.viewSubjectById(subjectID)
      } finally {
        subjectButton.classList.remove("loading")
      }
      return
    }

    // Check for memory link button
    const memoryButton = target.closest(
      ".memory-link-button"
    ) as HTMLButtonElement
    if (memoryButton && memoryButton.dataset.pairid && props.viewMemory) {
      e.preventDefault()
      e.stopPropagation()
      blurButtonBeforePanelOpen(memoryButton)

      const pairID = memoryButton.dataset.pairid

      // Add loading state to button for visual feedback
      memoryButton.classList.add("loading")

      try {
        // Use the shared viewMemory function from the hook
        await props.viewMemory(pairID)
      } finally {
        memoryButton.classList.remove("loading")
      }
      return
    }

    // Check for code block copy button
    const codeBlockButton = target.closest(".copy-button") as HTMLButtonElement
    // Check for inline code copy button
    const inlineButton = target.closest(
      ".inline-copy-button"
    ) as HTMLButtonElement
    // Check for blockquote copy button
    const quoteButton = target.closest(
      ".quote-copy-button"
    ) as HTMLButtonElement

    const button = codeBlockButton || inlineButton || quoteButton
    const isInline = !!inlineButton

    const code = button ? copyButtonPayload(button) : null
    if (button && code) {
      e.preventDefault()
      e.stopPropagation()

      // Use appropriate icon size based on button type
      const iconSize = isInline ? "10" : quoteButton ? "14" : "16"

      // copyTextToClipboard falls back to execCommand on mobile WebViews
      // where navigator.clipboard is unavailable (#1552).
      copyTextToClipboard(code).then((success) => {
        if (!success) {
          toast.error(t(msg("Failed to copy to clipboard")))
          return
        }
        triggerHaptic(HapticPattern.Light)
        // Visual feedback - temporarily change icon to checkmark
        const originalHTML = button.innerHTML
        const originalLabel =
          button.getAttribute("aria-label") ?? t(msg("Copy code to clipboard"))
        button.setAttribute("aria-label", t(msg("Copied!")))
        button.innerHTML = `<svg data-v2-icon="check" aria-hidden="true" xmlns="http://www.w3.org/2000/svg" width="${iconSize}" height="${iconSize}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round"><path d="M4.75 12.5 L9.75 17.5 L19.25 6.5"/></svg>`
        button.classList.add("copied")
        setTimeout(() => {
          button.innerHTML = originalHTML
          button.setAttribute("aria-label", originalLabel)
          button.classList.remove("copied")
        }, 2000)
      })
    }
  }

  // SolidJS: Use Show for reactive conditional rendering instead of early return
  const hasContent = () => props.children && typeof props.children === "string"

  return (
    <Show when={hasContent()}>
      <MarkdownBlocks
        blocks={blocks()}
        class={`markdown-content ${cssClass()}`}
        onClick={handleClick}
        ref={(element) => {
          contentElement = element
        }}
      />
      <Show when={props.linkPreviews}>
        <InlineLinkPreviewPopover container={() => contentElement} />
      </Show>
      <Show when={props.linkPreviews && linkPreviewSlots().length > 0}>
        <For each={linkPreviewSlots()}>
          {(slot) => (
            <Portal mount={slot.host}>
              <LinkPreviewCard
                url={slot.url}
                label={slot.label}
                streaming={props.streaming}
              />
            </Portal>
          )}
        </For>
      </Show>
      <Show when={!props.disableDittoLinks}>
        <For each={memoryMentionIds()}>
          {(shareId) => (
            <MarkdownMemoryMention
              shareId={shareId}
              container={() => contentElement}
              blocks={blocks()}
            />
          )}
        </For>
        <For each={workflowMentionIds()}>
          {(mentionId) => (
            <MarkdownWorkflowMention
              mentionId={mentionId}
              container={() => contentElement}
              blocks={blocks()}
            />
          )}
        </For>
        <For each={agentMentionIds()}>
          {(mentionId) => (
            <MarkdownAgentMention
              mentionId={mentionId}
              container={() => contentElement}
              blocks={blocks()}
            />
          )}
        </For>
        <Show when={fileMentionIds().length > 0}>
          <div class="flex flex-wrap gap-2" aria-label="Attached images">
            <For each={fileMentionIds()}>
              {(id) => (
                <MarkdownFileMention
                  id={id}
                  container={() => contentElement}
                  blocks={blocks()}
                />
              )}
            </For>
          </div>
        </Show>
      </Show>
    </Show>
  )
}

const MarkdownRendererWithDittoLinks = (props: MarkdownRendererProps) => {
  // Use the shared viewer hooks for handling artifact, memory, and subject links.
  const { viewArtifact } = useArtifactViewer()
  const { viewMemory } = useMemoryViewer()
  const { viewSubjectById } = useSubjectViewer()

  return (
    <MarkdownRendererBody
      {...props}
      viewArtifact={viewArtifact}
      viewMemory={viewMemory}
      viewSubjectById={viewSubjectById}
    />
  )
}

const MarkdownRenderer = (props: MarkdownRendererProps) => (
  <Show
    when={!props.disableDittoLinks}
    fallback={<MarkdownRendererBody {...props} />}
  >
    <MarkdownRendererWithDittoLinks {...props} />
  </Show>
)

export default MarkdownRenderer
