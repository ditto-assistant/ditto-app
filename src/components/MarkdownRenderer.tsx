import { marked, Marked, type Tokens } from "marked"
import {
  createEffect,
  createMemo,
  createSignal,
  onCleanup,
  Show,
} from "solid-js"
import { toast } from "sonner-solid"
import { msg, useT } from "@/i18n"
import { useArtifactViewer } from "@/hooks/useArtifactViewer"
import { useMemoryViewer } from "@/hooks/useMemoryViewer"
import { useSubjectViewer } from "@/hooks/useSubjectViewer"
import { copyTextToClipboard } from "@/lib/clipboard"
import { type DittoLinkKind, parseDittoLink } from "@/lib/ditto-links"
import { HapticPattern, triggerHaptic } from "@/lib/haptics"
import gmailIcon from "@/components/apps/google-icons/gmail.svg?raw"
import googleCalendarIcon from "@/components/apps/google-icons/google-calendar.svg?raw"
import googleDocsIcon from "@/components/apps/google-icons/google-docs.svg?raw"
import googleDriveIcon from "@/components/apps/google-icons/google-drive.svg?raw"
import googleSheetsIcon from "@/components/apps/google-icons/google-sheets.svg?raw"
import notionIcon from "@lobehub/icons-static-svg/icons/notion.svg?raw"
import perplexityIcon from "@lobehub/icons-static-svg/icons/perplexity-color.svg?raw"
import "./MarkdownRenderer.css"

// Reusable elements for HTML escaping/unescaping (avoids allocation on each call)
const escapeDiv = document.createElement("div")
const escapeHtml = (text: string) => {
  escapeDiv.textContent = text
  return escapeDiv.innerHTML
}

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
const quoteTextContainer = document.createElement("div")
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

const escapedSafeHtmlTagPattern =
  /&lt;(\/?)(span|div|mark|b|strong|i|em|u|br)\b([^\n]*?)&gt;/gi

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
  "BR",
])

const stylableHtmlTags = new Set(["SPAN", "DIV", "MARK"])

