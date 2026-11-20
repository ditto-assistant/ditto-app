import { queryData } from "@/lib/queryData"
import DOMPurify, { type Config as DOMPurifyConfig } from "dompurify"
import { marked, Marked, type Tokens } from "marked"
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
import {
  BlockHtmlCache,
  patchMarkdownBlocks,
  type PlacedBlock,
} from "@/lib/markdownBlocks"
import { toast } from "@/lib/toast"
import { msg, useT } from "@/i18n"
import { useArtifactViewer } from "@/hooks/useArtifactViewer"
import { useMemoryViewer } from "@/hooks/useMemoryViewer"
import { useSubjectViewer } from "@/hooks/useSubjectViewer"
import { copyTextToClipboard } from "@/lib/clipboard"
import { type DittoLinkKind, parseDittoLink } from "@/lib/ditto-links"
import { HapticPattern, triggerHaptic } from "@/lib/haptics"
import { brandedConnectorsVersion } from "@/lib/brandedConnectors"
import {
  type ContextMentionKind,
  decorateContextMentionsForMarkdown,
  resolveContextMentionDisplay,
} from "@/lib/contextMentionPresentation"
import { artifactMentionId } from "@/lib/contextMentions"
import {
  markdownMath,
  mathRendererReady,
  renderTexHtml,
  withMath,
} from "@/lib/markdownMath"
import {
  createSanitizingFormatter,
  isWordsCodeHeader,
  loadWords,
  markdownEngine,
  prepareWordsSource,
  readHookElement,
  mathSourceKey,
  type PreparedWordsSource,
  rawHtmlPlaceholderIndex,
  WORDS_BLOCKED_IMAGE,
  WORDS_LINK_PREFIX,
  wordsCodeBlockBody,
  type WordsHtmlModule,
  type WordsHtmlOptions,
  wordsModule,
  wordsUrlTransform,
} from "@/lib/wordsMarkdown"
import { useArtifactMention } from "@/hooks/useArtifactMention"
import { useMemoryShare } from "@/hooks/useMemoryShare"
import { isShareId } from "@/lib/memoryLinks"
import { ArtifactMentionPreview } from "@/components/ArtifactMentionPreview"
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
      return renderDittoLinkButton({
        kind: kind as DittoLinkKind,
        id,
        agentId: kind === "artifact" ? node.dataset.agentid : undefined,
        text: label
          ? Array.from(label.childNodes).map(sanitizeStyledHtmlNode).join("")
          : children,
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

/** Marked can hoist text out of inline styled spans when wrapping them in paragraphs. */
export const repairStyledInlineSpansInParsedMarkdown = (html: string) => {
  const container = inertDocument.createElement("div")
  container.innerHTML = html

  container
    .querySelectorAll("span.markdown-html-inline, mark.markdown-html-inline")
    .forEach((element) => {
      const next = element.nextSibling
      if (next?.nodeType !== Node.TEXT_NODE) return

      const text = next.textContent ?? ""
      if (!text) return

      element.appendChild(document.createTextNode(text))
      next.remove()
    })

  return container.innerHTML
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

export const renderLinkText = (text: string) => {
  const parsedText = linkTextParser.parseInline(text) as string
  const template = document.createElement("template")
  template.innerHTML = parsedText

  return Array.from(template.content.childNodes)
    .map((node) => sanitizeLinkTextNode(node))
    .join("")
}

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

/** Link text HTML another renderer produced, reduced to the link-text allowlist. */
const sanitizeRenderedLinkText = (html: string) => {
  const template = document.createElement("template")
  template.innerHTML = html
  const rendered = Array.from(template.content.childNodes)
    .map((node) => sanitizeLinkTextNode(node))
    .join("")
  const accessible = (template.content.textContent ?? "")
    .replace(/\s+/g, " ")
    .trim()
  return { rendered, accessible }
}

export const renderDittoLinkButton = ({
  kind,
  id,
  text,
  renderedLinkText,
  title,
  agentId,
  extraAttributes = "",
}: {
  kind: DittoLinkKind
  id: string
  text: string
  /** Link text already rendered to HTML (Words); replaces parsing `text`. */
  renderedLinkText?: { rendered: string; accessible: string }
  title?: string | null
  agentId?: string
  /** Extra HTML attribute string spliced into the <button> opening tag.
      Caller is responsible for escaping. Used by the WYSIWYG editor to add
      contenteditable="false" and data-markdown-link for round-tripping. */
  extraAttributes?: string
}) => {
  const renderedText = renderedLinkText?.rendered ?? renderLinkText(text)
  const accessibleText = escapeHtmlAttribute(
    renderedLinkText?.accessible ?? getAccessibleLinkText(text)
  )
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
  html: string
}) {
  const { title } = useArtifactMention(() => props.id)
  createEffect(
    () => ({
      html: props.html,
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
  html: string
}) {
  const t = useT()
  const share = useMemoryShare(() => props.shareId)
  createEffect(
    () => ({
      html: props.html,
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

// The markup below is shared by the marked renderers and the Words hooks
// (DITTO-3034 experiment), so both engines draw the same DOM.

const codeBlockHtml = (language: string, escapedCode: string) => {
  const languageClass = language || "text"
  const languageLabel = language
    ? `<div class="code-block-header"><span class="code-language-label">${escapeHtml(language)}</span></div>`
    : ""

  return `<div class="code-block-wrapper"${language ? ` data-code-language="${escapeHtmlAttribute(language)}"` : ""}>
        ${languageLabel}
        <div class="copy-button-container">
          <button class="copy-button" title="Copy code" aria-label="Copy code to clipboard">
            <svg data-v2-icon="copy" aria-hidden="true" xmlns="http://www.w3.org/2000/svg" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round"><rect x="8.2" y="7.8" width="10.6" height="11"/><path d="M15.8 7.8 V5.2 H5.2 V16.2 H8.2"/></svg>
          </button>
        </div>
        <div class="code-container">
          <pre><code class="language-${languageClass}">${escapedCode}</code></pre>
        </div>
      </div>`
}

// Agent replies often put copy-worthy prose in quotes, so quotes get a copy
// button like code blocks. The rendered plain text (not the raw markdown) is
// what lands on the clipboard.
const blockquoteHtml = (body: string) => `<div class="blockquote-wrapper">
        <button class="quote-copy-button" title="Copy quote" aria-label="Copy quote to clipboard">
          <svg data-v2-icon="copy" aria-hidden="true" xmlns="http://www.w3.org/2000/svg" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round"><rect x="8.2" y="7.8" width="10.6" height="11"/><path d="M15.8 7.8 V5.2 H5.2 V16.2 H8.2"/></svg>
        </button>
        <blockquote>${body}</blockquote>
      </div>`

const inlineCodeHtml = (escapedCode: string) =>
  `<span class="inline-code-container"><code>${escapedCode}</code><button class="inline-copy-button" title="Copy code" aria-label="Copy code to clipboard"><svg data-v2-icon="copy" aria-hidden="true" xmlns="http://www.w3.org/2000/svg" width="10" height="10" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round"><rect x="8.2" y="7.8" width="10.6" height="11"/><path d="M15.8 7.8 V5.2 H5.2 V16.2 H8.2"/></svg></button></span>`

/**
 * A markdown link. `text` is the link's markdown source (marked); Words
 * passes `rendered`, the link text it already turned into HTML.
 */
const renderMarkdownLink = ({
  href,
  title,
  text,
  rendered,
}: {
  href: string
  title?: string | null
  text: string
  rendered?: string
}) => {
  const contextMention = href.match(
    /^ditto-context:\/\/(app|mcp_server|github_repo|artifact|memory|workflow)\/(.+)$/
  )
  if (contextMention) {
    const kind = contextMention[1] as ContextMentionKind
    const id = contextMention[2] ?? ""
    const display = resolveContextMentionDisplay(kind, id)
    const fileId = kind === "artifact" ? artifactMentionId(id) : null
    if (fileId)
      return renderDittoLinkButton({
        kind: "artifact",
        id: fileId,
        text: "Attached file",
        extraAttributes: `data-context-file-id="${fileId}"`,
      })
    const label = escapeHtml(display.label)
    const accessibleLabel = escapeHtmlAttribute(display.accessibleLabel)
    const icon = `<span class="context-mention-icon" aria-hidden="true">${display.iconMarkup}</span>`
    // A memory reference: MarkdownMemoryMention relabels it with the
    // linked turn's title once the share is read.
    // A memory id that is not a share id cannot be a link; render it as
    // a plain mention rather than letting the generic branch link it.
    if (kind === "memory" && !isShareId(id))
      return `<span class="context-mention integration-mention integration-mention-memory" title="${accessibleLabel}" aria-label="${accessibleLabel}">${icon}${label}</span>`
    if (kind === "memory" && display.href)
      return `<a href="${escapeHtmlAttribute(display.href)}" target="_blank" rel="noopener noreferrer" class="context-mention memory-mention" data-memory-share-id="${id}" title="${accessibleLabel}" aria-label="${accessibleLabel}">${icon}<span data-ditto-link-label>${label}</span></a>`
    if (display.href) {
      return `<a href="${escapeHtmlAttribute(display.href)}" target="_blank" rel="noopener noreferrer" class="context-mention repo-mention" title="${accessibleLabel}" aria-label="${accessibleLabel}">${icon}${label}</a>`
    }
    const classKind = kind === "mcp_server" ? "mcp" : kind
    return `<span class="context-mention integration-mention integration-mention-${classKind}" title="${accessibleLabel}" aria-label="${accessibleLabel}">${icon}${label}</span>`
  }
  const renderedLinkText =
    rendered === undefined ? undefined : sanitizeRenderedLinkText(rendered)
  const dittoLink = parseDittoLink(href)
  if (dittoLink) {
    return renderDittoLinkButton({
      kind: dittoLink.kind,
      id: dittoLink.id,
      agentId: dittoLink.agentId,
      text,
      renderedLinkText,
      title,
    })
  }
  const renderedText = renderedLinkText?.rendered ?? renderLinkText(text)
  // Disallowed schemes (javascript:, data:, ...) render as plain text.
  if (!isSafeLinkHref(href ?? "")) {
    return renderedText
  }
  // Regular links - open in new tab
  const escapedHref = href ? escapeHtmlAttribute(href) : ""
  const escapedTitle = title ? ` title="${escapeHtmlAttribute(title)}"` : ""
  return `<a href="${escapedHref}" target="_blank" rel="noopener noreferrer"${escapedTitle}>${renderedText}</a>`
}

const renderMarkdownImage = ({
  href,
  title,
  text,
}: {
  href: string
  title?: string | null
  text: string
}) => {
  // Disallowed schemes render as the alt text instead of an <img>.
  if (!isSafeImageSrc(href ?? "")) {
    return text ? escapeHtml(text) : ""
  }
  const escapedHref = href ? escapeHtmlAttribute(href) : ""
  const escapedAlt = text ? escapeHtmlAttribute(text) : ""
  const escapedTitle = title ? ` title="${escapeHtmlAttribute(title)}"` : ""
  // The `loaded` class is added by a delegated listener, not an inline
  // handler, so rendered markdown never needs inline script.
  return `<div class="image-container"><img src="${escapedHref}" alt="${escapedAlt}"${escapedTitle} class="markdown-image" loading="lazy" /></div>`
}

// Configure marked with custom renderer using marked.use() (v5+ API)
marked.use({
  gfm: true,
  breaks: true,
  renderer: {
    code({ text, lang }: { text: string; lang?: string }) {
      return codeBlockHtml(normalizeCodeLanguage(lang), escapeHtml(text))
    },
    blockquote({ tokens }: Tokens.Blockquote) {
      return blockquoteHtml(this.parser.parse(tokens) as string)
    },
    codespan({ text }: { text: string }) {
      return inlineCodeHtml(escapeHtml(text))
    },
    html({ text }: { text: string }) {
      return renderSafeStyledHtml(text)
    },
    link({
      href,
      title,
      text,
    }: {
      href: string
      title?: string | null
      text: string
    }) {
      return renderMarkdownLink({ href, title, text })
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
      return renderMarkdownImage({ href, title, text })
    },
  },
})

// Typeset \(…\), $…$, \[…\] and $$…$$ (DITTO-1496). Registered on the
// shared instance but inert outside withMath, which the `math` prop and chat
// copy (MessageActions) turn on.
marked.use(markdownMath())

// Last line of defence over the whole rendered string. The renderers above
// already escape and allowlist, so this should be a no-op; it exists so one
// missed escape cannot become script. It keeps what they legitimately emit:
// styles, data-/aria- attributes, copy buttons, inline SVG icons and links'
// target="_blank".
// KaTeX's MathML wraps each formula in <semantics> with its TeX in an
// <annotation>; both hold only text, so they are kept for screen readers
// (annotation-xml, which can carry HTML, stays forbidden).
const renderedMarkdownPurifyConfig: DOMPurifyConfig = {
  ADD_ATTR: ["target", "encoding"],
  ADD_TAGS: ["semantics", "annotation"],
}

const sanitizeRenderedMarkdown = (parsed: string) =>
  DOMPurify.sanitize(
    repairStyledInlineSpansInParsedMarkdown(parsed),
    renderedMarkdownPurifyConfig
  )

// Rendered HTML of one top-level block, by everything that decides it: the
// block's source, whether math is on and typeset, and the document's link
// reference definitions (the lexer resolves [text][ref] against them).
const blockHtmlCache = new BlockHtmlCache()

/**
 * Render markdown as its top-level blocks, each lexed once with the whole
 * source and then parsed and sanitized on its own (cached by its source), so
 * a growing reply re-renders only its last block. Joined, the blocks are the
 * same HTML a single marked.parse of the source produces: this marked
 * instance has no hooks or walkTokens, and its parser renders tokens
 * independently.
 */
export const renderMarkdownBlocks = (source: string, math = false) => {
  const run = () => {
    const preprocessed = decorateContextMentionsForMarkdown(
      sanitizeStyledHtmlInMarkdown(decodeEscapedSafeMarkdownHtml(source))
    )
    const tokens = marked.lexer(preprocessed)
    const links = Object.keys(tokens.links ?? {}).length
      ? JSON.stringify(tokens.links)
      : ""
    const mode = math ? (mathRendererReady() ? "math+" : "math") : "plain"
    // A branded connector's mention draws as its app once its server list
    // has loaded; a block rendered before that renders again.
    const brands = /ditto-context:\/\/mcp_server\//.test(preprocessed)
      ? brandedConnectorsVersion()
      : 0
    return tokens.map((token) =>
      blockHtmlCache.get(
        `${mode}\u0000${brands}\u0000${links}\u0000${token.raw}`,
        () => sanitizeRenderedMarkdown(marked.parser([token]) as string)
      )
    )
  }
  return math ? withMath(run) : run()
}

// ---------------------------------------------------------------------------
// Words (DITTO-3034 experiment, off by default; see src/lib/wordsMarkdown.ts)

const sanitizeWordsHtml = (html: string) =>
  DOMPurify.sanitize(html, renderedMarkdownPurifyConfig)

// Hooks receive the HTML of one element Words generated and return ours.
// Order matters: each hook sees what the earlier ones returned. Raw-HTML
// placeholders (inline code) are swapped first so their links and quotes get
// the same treatment; the anchor hook, which inserts Ditto buttons, runs last.
const wordsHooks = (
  prepared: () => PreparedWordsSource
): NonNullable<WordsHtmlOptions["components"]> => ({
  inlineCode: (html) => {
    const element = readHookElement(html, "code")
    if (!element) return html
    const placeholder = rawHtmlPlaceholderIndex(element.inner)
    if (placeholder !== undefined) return prepared().html[placeholder] ?? ""
    return inlineCodeHtml(element.inner)
  },
  blockquote: (html) => {
    const element = readHookElement(html, "blockquote")
    return element ? blockquoteHtml(element.inner) : html
  },
  div: (html) => {
    // Code blocks: Words' header and buttons give way to ours.
    if (isWordsCodeHeader(html)) return ""
    const element = readHookElement(html, "div")
    if (element?.attributes.get("data-markdown") !== "code-block") return html
    // Words labels a fence with no language "text", like an explicit one.
    const language = normalizeCodeLanguage(
      element.attributes.get("data-language")
    )
    return codeBlockHtml(
      language === "text" ? "" : language,
      wordsCodeBlockBody(element.inner)
    )
  },
  svg: (html) => {
    const element = readHookElement(html, "svg")
    const kind = element?.attributes.get("data-markdown")
    if (!element || (kind !== "math" && kind !== "math-display")) return html
    const tex = element.attributes.get("aria-label") ?? ""
    const display = kind === "math-display"
    return renderTexHtml(
      tex,
      display,
      html,
      prepared().math.get(mathSourceKey(tex, display))
    )
  },
  img: (html) => {
    const element = readHookElement(html, "img")
    const src = element?.attributes.get("src")
    if (!element || !src) return ""
    const alt = element.attributes.get("alt") ?? ""
    // A source the URL check refused: the alt text, as marked renders it.
    if (src === WORDS_BLOCKED_IMAGE) return escapeHtml(alt)
    return renderMarkdownImage({
      href: src,
      title: element.attributes.get("title"),
      text: alt,
    })
  },
  a: (html) => {
    const element = readHookElement(html, "a")
    if (!element) return html
    const href = element.attributes.get("href")
    // No href: an unsafe scheme Words dropped, or a destination still
    // arriving. Either way, the text alone.
    if (href === undefined)
      return sanitizeRenderedLinkText(element.inner).rendered
    const title = element.attributes.get("title")
    if (href.startsWith(WORDS_LINK_PREFIX)) {
      let dittoHref = ""
      try {
        dittoHref = decodeURIComponent(href.slice(WORDS_LINK_PREFIX.length))
      } catch {
        return sanitizeRenderedLinkText(element.inner).rendered
      }
      return renderMarkdownLink({
        href: dittoHref,
        title,
        text: "",
        rendered: element.inner,
      })
    }
    // Footnote references and back-links stay in-page.
    if (href.startsWith("#")) return html
    return renderMarkdownLink({
      href,
      title,
      text: "",
      rendered: element.inner,
    })
  },
})

let wordsInstances = 0

type WordsDomRenderer = ReturnType<WordsHtmlModule["createDomRenderer"]>

/**
 * The markdown container when Words renders it. Words' DOM renderer owns the
 * children: completed blocks keep their nodes, and only the changing tail is
 * patched as the source grows.
 */
function WordsMarkdownBlocks(props: {
  words: WordsHtmlModule
  source: string
  streaming: boolean
  math: boolean
  class: string
  onClick: (event: MouseEvent) => void
  ref: (element: HTMLDivElement) => void
  onRender: (element: HTMLDivElement) => void
}) {
  const element = (
    <div class={props.class} onClick={props.onClick} />
  ) as HTMLDivElement
  element.addEventListener("load", markLoadedMarkdownImage, true)
  props.ref(element)

  const idPrefix = `md${++wordsInstances}-`
  let prepared: PreparedWordsSource = { source: "", html: [], math: new Map() }
  let renderer: WordsDomRenderer | undefined
  let typesetWith: boolean | undefined
  let brandsSeen: number | undefined

  const mount = (words: WordsHtmlModule, math: boolean) => {
    renderer?.disconnect()
    element.replaceChildren()
    const options: WordsHtmlOptions = {
      math,
      controls: false,
      lineNumbers: false,
      idPrefix,
      urlTransform: wordsUrlTransform(isSafeLinkHref, isSafeImageSrc),
      components: wordsHooks(() => prepared),
    }
    renderer = words.createDomRenderer(
      element,
      options,
      createSanitizingFormatter(words, options, sanitizeWordsHtml)
    )
    renderer.connect()
  }
  onCleanup(() => renderer?.disconnect())

  createRenderEffect(
    () => {
      const source = props.source
      const math = !!props.math
      return {
        words: props.words,
        source,
        math,
        streaming: !!props.streaming,
        onRender: props.onRender,
        // Math typesets with KaTeX once it has loaded (Words' SVG until
        // then); a branded connector mention draws as its app once the
        // server list has loaded. Either change re-renders completed blocks.
        katex: math && /\$|\\[([]/.test(source) && mathRendererReady(),
        brands: /ditto-context:\/\/mcp_server\/|@mcp:/.test(source)
          ? brandedConnectorsVersion()
          : 0,
      }
    },
    ({ words, source, math, streaming, onRender, katex, brands }) => {
      if (
        renderer === undefined ||
        katex !== typesetWith ||
        brands !== brandsSeen
      )
        mount(words, math)
      typesetWith = katex
      brandsSeen = brands
      prepared = prepareWordsSource(source, {
        streaming,
        math,
        decorate: (markdown) =>
          decorateContextMentionsForMarkdown(
            decodeEscapedSafeMarkdownHtml(markdown)
          ),
        renderHtml: renderSafeStyledHtml,
      })
      renderer!.update(prepared.source, streaming, streaming)
      onRender(element)
    }
  )
  return element
}

const markLoadedMarkdownImage = (event: Event) => {
  const target = event.target
  if (target instanceof HTMLImageElement && target.matches(".markdown-image"))
    target.classList.add("loaded")
}

// Mention ids of one rendered block. Blocks repeat across streaming passes, so
// the parse is cached with the block.
const blockMentionCache = new Map<string, string[]>()
const blockMentionIds = (
  html: string,
  attribute: string,
  read: (node: HTMLElement) => string
): string[] => {
  const key = `${attribute}\u0000${html}`
  const hit = blockMentionCache.get(key)
  if (hit) return hit
  const template = document.createElement("template")
  template.innerHTML = html
  const ids = Array.from(
    template.content.querySelectorAll<HTMLElement>(`[${attribute}]`)
  ).map(read)
  blockMentionCache.set(key, ids)
  if (blockMentionCache.size > 500) {
    const oldest = blockMentionCache.keys().next().value
    if (oldest !== undefined) blockMentionCache.delete(oldest)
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
  props.ref(element)
  let placed: PlacedBlock[] = []
  createRenderEffect(
    () => props.blocks,
    (next) => {
      placed = patchMarkdownBlocks(element, placed, next)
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
}

const MarkdownRenderer = (props: MarkdownRendererProps) => {
  const t = useT()
  const cssClass = () => props.class || props.className || ""

  // Use the shared viewer hooks for handling memory and subject links
  const { viewArtifact } = useArtifactViewer()
  const { viewMemory } = useMemoryViewer()
  const { viewSubjectById } = useSubjectViewer()

  // Coalesce parses with a leading+trailing throttle. `marked.parse` runs over
  // the ENTIRE accumulated string and replaces innerHTML, so re-parsing on every
  // streamed token is O(n²) and janks long replies. The throttle parses the
  // first change IMMEDIATELY (so static content — the common case — is identical
  // to before, no first-paint delay) and then at most once per window plus a
  // final trailing parse, bounding streaming work without a `streaming` prop.
  // The DITTO-3034 benchmark page overrides the window to measure each
  // engine per chunk; the app never sets it.
  const MARKDOWN_THROTTLE_MS =
    (globalThis as { __dittoMarkdownThrottleMs?: number })
      .__dittoMarkdownThrottleMs ?? 60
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

  // DITTO-3034 experiment: Words renders once it has loaded; until then, and
  // wherever it cannot run, marked does.
  const wordsEnabled = markdownEngine === "words"
  if (wordsEnabled) void loadWords()
  const activeWords = () => (wordsEnabled ? wordsModule() : undefined)

  // The rendered blocks. Math re-renders once KaTeX has loaded (until then
  // it shows its TeX source); renderMarkdownBlocks reads that signal.
  const blocks = createMemo(() => {
    if (activeWords()) return [] as string[]
    const source = parseSource()
    if (!source) return [] as string[]
    const markdown = props.streaming ? closeStreamingMarkdown(source) : source
    return renderMarkdownBlocks(markdown, !!props.math)
  })

  // Words writes the DOM itself, so its mentions are read from the DOM after
  // each render; `rendered` changes whenever that DOM may have.
  // Written from WordsMarkdownBlocks' render effect, which first runs while
  // the component is being created (an owned scope).
  const [wordsRender, setWordsRender] = createSignal(
    {
      rendered: 0,
      memory: [] as string[],
      files: [] as string[],
    },
    { ownedWrite: true }
  )
  const sameIds = (a: readonly string[], b: readonly string[]) =>
    a.length === b.length && a.every((id, index) => id === b[index])
  const onWordsRender = (element: HTMLDivElement) => {
    const read = (attribute: string, value: (node: HTMLElement) => string) => [
      ...new Set(
        Array.from(
          element.querySelectorAll<HTMLElement>(`[${attribute}]`),
          value
        )
      ),
    ]
    const memory = read(
      "data-memory-share-id",
      (node) => node.dataset.memoryShareId!
    )
    const files = read(
      "data-context-file-id",
      (node) => node.dataset.contextFileId!
    )
    setWordsRender((previous) => ({
      rendered: previous.rendered + 1,
      memory: sameIds(previous.memory, memory) ? previous.memory : memory,
      files: sameIds(previous.files, files) ? previous.files : files,
    }))
  }

  // The whole rendered document; it changes whenever a block does, which is
  // when the mention hydrators below must look at the DOM again.
  const htmlContent = createMemo(() =>
    activeWords() ? `words:${wordsRender().rendered}` : blocks().join("")
  )

  let contentElement: HTMLDivElement | undefined
  const mentionIds = (
    attribute: string,
    read: (node: HTMLElement) => string,
    fromWords: () => string[]
  ) =>
    createMemo(() => {
      if (activeWords()) return fromWords()
      const found = new Set<string>()
      for (const html of blocks()) {
        if (!html.includes(`${attribute}=`)) continue
        for (const id of blockMentionIds(html, attribute, read)) found.add(id)
      }
      return [...found]
    })
  const memoryMentionIds = mentionIds(
    "data-memory-share-id",
    (node) => node.dataset.memoryShareId!,
    () => wordsRender().memory
  )
  const fileMentionIds = mentionIds(
    "data-context-file-id",
    (node) => node.dataset.contextFileId!,
    () => wordsRender().files
  )

  // Handle copy button clicks via event delegation
  const handleClick = async (e: MouseEvent) => {
    const target = e.target as HTMLElement

    // Check for artifact link button
    const artifactButton = target.closest(
      ".artifact-link-button"
    ) as HTMLButtonElement
    if (artifactButton && artifactButton.dataset.artifactid) {
      e.preventDefault()
      e.stopPropagation()
      blurButtonBeforePanelOpen(artifactButton)

      const artifactID = artifactButton.dataset.artifactid
      artifactButton.classList.add("loading")

      try {
        const agentID = artifactButton.dataset.agentid
        if (agentID) viewArtifact(artifactID, agentID)
        else viewArtifact(artifactID)
      } finally {
        artifactButton.classList.remove("loading")
      }
      return
    }

    // Check for subject link button
    const subjectButton = target.closest(
      ".subject-link-button"
    ) as HTMLButtonElement
    if (subjectButton && subjectButton.dataset.subjectid) {
      e.preventDefault()
      e.stopPropagation()
      blurButtonBeforePanelOpen(subjectButton)

      const subjectID = subjectButton.dataset.subjectid
      subjectButton.classList.add("loading")

      try {
        await viewSubjectById(subjectID)
      } finally {
        subjectButton.classList.remove("loading")
      }
      return
    }

    // Check for memory link button
    const memoryButton = target.closest(
      ".memory-link-button"
    ) as HTMLButtonElement
    if (memoryButton && memoryButton.dataset.pairid) {
      e.preventDefault()
      e.stopPropagation()
      blurButtonBeforePanelOpen(memoryButton)

      const pairID = memoryButton.dataset.pairid

      // Add loading state to button for visual feedback
      memoryButton.classList.add("loading")

      try {
        // Use the shared viewMemory function from the hook
        await viewMemory(pairID)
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
      <Show
        when={activeWords()}
        fallback={
          <MarkdownBlocks
            blocks={blocks()}
            class={`markdown-content ${cssClass()}`}
            onClick={handleClick}
            ref={(element) => {
              contentElement = element
            }}
          />
        }
      >
        {(words) => (
          <WordsMarkdownBlocks
            words={words()}
            source={parseSource()}
            streaming={!!props.streaming}
            math={!!props.math}
            class={`markdown-content ${cssClass()}`}
            onClick={handleClick}
            ref={(element) => {
              contentElement = element
            }}
            onRender={onWordsRender}
          />
        )}
      </Show>
      <For each={memoryMentionIds()}>
        {(shareId) => (
          <MarkdownMemoryMention
            shareId={shareId}
            container={() => contentElement}
            html={htmlContent()}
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
                html={htmlContent()}
              />
            )}
          </For>
        </div>
      </Show>
    </Show>
  )
}

export default MarkdownRenderer