const safeColorPattern =
  /^(#[0-9a-f]{3,8}|rgba?\(\s*\d{1,3}\s*,\s*\d{1,3}\s*,\s*\d{1,3}(?:\s*,\s*(?:0|1|0?\.\d+))?\s*\)|hsla?\(\s*[\d.]+(?:deg|rad|turn)?\s*,\s*[\d.]+%\s*,\s*[\d.]+%(?:\s*,\s*(?:0|1|0?\.\d+))?\s*\)|var\(--[a-z0-9-]+\)|currentColor)$/i

const safeGradientPattern =
  /^linear-gradient\(\s*(?:to\s+(?:top|right|bottom|left)(?:\s+(?:top|right|bottom|left))?|-?\d+(?:deg|rad|turn)|#[0-9a-f]{3,8}|rgba?\([^)]+\)|hsla?\([^)]+\)|var\(--[a-z0-9-]+\)|[a-z]+)(?:\s*,\s*(?:#[0-9a-f]{3,8}|rgba?\([^)]+\)|hsla?\([^)]+\)|var\(--[a-z0-9-]+\)|[a-z]+)(?:\s+\d{1,3}%)?){1,}\s*\)$/i

const safeLengthPattern =
  /^(?:0?\.\d+|1(?:\.\d+)?|2(?:\.0)?)rem$|^(?:0?\.\d+|1(?:\.\d+)?|2(?:\.0)?)em$|^(?:1[0-9]|2[0-4])px$/i

const sanitizeStyleDeclaration = (property: string, value: string) => {
  const normalizedProperty = property.trim().toLowerCase()
  const normalizedValue = value.trim()
  const lowerValue = normalizedValue.toLowerCase()

  if (!normalizedValue || lowerValue.includes("url(")) return null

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
    safeLengthPattern.test(normalizedValue)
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

  if (!styledHtmlTags.has(node.tagName)) {
    return children
  }

  const tagName = node.tagName.toLowerCase()
  if (tagName === "br") return "<br>"

  const style =
    stylableHtmlTags.has(node.tagName) && node.getAttribute("style")
      ? sanitizeInlineStyle(node.getAttribute("style") ?? "")
      : ""
  const styleAttribute = style ? ` style="${escapeHtml(style)}"` : ""
  const classAttribute =
    node.tagName === "DIV"
      ? ' class="markdown-html-block"'
      : stylableHtmlTags.has(node.tagName)
        ? ' class="markdown-html-inline"'
        : ""

  return `<${tagName}${classAttribute}${styleAttribute}>${children}</${tagName}>`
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
  const container = document.createElement("div")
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
    '<svg aria-hidden="true" xmlns="http://www.w3.org/2000/svg" width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" class="artifact-link-icon"><path d="M16 20V4a2 2 0 0 0-2-2h-4a2 2 0 0 0-2 2v16"/><rect width="20" height="14" x="2" y="6" rx="2"/></svg>',
  memory:
    '<svg aria-hidden="true" xmlns="http://www.w3.org/2000/svg" width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" class="memory-link-icon"><path d="M10 13a5 5 0 0 0 7.54.54l3-3a5 5 0 0 0-7.07-7.07l-1.72 1.71"/><path d="M14 11a5 5 0 0 0-7.54-.54l-3 3a5 5 0 0 0 7.07 7.07l1.71-1.71"/></svg>',
  subject:
    '<svg aria-hidden="true" xmlns="http://www.w3.org/2000/svg" width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" class="subject-link-icon"><circle cx="12" cy="5" r="3"/><circle cx="19" cy="19" r="3"/><circle cx="5" cy="19" r="3"/><line x1="12" y1="8" x2="19" y2="16"/><line x1="12" y1="8" x2="5" y2="16"/></svg>',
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
  const accessibleText = escapeHtml(getAccessibleLinkText(text))
  const escapedTitle = title ? ` title="${escapeHtml(title)}"` : ""
  const escapedId = escapeHtml(id)
  const escapedAgent = agentId ? ` data-agentid="${escapeHtml(agentId)}"` : ""
  const className = `${kind}-link-button ditto-link-button`
  const dataAttribute =
    kind === "memory"
      ? `data-pairid="${escapedId}"`
      : kind === "subject"
        ? `data-subjectid="${escapedId}"`
        : `data-artifactid="${escapedId}"`
  const extras = extraAttributes ? ` ${extraAttributes}` : ""

  return `<button type="button" class="${className}" data-ditto-kind="${kind}" data-ditto-id="${escapedId}"${escapedAgent} ${dataAttribute}${escapedTitle}${extras} aria-label="${dittoLinkLabels[kind]}: ${accessibleText}">${dittoLinkIcons[kind]}${renderedText}</button>`
}

/** Convert persisted and legacy repository mentions into styled GitHub links. */
const repoMentionPattern = /(?:^|\s)@(?:repo:)?([\w.-]+\/[\w.-]+)/g
const ghIcon = `<svg class="context-mention-icon repo-mention-icon" aria-hidden="true" viewBox="0 0 16 16" fill="currentColor"><path d="M8 0C3.58 0 0 3.58 0 8c0 3.54 2.29 6.53 5.47 7.59.4.07.55-.17.55-.38 0-.19-.01-.82-.01-1.49-2.01.37-2.53-.49-2.69-.94-.09-.23-.48-.94-.82-1.13-.28-.15-.68-.52-.01-.53.63-.01 1.08.58 1.23.82.72 1.21 1.87.87 2.33.66.07-.52.28-.87.51-1.07-1.78-.2-3.64-.89-3.64-3.95 0-.87.31-1.59.82-2.15-.08-.2-.36-1.02.08-2.12 0 0 .67-.21 2.2.82.64-.18 1.32-.27 2-.27.68 0 1.36.09 2 .27 1.53-1.04 2.2-.82 2.2-.82.44 1.1.16 1.92.08 2.12.51.56.82 1.27.82 2.15 0 3.07-1.87 3.75-3.65 3.95.29.25.54.73.54 1.48 0 1.07-.01 1.93-.01 2.2 0 .21.15.46.55.38A8.013 8.013 0 0016 8c0-4.42-3.58-8-8-8z"/></svg>`
const decorateRepoMentions = (markdown: string) =>
  markdown.replace(repoMentionPattern, (match, repo: string) => {
    const prefix = match.startsWith("@") ? "" : match[0]
    return `${prefix}[${repo}](ditto-repo://${repo})`
  })

/** Render connected app and MCP mentions as non-link source badges. */
const integrationMentionPattern = /(?:^|\s)@(app|mcp):([\w.-]+)/g
const decorateIntegrationMentions = (markdown: string) =>
  markdown.replace(
    integrationMentionPattern,
    (match, kind: "app" | "mcp", slug: string) => {
      const prefix = match.startsWith("@") ? "" : match[0]
      return `${prefix}[${slug}](ditto-integration://${kind}/${slug})`
    }
  )

const appLabels: Record<string, string> = {
  composio: "Composio",
  discord: "Discord",
  gmail: "Gmail",
  github: "GitHub",
  googlecalendar: "Google Calendar",
  "google-calendar": "Google Calendar",
  googledocs: "Google Docs",
  "google-docs": "Google Docs",
  googledrive: "Google Drive",
  "google-drive": "Google Drive",
  googlesheets: "Google Sheets",
  "google-sheets": "Google Sheets",
  "google-workspace": "Google Workspace",
  hubspot: "HubSpot",
  jira: "Jira",
  linkedin: "LinkedIn",
  notion: "Notion",
  outlook: "Outlook",
  perplexityai: "Perplexity AI",
  slack: "Slack",
  supabase: "Supabase",
  telegram: "Telegram",
  whatsapp: "WhatsApp",
}

const humanizeMentionSlug = (slug: string) =>
  slug
    .replace(/-[a-z0-9]{8}$/i, "")
    .split(/[._-]+/)
    .filter(Boolean)
    .map((part) => part[0]?.toUpperCase() + part.slice(1))
    .join(" ")

const appIconMarkup = (slug: string) => {
  const appIcons: Record<string, string> = {
    gmail: gmailIcon,
    googlecalendar: googleCalendarIcon,
    "google-calendar": googleCalendarIcon,
    googledocs: googleDocsIcon,
    "google-docs": googleDocsIcon,
    googledrive: googleDriveIcon,
    "google-drive": googleDriveIcon,
    googlesheets: googleSheetsIcon,
    "google-sheets": googleSheetsIcon,
    notion: notionIcon,
    perplexityai: perplexityIcon,
  }
  const icon = appIcons[slug]
  if (icon) {
    return `<span class="context-mention-icon app-mention-icon" aria-hidden="true">${icon}</span>`
  }
  if (slug === "github") return ghIcon

  return `<span class="context-mention-icon app-mention-icon" aria-hidden="true"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M4 4h6v6H4zM14 4h6v6h-6zM4 14h6v6H4zM14 14h6v6h-6z"/></svg></span>`
}

const serverIcon = `<svg class="context-mention-icon" aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect width="20" height="8" x="2" y="2" rx="2" ry="2"/><rect width="20" height="8" x="2" y="14" rx="2" ry="2"/><line x1="6" x2="6.01" y1="6" y2="6"/><line x1="6" x2="6.01" y1="18" y2="18"/></svg>`

// Configure marked with custom renderer using marked.use() (v5+ API)
marked.use({
  gfm: true,
  breaks: true,
  renderer: {
    code({ text, lang }: { text: string; lang?: string }) {
      const language = normalizeCodeLanguage(lang)
      const languageClass = language || "text"
      const languageLabel = language
        ? `<div class="code-block-header"><span class="code-language-label">${escapeHtml(language)}</span></div>`
        : ""
      const escapedCode = escapeHtml(text)

      return `<div class="code-block-wrapper"${language ? ` data-code-language="${escapeHtml(language)}"` : ""}>
        ${languageLabel}
        <div class="copy-button-container">
          <button class="copy-button" data-code="${escapedCode.replace(/"/g, "&quot;")}" title="Copy code" aria-label="Copy code to clipboard">
            <svg aria-hidden="true" xmlns="http://www.w3.org/2000/svg" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect width="14" height="14" x="8" y="8" rx="2" ry="2"/><path d="M4 16c-1.1 0-2-.9-2-2V4c0-1.1.9-2 2-2h10c1.1 0 2 .9 2 2"/></svg>
          </button>
        </div>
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
      const quoteText = extractQuotePlainText(body)
      const escapedQuote = escapeHtml(quoteText).replace(/"/g, "&quot;")
      return `<div class="blockquote-wrapper">
        <button class="quote-copy-button" data-code="${escapedQuote}" title="Copy quote" aria-label="Copy quote to clipboard">
          <svg aria-hidden="true" xmlns="http://www.w3.org/2000/svg" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect width="14" height="14" x="8" y="8" rx="2" ry="2"/><path d="M4 16c-1.1 0-2-.9-2-2V4c0-1.1.9-2 2-2h10c1.1 0 2 .9 2 2"/></svg>
        </button>
        <blockquote>${body}</blockquote>
      </div>`
    },
    codespan({ text }: { text: string }) {
      const escapedCode = escapeHtml(text)
      return `<span class="inline-code-container"><code>${escapedCode}</code><button class="inline-copy-button" data-code="${escapedCode.replace(/"/g, "&quot;")}" title="Copy code" aria-label="Copy code to clipboard"><svg aria-hidden="true" xmlns="http://www.w3.org/2000/svg" width="10" height="10" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect width="14" height="14" x="8" y="8" rx="2" ry="2"/><path d="M4 16c-1.1 0-2-.9-2-2V4c0-1.1.9-2 2-2h10c1.1 0 2 .9 2 2"/></svg></button></span>`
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
      const repoMention = href.match(/^ditto-repo:\/\/([\w.-]+)\/([\w.-]+)$/)
      if (repoMention) {
        const repo = `${repoMention[1]}/${repoMention[2]}`
        const escapedRepo = escapeHtml(repo)
        return `<a href="https://github.com/${escapedRepo}" target="_blank" rel="noopener noreferrer" class="context-mention repo-mention" title="GitHub repository: ${escapedRepo}" aria-label="GitHub repository: ${escapedRepo}">${ghIcon}${escapedRepo}</a>`
      }
      const integrationMention = href.match(
        /^ditto-integration:\/\/(app|mcp)\/([\w.-]{1,80})$/
      )
      if (integrationMention) {
        const kind = integrationMention[1] as "app" | "mcp"
        const rawSlug = integrationMention[2] ?? ""
        const label = kind === "app" ? "App" : "MCP server"
        const displayName = escapeHtml(
          kind === "app"
            ? (appLabels[rawSlug] ?? humanizeMentionSlug(rawSlug))
            : humanizeMentionSlug(rawSlug)
        )
        const icon = kind === "app" ? appIconMarkup(rawSlug) : serverIcon
        return `<span class="context-mention integration-mention integration-mention-${kind}" title="${label}: ${displayName}" aria-label="${label}: ${displayName}">${icon}${displayName}</span>`
      }
      const dittoLink = parseDittoLink(href)
      if (dittoLink) {
        return renderDittoLinkButton({
          kind: dittoLink.kind,
          id: dittoLink.id,
          agentId: dittoLink.agentId,
          text,
          title,
        })
      }
      // Regular links - open in new tab
      const escapedHref = href ? escapeHtml(href) : ""
      const renderedText = renderLinkText(text)
      const escapedTitle = title ? ` title="${escapeHtml(title)}"` : ""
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
      const escapedHref = href ? escapeHtml(href) : ""
      const escapedAlt = text ? escapeHtml(text) : ""
      const escapedTitle = title ? ` title="${escapeHtml(title)}"` : ""
      return `<div class="image-container"><img src="${escapedHref}" alt="${escapedAlt}"${escapedTitle} class="markdown-image" loading="lazy" onload="this.classList.add('loaded')" /></div>`
    },
  },
})

interface MarkdownRendererProps {
  class?: string
  className?: string
  children?: string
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
  const MARKDOWN_THROTTLE_MS = 60
  const currentSource = () =>
    typeof props.children === "string" ? props.children : ""
  const [parseSource, setParseSource] = createSignal(currentSource())
  let lastParseAt = 0
  let trailingTimer: ReturnType<typeof setTimeout> | undefined
  createEffect(() => {
    const src = currentSource() // track props.children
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

  // Use createMemo for reactive markdown parsing
  const htmlContent = createMemo(() => {
    const source = parseSource()
    if (!source) return ""
    const preprocessed = decorateIntegrationMentions(
      decorateRepoMentions(
        sanitizeStyledHtmlInMarkdown(decodeEscapedSafeMarkdownHtml(source))
      )
    )
    const parsed = marked.parse(preprocessed) as string
    return repairStyledInlineSpansInParsedMarkdown(parsed)
  })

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

    if (button && button.dataset.code) {
      e.preventDefault()
      e.stopPropagation()

      // Decode the HTML entities back to original code
      const code = unescapeHtml(button.dataset.code)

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
        button.innerHTML = `<svg aria-hidden="true" xmlns="http://www.w3.org/2000/svg" width="${iconSize}" height="${iconSize}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><polyline points="20 6 9 17 4 12"/></svg>`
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
      <div
        class={`markdown-content ${cssClass()}`}
        innerHTML={htmlContent()}
        onClick={handleClick}
      />
    </Show>
  )
}

export default MarkdownRenderer
