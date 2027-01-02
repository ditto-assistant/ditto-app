import { Editor, Extension, Node as TiptapNode } from "@tiptap/core"
import {
  DOMSerializer,
  Fragment,
  type Mark,
  DOMParser as ProseMirrorDOMParser,
  type Node as ProseMirrorNode,
  type Schema,
  Slice,
} from "@tiptap/pm/model"
import { closeHistory, isHistoryTransaction } from "@tiptap/pm/history"
import {
  EditorState,
  Plugin,
  PluginKey,
  Selection,
  TextSelection,
} from "@tiptap/pm/state"
import { Decoration, DecorationSet } from "@tiptap/pm/view"
import { DocumentPagination } from "./documentEditorPagination"
import StarterKit from "@tiptap/starter-kit"
import { TextStyleKit } from "@tiptap/extension-text-style"
import TextAlign from "@tiptap/extension-text-align"
import { TableKit } from "@tiptap/extension-table"
import { OrderedList, TaskItem, TaskList } from "@tiptap/extension-list"
import { Lexer, lexer, marked, type Token, type Tokens } from "marked"
import DOMPurify from "dompurify"
import { isSafeImageSrc, isSafeLinkHref } from "@/components/MarkdownRenderer"
import { parseDittoLink } from "@/lib/ditto-links"
import { isPlainValue, keepPlainStyles } from "@/lib/inertHtml"
import {
  externalImageLabel,
  extractExternalImageHost,
  isFirstPartyAutoLoadImageSrc,
} from "@/lib/trustedImageUrl"
import {
  type ArtifactImageURLLoader,
  type ArtifactImageURLResolver,
  editableElementToMarkdown,
  externalImageGateSelector,
  loadExternalEditorImage,
  markdownLineToEditableHtml,
  markdownToEditableHtml,
  safeStyledHtmlMultilineEnds,
} from "./MarkdownWysiwygEditor"
import {
  DocumentRoot,
  documentTokens,
  FrontMatter,
  frontMatterMarkdown,
  type FrontMatterToken,
} from "./documentFrontMatter"
import {
  imageMarker,
  inlineImageMarkdown,
  insertInlineImages,
  markInlineImages,
  replaceImageMarkers,
  usesImageMarkers,
} from "./documentInlineImages"
import {
  DocumentTableView,
  scrollTableColumnIntoView,
} from "./documentTableView"
import { needsRichFormatting } from "./markdownEditorFormatting"
import {
  type DocumentMarkdownSource,
  type ListMarkers,
  listMarkers,
  readDocumentMarkdownSource,
  writeDocumentMarkdown,
} from "./documentMarkdownSource"

export class DocumentEditorCompatibilityError extends Error {
  constructor(
    message = "This document contains formatting that requires the source editor."
  ) {
    super(message)
    this.name = "DocumentEditorCompatibilityError"
  }
}

export interface DocumentEditorOptions {
  element: HTMLElement
  markdown: string
  editable: boolean
  onUpdate: (markdown: string, editor: Editor) => void
  onSelectionUpdate: (editor: Editor) => void
  onSave: () => void | Promise<void>
  resolveArtifactImageURL?: ArtifactImageURLResolver
  loadArtifactImageURL?: ArtifactImageURLLoader
}

export interface DocumentEditorMatch {
  from: number
  to: number
}

const supportedLineHeight = /^(?:[12](?:\.\d+)?|3(?:\.0+)?)$/
const documentSearchKey = new PluginKey<DecorationSet>("documentSearch")

const DocumentSearch = Extension.create({
  name: "documentSearch",
  addProseMirrorPlugins() {
    return [
      new Plugin<DecorationSet>({
        key: documentSearchKey,
        state: {
          init: () => DecorationSet.empty,
          apply: (transaction, previous) => {
            const match: DocumentEditorMatch | null | undefined =
              transaction.getMeta(documentSearchKey)
            if (match === null) return DecorationSet.empty
            if (match)
              return DecorationSet.create(transaction.doc, [
                Decoration.inline(match.from, match.to, {
                  "data-search-match": "",
                  style: "background-color: #ffdf80; color: #202124;",
                }),
              ])
            if (transaction.selectionSet) return DecorationSet.empty
            return previous.map(transaction.mapping, transaction.doc)
          },
        },
        props: {
          decorations: (state) => documentSearchKey.getState(state),
        },
      }),
    ]
  },
})

/** Search decoration is view state, never document content or undo history. */
export function clearDocumentEditorSearch(editor: Editor): void {
  if (editor.isDestroyed) return
  editor.view.dispatch(
    editor.state.tr
      .setMeta(documentSearchKey, null)
      .setMeta("addToHistory", false)
  )
}

/** Keep room for the Find panel above the page while it is open, so that text
 * at the very top of a document can be scrolled out from under it. Opening,
 * resizing and closing the panel leave the text where it is on screen, unless
 * the panel would then cover the current match. */
export function reserveDocumentSearchSpace(
  panel: HTMLElement,
  editor: () => Editor | undefined
): () => void {
  const scrollOwner = panel
    .closest(".document-editor")
    ?.querySelector<HTMLElement>(".document-content-scroll")
  if (!scrollOwner) return () => {}
  let reserved = 0
  const reserve = (space: number) => {
    if (space === reserved) return
    const scrollTop = scrollOwner.scrollTop + space - reserved
    reserved = space
    if (space) scrollOwner.style.setProperty("--doc-search-space", `${space}px`)
    else scrollOwner.style.removeProperty("--doc-search-space")
    scrollOwner.scrollTop = Math.max(0, scrollTop)
  }
  const update = () => {
    const bottom = panel.getBoundingClientRect().bottom
    const top = scrollOwner.getBoundingClientRect().top
    reserve(Math.max(0, Math.ceil(bottom - top + 12)))
    const instance = editor()
    if (instance && !instance.isDestroyed)
      uncoverDocumentMatch(instance, bottom)
  }
  update()
  const observer =
    typeof ResizeObserver === "function"
      ? new ResizeObserver(update)
      : undefined
  observer?.observe(panel)
  return () => {
    observer?.disconnect()
    reserve(0)
  }
}

function uncoverDocumentMatch(editor: Editor, panelBottom: number): void {
  const match = documentSearchKey.getState(editor.state)?.find()[0]
  if (match && editor.view.coordsAtPos(match.from).top < panelBottom)
    scrollDocumentMatchIntoView(editor, match)
}

function scrollDocumentMatchIntoView(
  editor: Editor,
  match: DocumentEditorMatch
): void {
  const scrollOwner = editor.view.dom.closest<HTMLElement>(
    ".document-content-scroll"
  )
  if (!scrollOwner || !scrollOwner.clientHeight) return
  const bounds = scrollOwner.getBoundingClientRect()
  const coordinates = editor.view.coordsAtPos(match.from)
  scrollTableColumnIntoView(
    editor.view.domAtPos(match.from).node,
    coordinates.left,
    editor.view.coordsAtPos(match.to).right
  )
  const panel = scrollOwner
    .closest(".document-editor")
    ?.querySelector(".doc-search-panel")
  const overlayBottom = panel?.getBoundingClientRect().bottom ?? bounds.top
  const visibleTop = Math.min(
    Math.max(bounds.top, overlayBottom + 12),
    bounds.bottom - 48
  )
  const center = (visibleTop + bounds.bottom) / 2
  // Scroll this document only. ProseMirror's scrollIntoView does not scroll an
  // unfocused view, and focusing would dismiss the mobile search keyboard.
  scrollOwner.scrollTop = Math.max(
    0,
    scrollOwner.scrollTop + coordinates.top - center
  )
}

/** Insert a table and keep it in view. The pagination plugin may move the new
 * table to the next page one frame later, after the command's own scroll. */
export function insertDocumentEditorTable(editor: Editor): boolean {
  if (!editor.isEditable || editor.isDestroyed) return false
  const inserted = editor
    .chain()
    .focus(undefined, { scrollIntoView: false })
    .insertTable({ rows: 3, cols: 3, withHeaderRow: true })
    .run()
  // Pagination asked for its frame during the insert, so this one runs after it.
  if (inserted)
    editor.view.dom.ownerDocument.defaultView?.requestAnimationFrame(() =>
      scrollDocumentTableIntoView(editor)
    )
  return inserted
}

function scrollDocumentTableIntoView(editor: Editor): void {
  if (editor.isDestroyed) return
  const scrollOwner = editor.view.dom.closest<HTMLElement>(
    ".document-content-scroll"
  )
  const { node } = editor.view.domAtPos(editor.state.selection.head)
  const table = (node instanceof Element ? node : node.parentElement)?.closest(
    "table"
  )
  if (!scrollOwner?.clientHeight || !table) return
  const margin = 24
  const bounds = scrollOwner.getBoundingClientRect()
  const rect = table.getBoundingClientRect()
  const above = rect.top - margin - bounds.top
  const below = rect.bottom + margin - bounds.bottom
  // The first row holds the cursor, so its edge wins when the table is taller
  // than the view.
  if (above < 0 || below > 0)
    scrollOwner.scrollTop += below > 0 ? Math.min(below, above) : above
}

/** Literal, case-insensitive matches may span marks, but never block or atom boundaries. */
export function findDocumentEditorMatches(
  editor: Editor,
  query: string
): DocumentEditorMatch[] {
  if (!query || editor.isDestroyed) return []
  // Escape every regex operator. Unicode case folding keeps match offsets in
  // the original UTF-16 text, unlike lowercasing strings such as Turkish İ.
  const pattern = new RegExp(
    query.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"),
    "giu"
  )
  const matches: DocumentEditorMatch[] = []
  editor.state.doc.descendants((block, position) => {
    if (!block.isTextblock) return true
    let text = ""
    let start = position + 1
    const flush = () => {
      pattern.lastIndex = 0
      for (const match of text.matchAll(pattern)) {
        const from = start + match.index
        matches.push({ from, to: from + match[0].length })
      }
      text = ""
    }
    block.forEach((node, offset) => {
      if (!node.isText) {
        flush()
        return
      }
      if (!text) start = position + 1 + offset
      text += node.text
    })
    flush()
    return false
  })
  return matches
}

/** Select the next/previous match, wrapping without taking focus from the find field. */
export function selectDocumentEditorMatch(
  editor: Editor,
  query: string,
  direction: 1 | -1 = 1
): number {
  const matches = findDocumentEditorMatches(editor, query)
  if (!matches.length) {
    clearDocumentEditorSearch(editor)
    return -1
  }
  const { from, to } = editor.state.selection
  const selected = matches.findIndex(
    (match) => match.from === from && match.to === to
  )
  const candidate =
    selected >= 0
      ? (selected + direction + matches.length) % matches.length
      : direction === 1
        ? matches.findIndex((match) => match.from >= from)
        : matches.findLastIndex((match) => match.to <= from)
  const index =
    candidate >= 0 ? candidate : direction === 1 ? 0 : matches.length - 1
  const match = matches[index]!
  editor.view.dispatch(
    editor.state.tr
      .setSelection(
        TextSelection.create(editor.state.doc, match.from, match.to)
      )
      .setMeta("addToHistory", false)
      .setMeta(documentSearchKey, match)
  )
  scrollDocumentMatchIntoView(editor, match)
  return index
}

function replaceMatches(
  editor: Editor,
  matches: DocumentEditorMatch[],
  replacement: string
): number {
  if (!editor.isEditable || editor.isDestroyed || !matches.length) return 0
  const transaction = closeHistory(editor.state.tr)
  let replaced = 0
  for (const { from, to } of matches.toReversed()) {
    if (editor.state.doc.textBetween(from, to) === replacement) continue
    // Replacement text inherits the first matched character's formatting;
    // marks and structure outside the replaced range are left untouched.
    const marks = editor.state.doc.nodeAt(from)?.marks ?? []
    const text = replacement.replace(/\r\n?/g, "\n")
    const content: ProseMirrorNode[] = []
    if (editor.state.doc.resolve(from).parent.type.spec.code) {
      if (text) content.push(editor.schema.text(text, marks))
    } else {
      text.split("\n").forEach((line, index) => {
        if (index)
          content.push(editor.schema.nodes.hardBreak!.create(null, null, marks))
        if (line) content.push(editor.schema.text(line, marks))
      })
    }
    transaction.replaceWith(from, to, Fragment.fromArray(content))
    replaced += 1
  }
  if (!replaced) return 0
  editor.view.dispatch(transaction.scrollIntoView())
  // Neither prior typing nor the user's next edit should join this command.
  editor.view.dispatch(closeHistory(editor.state.tr))
  return replaced
}

/** Replace the selected match, or the next match at/after the selection, with wraparound. */
export function replaceDocumentEditorMatch(
  editor: Editor,
  query: string,
  replacement: string
): boolean {
  const matches = findDocumentEditorMatches(editor, query)
  const { from, to } = editor.state.selection
  const match =
    matches.find(
      (candidate) => candidate.from === from && candidate.to === to
    ) ??
    matches.find((candidate) => candidate.from >= from) ??
    matches[0]
  return !!match && replaceMatches(editor, [match], replacement) > 0
}

/** Replace all non-overlapping matches in one undoable transaction. */
export function replaceAllDocumentEditorMatches(
  editor: Editor,
  query: string,
  replacement: string
): number {
  return replaceMatches(
    editor,
    findDocumentEditorMatches(editor, query),
    replacement
  )
}

/** Apply paragraph spacing without turning it into an inline text mark. */
export function setDocumentEditorLineHeight(
  editor: Editor,
  lineHeight: string | null
): boolean {
  if (!editor.isEditable || editor.isDestroyed) return false
  if (lineHeight !== null && !supportedLineHeight.test(lineHeight)) return false
  const value = lineHeight === null ? null : String(Number(lineHeight))
  const transaction = closeHistory(editor.state.tr)
  const { from, to } = editor.state.selection
  editor.state.doc.nodesBetween(from, to, (node, position) => {
    if (!["paragraph", "heading"].includes(node.type.name)) return true
    if (node.attrs.lineHeight !== value)
      transaction.setNodeMarkup(position, undefined, {
        ...node.attrs,
        lineHeight: value,
      })
    return false
  })
  if (!transaction.docChanged) return false
  editor.view.dispatch(transaction)
  editor.view.dispatch(closeHistory(editor.state.tr))
  return true
}

const originalDocuments = new WeakMap<
  Editor,
  {
    doc: ProseMirrorNode
    markdown: string
    source?: DocumentMarkdownSource | null
  }
>()

// token.raw is unsanitized Markdown source, and the compatibility probes parse
// it before DOMPurify runs. Elements owned by this inert document never fetch
// images or run inline handlers; a detached div of the live document does.
const inertDocument = document.implementation.createHTMLDocument("")
const container = (html: string): HTMLDivElement => {
  const root = inertDocument.createElement("div")
  root.innerHTML = html
  return root
}
const canonicalDittoHref = (element: HTMLElement): string => {
  const kind = element.dataset.dittoKind ?? ""
  const id = element.dataset.dittoId ?? ""
  const owner = element.dataset.agentid
  return `ditto://${kind}/${kind === "artifact" && owner ? `${encodeURIComponent(owner)}/` : ""}${encodeURIComponent(id)}`
}

const documentBlockHTML = (markdown: string): string =>
  markdownToEditableHtml(markdown, undefined, undefined, "paragraph")

/** `render` with the pictures within the lines of `markdown` kept in place. */
const withInlineImages = (
  markdown: string,
  render: (markdown: string) => string
): string => {
  const { text, images } = markInlineImages(markdown)
  if (!images.length) return render(markdown)
  if (usesImageMarkers(markdown)) throw new DocumentEditorCompatibilityError()
  const root = container(render(text))
  insertInlineImages(root, images)
  return root.innerHTML
}

/** With `inline`, a picture on a line of its own is part of a text as well. */
const blockHTML = (markdown: string, inline = false): string =>
  !inline && markInlineImages(markdown).alone
    ? documentBlockHTML(markdown)
    : withInlineImages(markdown, documentBlockHTML)

/**
 * The lines of a paragraph, which the editor shows as one paragraph each.
 * Lines stay together when a hard break or formatting runs from one to the next.
 */
const paragraphRows = (text: string): string[] => {
  const lines = text.split("\n")
  if (lines.length === 1 || safeStyledHtmlMultilineEnds(lines).size)
    return [text]
  const rows = [""]
  // Chat turns every line ending into a break; here only a hard break is one.
  const options = { ...marked.defaults, breaks: false }
  for (const token of Lexer.lexInline(text, options)) {
    const [first, ...rest] =
      token.type === "text" ? token.raw.split("\n") : [token.raw]
    rows[rows.length - 1] += first
    rows.push(...rest)
  }
  return rows
}

const rowHTML = (row: string, index: number, inline = false): string => {
  const indent = index ? /^[ \t]+/.exec(row)?.[0] : undefined
  if (!indent) return blockHTML(row, inline)
  // An indented line of a paragraph is text, even if it looks like a list.
  const root = container(blockHTML(row.slice(indent.length), inline))
  const paragraph = root.firstElementChild
  if (root.querySelector("figure")) return root.innerHTML
  if (!paragraph?.matches("p"))
    return withInlineImages(row, markdownLineToEditableHtml)
  paragraph.prepend(indent)
  return root.innerHTML
}

// The existing codec owns Ditto links, fenced code and safe styled HTML.
// Marked only supplies recursive list boundaries missing from that codec.
const tokenHTML = (
  token: Token | FrontMatterToken,
  recoverClipboard = false,
  insideMarkdownList = false
): string => {
  if (token.type === "frontMatter") {
    const block = inertDocument.createElement("pre")
    block.dataset.frontMatter = ""
    block.textContent = token.text
    return block.outerHTML
  }
  if (token.type === "space") return ""
  if (
    token.type === "html" &&
    container(token.raw).querySelector(
      '[colspan]:not([colspan="1"]),[rowspan]:not([rowspan="1"])'
    )
  )
    throw new DocumentEditorCompatibilityError(
      "Merged table cells require the source editor."
    )
  if (token.type === "html") {
    // Repair malformed legacy list wrappers after Markdown identifies HTML.
    // Reinterpret supported heading/paragraph content only for actual clipboard input.
    const recovered = recoverRichClipboardMarkdown(
      token.raw,
      recoverClipboard,
      insideMarkdownList
    )
    if (recovered !== token.raw)
      return lexer(recovered)
        .map((nested) =>
          tokenHTML(nested, recoverClipboard, insideMarkdownList)
        )
        .join("")
    for (const element of container(token.raw).querySelectorAll("*")) {
      if (
        !documentHtmlInputTags.has(element.tagName.toLowerCase()) &&
        !isSavedInlineImage(element)
      )
        throw new DocumentEditorCompatibilityError()
    }
    return sanitizeDocumentHtml(token.raw)
  }
  if (token.type !== "list") {
    // The legacy Markdown renderer drops inline line height, so reject it
    // before the unsupported formatting can disappear from a draft.
    for (const element of container(token.raw).querySelectorAll<HTMLElement>(
      "[style]"
    )) {
      if (element.style.lineHeight && !/^(P|H[1-6])$/.test(element.tagName))
        throw new DocumentEditorCompatibilityError()
    }
    const raw = token.raw.replace(/\n+$/, "")
    if (token.type === "code") return documentBlockHTML(raw)
    return token.type === "paragraph" || token.type === "text"
      ? paragraphRows(raw)
          // A list item starts with text, so a picture is always part of one.
          .map((row, index) => rowHTML(row, index, insideMarkdownList))
          .join("")
      : blockHTML(raw)
  }
  const list = token as Tokens.List
  const groups: string[] = []
  let current: string[] = []
  let task = !!list.items[0]?.task
  let start = typeof list.start === "number" ? list.start : 1
  const flush = () => {
    if (!current.length) return
    const tag = list.ordered ? "ol" : "ul"
    const attrs = task
      ? ' data-type="taskList"'
      : list.ordered
        ? ` start="${start}"`
        : ""
    groups.push(`<${tag}${attrs}>${current.join("")}</${tag}>`)
    start += current.length
    current = []
  }
  for (const item of list.items) {
    if (!!item.task !== task) {
      flush()
      task = !!item.task
    }
    const content =
      lexer(item.text)
        .map((nested) => tokenHTML(nested, recoverClipboard, true))
        .join("") || "<p></p>"
    current.push(
      `<li${task ? ` data-type="taskItem" data-checked="${!!item.checked}"` : ""}>${content}</li>`
    )
  }
  flush()
  return groups.join("")
}

const supportedStyles = new Set([
  "font-family",
  "font-size",
  "font-weight",
  "font-style",
  "text-decoration",
  "text-align",
  "line-height",
  "color",
  "background-color",
])

const documentHtmlTags = [
  "a",
  "b",
  "blockquote",
  "br",
  "code",
  "del",
  "div",
  "em",
  "h1",
  "h2",
  "h3",
  "h4",
  "h5",
  "h6",
  "hr",
  "i",
  "li",
  "ol",
  "p",
  "pre",
  "s",
  "span",
  "strong",
  "table",
  "tbody",
  "td",
  "th",
  "thead",
  "tr",
  "u",
  "ul",
]
const documentHtmlInputTags = new Set([...documentHtmlTags, "col", "colgroup"])

/**
 * A picture as the editor writes it into text that needs HTML. One with a size
 * or anything else the editor would lose is for the source editor.
 */
const isSavedInlineImage = (element: Element): boolean =>
  element.matches("img[src]") &&
  safeImage(element.getAttribute("src")!) &&
  Array.from(element.attributes).every(({ name }) =>
    ["src", "alt", "title"].includes(name)
  )

/** Preserve editor structure while admitting only model-supported HTML. */
const sanitizeDocumentHtml = (html: string): string => {
  const root = document.createElement("template")
  root.innerHTML = DOMPurify.sanitize(html, {
    ALLOWED_TAGS: [...documentHtmlTags, "img"],
    ALLOWED_ATTR: [
      "src",
      "alt",
      "href",
      "title",
      "style",
      "start",
      "colspan",
      "rowspan",
      "data-type",
      "data-checked",
    ],
    // Ditto references have their own scheme. All resulting links are checked below.
    ALLOWED_URI_REGEXP: /./,
  })
  for (const element of root.content.querySelectorAll<HTMLElement>("*")) {
    delete element.dataset.frontMatter
    if (element.matches("img")) {
      for (const { name, value } of Array.from(element.attributes))
        if (!["src", "alt", "title"].includes(name) || !value)
          element.removeAttribute(name)
      if (!safeImage(element.getAttribute("src") ?? "")) element.remove()
      continue
    }
    if (element.hasAttribute("style")) {
      for (const property of Array.from(element.style)) {
        const value = element.style.getPropertyValue(property).trim()
        if (
          property === "min-width" &&
          /^(TD|TH|TABLE)$/.test(element.tagName)
        ) {
          element.style.removeProperty(property)
          continue
        }
        if (
          !supportedStyles.has(property) ||
          /url\s*\(|expression\s*\(|[{}]/i.test(value)
        )
          throw new DocumentEditorCompatibilityError()
      }
      const family = element.style.fontFamily
        .replace(/["']/g, "")
        .split(",")[0]
        ?.trim()
        .toLowerCase()
      if (family === "ditto brand local")
        element.style.fontFamily = '"Ditto Brand Local", Arial, sans-serif'
    }
    if (element instanceof HTMLAnchorElement) {
      const href = element.getAttribute("href") ?? ""
      if (!parseDittoLink(href) && !isSafeLinkHref(href))
        element.removeAttribute("href")
    }
  }
  return root.innerHTML
}

/** Front matter only fits at the top of a file; pasted elsewhere it is code. */
const frontMatterAsCode = (root: HTMLElement): HTMLElement => {
  for (const block of root.querySelectorAll("[data-front-matter]"))
    block.removeAttribute("data-front-matter")
  return root
}

/** Convert persisted Markdown to the engine schema without touching stored data. */
export function documentEditorHTML(markdown: string): string {
  return documentEditorHTMLFromInput(markdown, false)
}

function documentEditorHTMLFromInput(
  markdown: string,
  recoverClipboard: boolean
): string {
  return editorHTML(
    documentTokens(markdown)
      .map((token) => tokenHTML(token, recoverClipboard))
      .join("")
  )
}

/** Turn the HTML of parsed blocks into what the editor schema reads. */
const editorHTML = (html: string): string => {
  const root = container(html || "<p></p>")
  for (const header of root.querySelectorAll(".code-block-header"))
    header.remove()
  for (const caption of root.querySelectorAll(
    `[data-artifact-image-fallback],${externalImageGateSelector}`
  ))
    caption.remove()
  for (const image of root.querySelectorAll<HTMLImageElement>("img")) {
    if (image.closest("figure")) continue
    image.dataset.documentInlineImage = ""
    image.dataset.markdownSrc ??= image.getAttribute("src") ?? ""
  }
  for (const anchor of root.querySelectorAll("a")) {
    anchor.removeAttribute("contenteditable")
    anchor.removeAttribute("data-markdown-link")
    const href = anchor.getAttribute("href") ?? ""
    if (parseDittoLink(href)) {
      anchor.setAttribute("data-document-ditto", href)
      anchor.setAttribute("data-document-label", anchor.textContent ?? "")
    }
  }
  for (const link of root.querySelectorAll<HTMLElement>(
    "[data-ditto-kind][data-ditto-id]"
  )) {
    const label =
      link.querySelector(".ditto-link-label")?.textContent ??
      link.textContent ??
      ""
    link.setAttribute("data-document-ditto", canonicalDittoHref(link))
    link.setAttribute("data-document-label", label)
  }
  for (const task of root.querySelectorAll<HTMLInputElement>(
    "input[data-markdown-task]"
  )) {
    const item = task.closest("li")
    if (!item) throw new DocumentEditorCompatibilityError()
    item.dataset.type = "taskItem"
    item.dataset.checked = String(task.checked)
    if (item.parentElement) item.parentElement.dataset.type = "taskList"
    task.remove()
  }
  // Block-level text styles become marks; paragraph layout remains block attributes.
  for (const element of root.querySelectorAll<HTMLElement>("[style]")) {
    for (const property of Array.from(element.style)) {
      if (!supportedStyles.has(property))
        throw new DocumentEditorCompatibilityError()
    }
    if (
      element.style.fontWeight &&
      !["normal", "bold", "400", "700"].includes(element.style.fontWeight)
    )
      throw new DocumentEditorCompatibilityError()
    if (element.style.lineHeight && !/^(P|H[1-6])$/.test(element.tagName))
      throw new DocumentEditorCompatibilityError()
    if (/^(P|H[1-6]|LI|TD|TH|BLOCKQUOTE|DIV)$/.test(element.tagName)) {
      const style = element.style.cssText
      const span = document.createElement("span")
      span.style.cssText = style
      span.style.removeProperty("text-align")
      span.style.removeProperty("line-height")
      if (span.style.length) {
        span.append(...Array.from(element.childNodes))
        element.append(span)
      }
      const alignment = element.style.textAlign
      const lineHeight = element.style.lineHeight
      element.removeAttribute("style")
      if (alignment) element.style.textAlign = alignment
      if (lineHeight) element.style.lineHeight = lineHeight
    }
  }
  if (root.querySelector("mark")) throw new DocumentEditorCompatibilityError()
  // The editor reads style attributes as text: only plain ones may reach it.
  if (!keepPlainStyles(root)) throw new DocumentEditorCompatibilityError()
  return root.innerHTML
}

const markdownClipboardSyntax =
  /(?:^|\n)\s{0,3}(?:#{1,6}[ \t]*\S|>\s?|(?:[-+*]|\d+[.)])\s+|(?:```|~~~)|(?:---|\*\*\*|___)\s*$)|!\[[^\]]*\]\([^\n)]+\)|\[[^\]]+\]\([^\n)]+\)|\*\*[^*\n]+\*\*|__[^_\n]+__|~~[^~\n]+~~|`[^`\n]+`/m

function hasMarkdownClipboardSyntax(text: string): boolean {
  return markdownClipboardSyntax.test(text)
}

/** Recover Markdown that older rich clipboard handling wrapped in HTML blocks. */
function recoverRichClipboardMarkdown(
  markdown: string,
  recoverClipboard: boolean,
  insideMarkdownList: boolean
): string {
  // Persisted HTML remains literal, while already-tokenized Markdown lists
  // retain recovery of legacy paragraph-wrapped nested list items.
  if (!recoverClipboard && !insideMarkdownList) return markdown
  const recovered = markdown.replace(
    /\n([ \t]*)([-+*]|\d+[.)])\s+<p>([\s\S]*?)<\/p>/g,
    (_match, indent: string, marker: string, body: string) =>
      `\n\n${indent}${marker} ${body.replace(/<br\s*\/?>/gi, "\n")}`
  )
  if (!recoverClipboard) return recovered
  return recovered
    .replace(
      /<h1>(#{2,6})[ \t]+([^<]+)<\/h1>/gi,
      (match, hashes: string, text: string) =>
        /[`*_~]|&(?:lt|gt);/i.test(text) ? match : `${hashes} ${text}`
    )
    .replace(
      /<p>(#{1,6})[ \t]+([^<]+)<\/p>/gi,
      (match, hashes: string, text: string) =>
        /[`*_~]|&(?:lt|gt);/i.test(text) ? match : `${hashes} ${text}`
    )
    .replace(
      /<p>([-+*])\s+\[([^\]]+)\]\(<a\s+href="([^"]+)"[^>]*>[^<]*<\/a>\)([^<]*)<\/p>/gi,
      (_match, marker: string, label: string, href: string, suffix: string) =>
        `${marker} [${label}](${href})${suffix}`
    )
}

// The attributes that hold text or addresses. They are never part of a style.
const textAttributes: Record<string, string[]> = {
  codeBlock: ["language", "sourceInfo", "sourceFence"],
  dittoReference: ["href", "label", "title"],
  documentImage: ["src", "alt", "title"],
  documentInlineImage: ["src", "alt", "title"],
  link: ["href", "title", "target", "rel", "class"],
}

/**
 * Whether no attribute could add to the style it is written into. HTML from the
 * clipboard can set the attributes of a node directly, past every parser.
 */
const hasPlainAttributes = ({ type, attrs }: ProseMirrorNode | Mark) =>
  Object.entries(attrs).every(
    ([name, value]) =>
      value === null ||
      value === undefined ||
      value === "" ||
      typeof value === "boolean" ||
      Number.isFinite(value) ||
      !!textAttributes[type.name]?.includes(name) ||
      (typeof value === "string" && isPlainValue(value)) ||
      (Array.isArray(value) && value.every(Number.isFinite))
  )

/**
 * The number a list counts from. One that Markdown can't write for every item,
 * as in <ol start="abc"> or with ten digits, becomes 1 like in a browser.
 */
const listStart = (start: unknown, items: number) =>
  typeof start === "number" &&
  Number.isInteger(start) &&
  start >= 0 &&
  start + items <= 1e9
    ? start
    : 1

const NumberedList = OrderedList.extend({
  addAttributes() {
    return {
      ...this.parent?.(),
      start: {
        default: 1,
        parseHTML: (element) =>
          listStart(
            parseInt(element.getAttribute("start") ?? "1", 10),
            element.children.length
          ),
      },
    }
  },
})

const DocumentMetadata = Extension.create({
  name: "documentMetadata",
  addGlobalAttributes() {
    return [
      {
        types: ["paragraph", "heading"],
        attributes: {
          lineHeight: {
            default: null,
            parseHTML: (element) => element.style.lineHeight || null,
            renderHTML: (attrs) =>
              attrs.lineHeight
                ? { style: `line-height: ${attrs.lineHeight}` }
                : {},
          },
        },
      },
      {
        types: ["codeBlock"],
        attributes: {
          sourceInfo: {
            default: null,
            parseHTML: (element) =>
              element.getAttribute("data-markdown-code-language"),
            renderHTML: (attrs) =>
              attrs.sourceInfo
                ? { "data-markdown-code-language": attrs.sourceInfo }
                : {},
          },
          sourceFence: {
            default: null,
            parseHTML: (element) =>
              element.getAttribute("data-markdown-code-fence"),
            renderHTML: (attrs) =>
              attrs.sourceFence
                ? { "data-markdown-code-fence": attrs.sourceFence }
                : {},
          },
        },
      },
    ]
  },
  addProseMirrorPlugins() {
    return [
      new Plugin({
        filterTransaction: (transaction) => {
          if (!transaction.docChanged) return true
          let supported = true
          transaction.doc.descendants((node) => {
            if (![node, ...node.marks].every(hasPlainAttributes))
              supported = false
            if (
              ["paragraph", "heading"].includes(node.type.name) &&
              node.attrs.lineHeight !== null &&
              !supportedLineHeight.test(String(node.attrs.lineHeight))
            )
              supported = false
            if (
              ["tableCell", "tableHeader"].includes(node.type.name) &&
              (node.attrs.colspan !== 1 || node.attrs.rowspan !== 1)
            )
              supported = false
          })
          return supported
        },
        // Typing "99999999999. " or pasting can set any start.
        appendTransaction: (transactions, _before, { doc, tr }) => {
          if (!transactions.some(({ docChanged }) => docChanged)) return null
          doc.descendants((node, position) => {
            if (node.type.name !== "orderedList") return
            const start = listStart(node.attrs.start, node.childCount)
            if (start !== node.attrs.start)
              tr.setNodeAttribute(position, "start", start)
          })
          return tr.docChanged ? tr : null
        },
      }),
    ]
  },
})

const DittoReference = TiptapNode.create({
  name: "dittoReference",
  inline: true,
  group: "inline",
  atom: true,
  addAttributes() {
    return {
      href: {
        default: "",
        parseHTML: (el) => el.getAttribute("data-document-ditto"),
      },
      label: {
        default: "",
        parseHTML: (el) =>
          el.getAttribute("data-document-label") ?? el.textContent,
      },
      title: { default: null },
    }
  },
  parseHTML() {
    return [{ tag: "[data-document-ditto]" }]
  },
  renderHTML({ node }) {
    const parsed = parseDittoLink(node.attrs.href)
    return [
      "button",
      {
        type: "button",
        contenteditable: "false",
        "data-document-ditto": node.attrs.href,
        "data-document-label": node.attrs.label,
        "data-ditto-kind": parsed?.kind,
        "data-ditto-id": parsed?.id,
        "data-agentid": parsed?.agentId,
        class: "document-ditto-reference",
        title: node.attrs.title,
      },
      node.attrs.label,
    ]
  },
})

const imageRequests = new WeakMap<HTMLImageElement, symbol>()
const safeImage = (href: string) =>
  !!parseDittoLink(href) || isSafeImageSrc(href)

function hydrateImage(
  image: HTMLImageElement,
  resolver?: ArtifactImageURLResolver,
  loader?: ArtifactImageURLLoader
) {
  const href = image.dataset.markdownSrc ?? ""
  if (!parseDittoLink(href)) return
  const resolved = resolver?.(href)
  const generation = Symbol()
  imageRequests.set(image, generation)
  const caption = image.parentElement?.querySelector<HTMLElement>(
    "[data-artifact-image-fallback]"
  )
  const show = (url: string) => {
    image.src = url
    image.hidden = false
    if (caption) caption.hidden = true
  }
  const unavailable = () => {
    if (imageRequests.get(image) !== generation) return
    image.hidden = true
    if (caption) {
      caption.textContent = "Image artifact preview is unavailable"
      caption.hidden = false
    }
  }
  image.onerror = unavailable
  if (resolved) {
    show(resolved)
    return
  }
  if (!loader) {
    unavailable()
    return
  }
  void loader(href)
    .then((url) => {
      if (
        !image.isConnected ||
        imageRequests.get(image) !== generation ||
        image.dataset.markdownSrc !== href
      )
        return
      if (url) show(url)
      else unavailable()
    })
    .catch(unavailable)
}

export function hydrateDocumentEditorImages(
  editor: Editor,
  resolver?: ArtifactImageURLResolver,
  loader?: ArtifactImageURLLoader
): void {
  hydrateDocumentEditorPreviewImages(editor.view.dom, resolver, loader)
}

/** Read-only assistant previews hydrate images without changing canonical sources. */
export function hydrateDocumentEditorPreviewImages(
  root: HTMLElement,
  resolver?: ArtifactImageURLResolver,
  loader?: ArtifactImageURLLoader
): void {
  for (const image of root.querySelectorAll<HTMLImageElement>(
    "img[data-markdown-src]"
  ))
    hydrateImage(image, resolver, loader)
}

/** The icon on the button of an outside picture within a line of text. */
const pictureIcon = (): SVGElement => {
  const namespace = "http://www.w3.org/2000/svg"
  const icon = document.createElementNS(namespace, "svg")
  icon.setAttribute("viewBox", "0 0 24 24")
  icon.setAttribute("aria-hidden", "true")
  const path = document.createElementNS(namespace, "path")
  path.setAttribute(
    "d",
    "M5 3h14a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2zM7 9a2 2 0 1 0 4 0 2 2 0 1 0-4 0M21 15l-3.1-3.1a2 2 0 0 0-2.8 0L6 21"
  )
  icon.append(path)
  return icon
}

/** A picture on a line of its own or, with `inline`, one within a text. */
const documentImage = (options: DocumentEditorOptions, inline = false) =>
  TiptapNode.create({
    name: inline ? "documentInlineImage" : "documentImage",
    group: inline ? "inline" : "block",
    inline,
    atom: true,
    draggable: true,
    addAttributes() {
      const imageIn = (el: HTMLElement) =>
        el.matches("img") ? el : el.querySelector("img")
      return {
        src: {
          default: "",
          parseHTML: (el) =>
            imageIn(el)?.getAttribute("data-markdown-src") ??
            imageIn(el)?.getAttribute("src"),
        },
        alt: {
          default: "",
          parseHTML: (el) => imageIn(el)?.getAttribute("alt") ?? "",
        },
        title: {
          default: null,
          parseHTML: (el) =>
            imageIn(el)?.getAttribute("data-markdown-title") ??
            imageIn(el)?.getAttribute("title"),
        },
      }
    },
    parseHTML() {
      if (inline)
        return [
          {
            tag: "img[data-document-inline-image]",
            priority: 60,
            getAttrs: (el) =>
              safeImage(el.getAttribute("data-markdown-src") ?? "")
                ? null
                : false,
          },
        ]
      return [
        {
          tag: "figure[data-markdown-image]",
          getAttrs: (el) =>
            safeImage(
              el.querySelector("img")?.getAttribute("data-markdown-src") ?? ""
            )
              ? null
              : false,
        },
        {
          tag: "img[src]",
          getAttrs: (el) =>
            safeImage(
              el.getAttribute("data-markdown-src") ??
                el.getAttribute("src") ??
                ""
            )
              ? null
              : false,
        },
      ]
    },
    renderHTML({ node }) {
      if (inline)
        return [
          "img",
          {
            "data-document-inline-image": "",
            src: node.attrs.src,
            "data-markdown-src": node.attrs.src,
            alt: node.attrs.alt,
            title: node.attrs.title,
          },
        ]
      return [
        "figure",
        { "data-markdown-image": "true" },
        [
          "img",
          {
            src: node.attrs.src,
            "data-markdown-src": node.attrs.src,
            alt: node.attrs.alt,
            title: node.attrs.title,
          },
        ],
      ]
    },
    addNodeView() {
      return ({ node }) => {
        const figure = document.createElement(inline ? "span" : "figure")
        if (inline) figure.className = "document-inline-image"
        figure.dataset.markdownImage = "true"
        const image = document.createElement("img")
        image.dataset.markdownSrc = node.attrs.src
        image.alt = node.attrs.alt ?? ""
        if (node.attrs.title) image.title = node.attrs.title
        let gate: HTMLElement | undefined
        const isArtifact = !!parseDittoLink(node.attrs.src)
        const isGated =
          !isArtifact && !isFirstPartyAutoLoadImageSrc(node.attrs.src)
        if (isArtifact || isGated) image.hidden = true
        else image.src = node.attrs.src
        figure.append(image)
        if (isGated) {
          // An outside image loads only when the person asks, as in chat.
          const holder = (gate = document.createElement(
            inline ? "span" : "div"
          ))
          holder.dataset.externalImageGate = "true"
          const button = document.createElement("button")
          button.type = "button"
          button.className = "document-external-image-button"
          const label = externalImageLabel(node.attrs.src, image.alt)
          if (inline) {
            // The whole label would push the sentence around it apart.
            button.append(
              pictureIcon(),
              image.alt || extractExternalImageHost(node.attrs.src)
            )
            button.setAttribute("aria-label", label)
            button.title = label
          } else button.textContent = label
          button.addEventListener("click", (event) => {
            event.preventDefault()
            event.stopPropagation()
            loadExternalEditorImage(holder)
          })
          holder.append(button)
          figure.append(holder)
        }
        if (isArtifact) {
          const caption = document.createElement(inline ? "span" : "figcaption")
          caption.dataset.artifactImageFallback = "true"
          caption.textContent = "Loading image artifact"
          figure.append(caption)
        }
        // Node views mount after construction; allow asynchronous hydration to see them.
        queueMicrotask(() => {
          if (!imageRequests.has(image))
            hydrateImage(
              image,
              options.resolveArtifactImageURL,
              options.loadArtifactImageURL
            )
        })
        return {
          dom: figure,
          // The button's keys and clicks are not edits: Enter would split a
          // paragraph instead of pressing it.
          stopEvent: (event) =>
            event.target instanceof Node && !!gate?.contains(event.target),
          ignoreMutation: (mutation) => mutation.type !== "selection",
        }
      }
    },
  })

// Underscores inside a word (API_KEY) are plain text in Markdown.
const underscoresInWords = /([\p{L}\p{N}])_+(?=[\p{L}\p{N}])/gu

const serializeOne = (element: Element): string => {
  const root = inertDocument.createElement("div")
  root.append(element.cloneNode(true))
  const copy = root.firstElementChild as HTMLElement
  if (
    copy.querySelector("br") ||
    [copy, ...Array.from(copy.querySelectorAll<HTMLElement>("[style]"))].some(
      (node) => !!node.style.lineHeight
    )
  )
    copy.classList.add("markdown-html-block")
  // Leading whitespace in a paragraph is literal, including Markdown code indentation.
  if (copy.matches("p") && /^[ \t]/.test(copy.textContent ?? ""))
    copy.classList.add("markdown-html-block")
  // The code below knows no pictures within a text and would leave them out.
  if (copy.querySelector("img[data-document-inline-image]"))
    copy.classList.add("markdown-html-block")
  // Entity-like literal text must remain text, including inside link labels.
  if (
    !copy.matches("pre") &&
    /&(?:#(?:\d+|x[0-9a-f]+)|[a-z][a-z0-9]+);/i.test(copy.textContent ?? "")
  )
    copy.classList.add("markdown-html-block")
  // Markers with spaces on both sides (* x *) are not formatting in Markdown.
  if (
    Array.from(copy.querySelectorAll("em,i,strong,b")).some((mark) =>
      /^\s(?:.*\s)?$/s.test(mark.textContent ?? "")
    )
  )
    copy.classList.add("markdown-html-block")
  // Literal punctuation must not become Markdown on reopening. Safe HTML is
  // already part of the persisted format and avoids ambiguous escaping rules.
  if (!copy.matches("pre") && !needsRichFormatting(copy)) {
    const walker = document.createTreeWalker(copy, NodeFilter.SHOW_TEXT)
    while (walker.nextNode()) {
      const text = walker.currentNode as Text
      if (text.parentElement?.closest("pre,code,a,[data-markdown-link]"))
        continue
      if (
        /[\\`*_[\]<>~]|^[ \t]{0,3}(?:#{1,6}|[-+>]|\d+[.)])\s|^(?:-{3,}|=+)[ \t]*$/.test(
          text.data.replace(underscoresInWords, "$1")
        )
      ) {
        copy.classList.add("markdown-html-block")
        break
      }
    }
  }
  if (
    copy.classList.contains("markdown-html-block") ||
    needsRichFormatting(copy)
  )
    return sanitizeDocumentHtml(copy.outerHTML)
  return editableElementToMarkdown(root)
}

const containsSerializedHTML = (value: string): boolean =>
  /<\/?[a-z][^>]*>/i.test(value)

/** How the file wrote a list, so an edit to one item leaves the others. */
interface ListStyle {
  lists: ListMarkers[]
  /** Later lines of an item start at the margin, as people often type them. */
  atMargin: boolean
}

/** What a list or quote is made of when it can be written without HTML. */
interface PlainParts {
  texts: Map<Element, string>
  markers: Map<Element, ListMarkers | undefined>
  atMargin: boolean
}

const listLineAtMargin = /\n(?![-+*]\s|\d+[.)]\s)\S/

const listStyle = (replaced = ""): ListStyle => ({
  lists: listMarkers(replaced),
  atMargin: listLineAtMargin.test(replaced),
})

function serializeBlock(element: Element, plain?: PlainParts): string {
  const known = plain?.texts.get(element)
  if (known !== undefined) return known
  const tag = element.tagName.toLowerCase()
  if (tag === "ul" || tag === "ol") {
    if (
      (element as HTMLElement).hasAttribute("style") ||
      element.querySelector("[style]")
    )
      return sanitizeDocumentHtml(element.outerHTML)
    const start = listStart(
      Number(element.getAttribute("start") ?? 1),
      element.children.length
    )
    const marker = plain?.markers.get(element)
    const items = Array.from(element.children).map((item, index) => {
      const task = item.getAttribute("data-type") === "taskItem"
      const prefix = task
        ? `${marker?.bullet ?? "-"} [${item.getAttribute("data-checked") === "true" ? "x" : " "}] `
        : tag === "ol"
          ? `${start + index}${marker?.ordered ?? "."} `
          : `${marker?.bullet ?? "-"} `
      const content = Array.from(item.children)
        .filter((child) => child.tagName !== "LABEL")
        .flatMap((child) =>
          child.tagName === "DIV" ? Array.from(child.children) : [child]
        )
      const body = content
        .map((child) => serializeBlock(child, plain))
        .join("\n")
        .trim()
      return (
        prefix +
        body.replace(
          /\n/g,
          plain?.atMargin ? "\n" : `\n${" ".repeat(task ? 2 : prefix.length)}`
        )
      )
    })
    // Markdown list markers cannot safely contain raw HTML blocks. Preserve
    // the whole list when a child needs HTML for literal text or formatting.
    return !plain && items.some(containsSerializedHTML)
      ? sanitizeDocumentHtml(element.outerHTML)
      : items.join("\n")
  }
  if (tag === "blockquote") {
    const children = Array.from(element.children).map((child) =>
      serializeBlock(child, plain)
    )
    return !plain && children.some(containsSerializedHTML)
      ? sanitizeDocumentHtml(element.outerHTML)
      : children.join("\n\n").replace(/^/gm, "> ")
  }
  if (tag === "table") {
    if (
      element.querySelector(
        '[colspan]:not([colspan="1"]),[rowspan]:not([rowspan="1"])'
      )
    )
      throw new DocumentEditorCompatibilityError(
        "Merged table cells require the source editor."
      )
    // The legacy renderer preserves safe table HTML, including nested cell paragraphs.
    const clone = element.cloneNode(true) as HTMLElement
    clone.classList.add("markdown-html-block")
    return serializeOne(clone)
  }
  if (tag === "pre") {
    const copy = element.cloneNode(true) as HTMLElement
    if (!copy.dataset.markdownCodeLanguage) {
      copy.dataset.markdownCodeLanguage =
        copy.querySelector("code")?.className.replace(/^language-/, "") ?? ""
    }
    return serializeOne(copy)
  }
  if (
    tag === "p" &&
    !(element as HTMLElement).style.lineHeight &&
    !element.textContent &&
    !element.querySelector("br,img,[data-document-ditto]")
  )
    return "<p></p>"
  return serializeOne(element)
}

/** Serialize the model, never its hydrated node-view DOM. */
export function documentEditorMarkdown(editor: Editor): string {
  const original = originalDocuments.get(editor)
  if (original && editor.state.doc.eq(original.doc)) return original.markdown
  return serializeDocumentEditorNode(editor.state.doc, editor)
}

/** The document as HTML, built where images do not load. */
const inertHTML = (doc: ProseMirrorNode): string => {
  const root = container("")
  root.append(
    DOMSerializer.fromSchema(doc.type.schema).serializeFragment(doc.content, {
      document: inertDocument,
    })
  )
  return root.innerHTML
}

const parseBlocks = (schema: Schema, html: string): ProseMirrorNode =>
  ProseMirrorDOMParser.fromSchema(schema).parse(container(html), {
    preserveWhitespace: true,
  })

const children = (node: ProseMirrorNode): ProseMirrorNode[] =>
  Array.from({ length: node.childCount }, (_, index) => node.child(index))

const parseMarkdown = (schema: Schema, markdown: string): ProseMirrorNode[] =>
  children(parseBlocks(schema, documentEditorHTML(markdown)))

const parseHTML = (schema: Schema, html: string): ProseMirrorNode[] =>
  children(parseBlocks(schema, editorHTML(html)))

const isTableCell = (node: ProseMirrorNode): boolean =>
  ["tableCell", "tableHeader"].includes(node.type.name)

/** How a cell's text is aligned, or undefined if its paragraphs differ. */
const cellAlignment = (cell: ProseMirrorNode): string | null | undefined => {
  const alignments = new Set(
    children(cell).map(
      (block): string | null =>
        block.attrs.textAlign ??
        cell.attrs.align ??
        cell.attrs.textAlign ??
        null
    )
  )
  return alignments.size === 1 ? [...alignments][0] : undefined
}

const startSpaces = (node: ProseMirrorNode): string =>
  /^[ \t]*/.exec(node.firstChild?.text ?? "")![0]

const markdownCells = new WeakMap<ProseMirrorNode, ProseMirrorNode>()

/**
 * A table cell as a Markdown row can hold it: one paragraph with line breaks,
 * aligned by its column. A cell that needs more than that stays as it is.
 */
const markdownCell = (cell: ProseMirrorNode): ProseMirrorNode => {
  const known = markdownCells.get(cell)
  if (known) return known
  const align = cellAlignment(cell)
  const blocks = children(cell)
  let result = cell
  if (
    align !== undefined &&
    blocks.every(
      (block) => block.type.name === "paragraph" && !block.attrs.lineHeight
    )
  ) {
    const lineBreak = cell.type.schema.nodes.hardBreak!
    const content = blocks.flatMap((block, index) => [
      ...(index ? [lineBreak.create()] : []),
      ...children(block).map((part) =>
        part.type === lineBreak ? lineBreak.create() : part
      ),
    ])
    const text = blocks[0]!.type.create(null, content)
    result = cell.type.create(
      // Left is how a column without an alignment is shown.
      {
        ...cell.attrs,
        align: null,
        textAlign: align === "left" ? null : align,
      },
      // A row has spaces around every cell, so its own are not kept.
      text.cut(startSpaces(text).length)
    )
  }
  markdownCells.set(cell, result)
  return result
}

/**
 * A paragraph that is only a picture is written like a picture on a line of its
 * own, so the two count as the same.
 */
const pictureBlock = (node: ProseMirrorNode): ProseMirrorNode => {
  const image = node.firstChild
  return node.type.name === "paragraph" &&
    node.childCount === 1 &&
    image!.type.name === "documentInlineImage" &&
    !image!.marks.length &&
    Object.values(node.attrs).every((value) => value === null)
    ? node.type.schema.nodes.documentImage!.create(image!.attrs)
    : node
}

/** The node without what Markdown drops, such as spaces at the end of lines. */
const withoutEndSpaces = (original: ProseMirrorNode): ProseMirrorNode => {
  const node = isTableCell(original)
    ? markdownCell(original)
    : pictureBlock(original)
  if (!node.isTextblock)
    return node.childCount
      ? node.copy(Fragment.from(children(node).map(withoutEndSpaces)))
      : node
  const spaces = /[ \t]*$/.exec(node.lastChild?.text ?? "")![0].length
  return spaces ? node.cut(0, node.content.size - spaces) : node
}

/** Whether `markdown` opens as exactly `nodes`. */
const opensAs = (markdown: string, nodes: ProseMirrorNode[]): boolean => {
  try {
    const opened = parseMarkdown(nodes[0]!.type.schema, markdown)
    return (
      opened.length === nodes.length &&
      opened.every((node, index) =>
        withoutEndSpaces(node).eq(withoutEndSpaces(nodes[index]!))
      )
    )
  } catch (error) {
    if (!(error instanceof DocumentEditorCompatibilityError)) throw error
    return false
  }
}

/** The opened file by block, read once when the first edit is saved. */
const documentSource = (editor: Editor): DocumentMarkdownSource | null => {
  const original = originalDocuments.get(editor)
  if (!original) return null
  if (original.source === undefined) {
    try {
      original.source = readDocumentMarkdownSource(
        original.markdown,
        original.doc,
        (token) => {
          const raw = token.raw.replace(/\n+$/, "")
          if (token.type === "paragraph")
            return paragraphRows(raw).map((text, index) => ({
              text,
              nodes: parseHTML(editor.schema, rowHTML(text, index)),
            }))
          // Comments and the like leave nothing in the editor.
          const shown = documentTokens(raw)
            .map((part) => tokenHTML(part))
            .join("")
          return [
            {
              text: raw,
              nodes: shown.trim() ? parseMarkdown(editor.schema, raw) : [],
            },
          ]
        }
      )
    } catch (error) {
      if (!(error instanceof DocumentEditorCompatibilityError)) throw error
      original.source = null
    }
  }
  return original.source
}

const cellTexts = new WeakMap<ProseMirrorNode, string | null>()

/** A cell's text for a Markdown row, or null if it needs more than that. */
const cellText = (cell: ProseMirrorNode): string | null => {
  const known = cellTexts.get(cell)
  if (known !== undefined) return known
  const find = (): string | null => {
    const content = markdownCell(cell)
    const paragraph = content.firstChild
    if (content.childCount !== 1 || paragraph?.type.name !== "paragraph")
      return null
    const lines: ProseMirrorNode[][] = [[]]
    for (const part of children(paragraph))
      if (part.type.name === "hardBreak") lines.push([])
      else lines.at(-1)!.push(part)
    const texts: string[] = []
    for (const line of lines) {
      const node = paragraph.type.create(null, line)
      const spaces = startSpaces(node)
      const blank = line.every((part) => part.isText && !part.text!.trim())
      const text = blank ? "" : plainText(node.cut(spaces.length))
      // A backslash before a pipe would no longer keep the pipe in its cell.
      if (text === null || /\n|\\\|/.test(text)) return null
      texts.push(spaces + text.replace(/\|/g, "\\|"))
    }
    return texts.join("<br>").trim()
  }
  const text = find()
  cellTexts.set(cell, text)
  return text
}

/** A table as Markdown rows, or null if they would not reopen the same. */
const markdownTable = (node: ProseMirrorNode): string | null => {
  const rows: string[] = []
  for (const row of children(node)) {
    const cells = children(row).map(cellText)
    if (cells.includes(null)) return null
    rows.push(`| ${cells.join(" | ")} |`)
  }
  const separators = children(node.firstChild!).map((cell) => {
    const align = cellAlignment(cell)
    return align === "center"
      ? ":---:"
      : align === "right"
        ? "---:"
        : align === "left"
          ? ":---"
          : "---"
  })
  rows.splice(1, 0, `| ${separators.join(" | ")} |`)
  const markdown = rows.join("\n")
  return opensAs(markdown, [node]) ? markdown : null
}

/** The block as inert HTML, with Ditto references as Markdown links. */
const blockElement = (node: ProseMirrorNode): HTMLElement => {
  const root = container("")
  root.append(
    DOMSerializer.fromSchema(node.type.schema).serializeNode(node, {
      document: inertDocument,
    })
  )
  for (const link of root.querySelectorAll<HTMLElement>(
    "[data-document-ditto]"
  )) {
    const anchor = document.createElement("a")
    anchor.href = link.dataset.documentDitto ?? ""
    anchor.textContent = link.dataset.documentLabel ?? link.textContent
    if (link.title) anchor.title = link.title
    const label = (anchor.textContent ?? "").replace(/([\\[\]])/g, "\\$1")
    const title = link.title
      ? ` "${link.title.replace(/([\\"])/g, "\\$1")}"`
      : ""
    anchor.dataset.markdownLink = `[${label}](${anchor.getAttribute("href")}${title})`
    link.replaceWith(anchor)
  }
  return root
}

const literalNbsp = "\uE0A0"

/** The text of a paragraph or heading as typed, with `escape` applied to it. */
const typedText = (
  node: ProseMirrorNode,
  escape?: [RegExp, string],
  bareLinks = true
): string | null => {
  const root = blockElement(node)
  const element = root.firstElementChild
  if (usesImageMarkers(node.textContent)) return null
  const images = Array.from(
    root.querySelectorAll<HTMLImageElement>("img[data-document-inline-image]"),
    (image, index) => {
      image.replaceWith(imageMarker(index))
      return inlineImageMarkdown({
        src: image.dataset.markdownSrc ?? "",
        alt: image.alt,
        title: image.title || null,
      })
    }
  )
  root.normalize()
  if (
    !(element instanceof HTMLElement) ||
    element.style.lineHeight ||
    needsRichFormatting(element) ||
    (element.matches("h1,h2,h3,h4,h5,h6") && element.querySelector("br"))
  )
    return null
  for (const lineBreak of element.querySelectorAll("br"))
    lineBreak.replaceWith("  \n")
  if (bareLinks)
    for (const link of element.querySelectorAll("a"))
      if (link.getAttribute("href") === link.textContent && !link.title)
        link.dataset.markdownLink = link.textContent
  const walker = document.createTreeWalker(element, NodeFilter.SHOW_TEXT)
  while (walker.nextNode()) {
    const text = walker.currentNode as Text
    if (text.data.includes(literalNbsp)) return null
    text.data = text.data.replace(/\u00a0/g, literalNbsp)
    if (escape && !text.parentElement?.closest("code,a"))
      text.data = text.data.replace(...escape)
  }
  return replaceImageMarkers(
    editableElementToMarkdown(root).replaceAll(literalNbsp, "\u00a0"),
    (index) => images[index]!
  )
}

const escapeBlockStart = (text: string): string =>
  text
    .replace(/^([ \t]*\d+)([.)])/gm, "$1\\$2")
    .replace(/^([ \t]*)([-+*>#=|]|~~~|```)/gm, "$1\\$2")

/** What to put a backslash before, from nothing to all that can format text. */
const textEscapes: Array<[RegExp, string] | undefined> = [
  undefined,
  [/<(?=[a-z/!?])|&(?=#?\w+;)/gi, "\\$&"],
  [/[\\`*_[\]<~]|&(?=#?\w+;)/g, "\\$&"],
]

const plainTexts = new WeakMap<ProseMirrorNode, string | null>()

/**
 * A paragraph or heading as the text someone typed. A backslash goes only
 * before what would open as something else; null if that is not enough.
 */
const plainText = (node: ProseMirrorNode): string | null => {
  const known = plainTexts.get(node)
  if (known !== undefined) return known
  const heading = node.type.name === "heading"
  const find = (): string | null => {
    for (const escape of textEscapes)
      for (const bareLinks of [true, false]) {
        const text = typedText(node, escape, bareLinks)
        if (!text?.trim()) return null
        if (opensAs(text, [node])) return text
        const escaped = heading ? text : escapeBlockStart(text)
        if (escaped !== text && opensAs(escaped, [node])) return escaped
      }
    return null
  }
  const plain = find()
  plainTexts.set(node, plain)
  return plain
}

/** A block without HTML in it, or null if it would not reopen the same. */
const plainBlock = (node: ProseMirrorNode, style: ListStyle): string | null => {
  if (node.type.name === "table") return markdownTable(node)
  if (node.isTextblock) return node.type.spec.code ? null : plainText(node)
  if (!node.childCount) return null
  const texts: Array<string | null> = []
  let table = false
  node.descendants((child) => {
    if (child.type.name === "table") table = true
    if (!child.isTextblock) return true
    if (!child.type.spec.code)
      texts.push(
        // Spaces at the end would make the next line a hard break.
        child.childCount ? (plainText(child)?.trimEnd() ?? null) : ""
      )
    return false
  })
  if (table || texts.includes(null)) return null
  const element = blockElement(node).firstElementChild!
  const blocks = element.querySelectorAll("p,h1,h2,h3,h4,h5,h6")
  if (blocks.length !== texts.length) return null
  const parts = new Map(
    Array.from(blocks, (block, index) => [block, texts[index]!])
  )
  const lists = Array.from(
    element.parentElement!.querySelectorAll<HTMLElement>("ul,ol")
  )
  const markers = new Map(
    lists.map((list, index) => {
      let depth = -1
      for (
        let outer: Element | null | undefined = list;
        outer;
        outer = outer.parentElement?.closest("ul,ol")
      )
        depth += 1
      return [
        list,
        // With lists added or removed, go by how deep the list is.
        lists.length === style.lists.length
          ? style.lists[index]
          : style.lists.find((known) => known.depth === depth),
      ]
    })
  )
  for (const atMargin of style.atMargin ? [true, false] : [false]) {
    const markdown = serializeBlock(element, {
      texts: parts,
      markers,
      atMargin,
    })
    if (opensAs(markdown, [node])) return markdown
  }
  return null
}

const serializeNode = (node: ProseMirrorNode): string =>
  Array.from(blockElement(node).children)
    .map((element) => serializeBlock(element))
    .join("\n\n")

// Nodes never change, so a block is only written again after an edit to it.
const serializedNodes = new WeakMap<ProseMirrorNode, Map<string, string>>()

/**
 * Serialize an immutable candidate with the exact same rules as live editing.
 * With its editor, blocks that match the opened file keep the file's own text.
 */
export function serializeDocumentEditorNode(
  doc: ProseMirrorNode,
  editor?: Editor
): string {
  return writeDocumentMarkdown(doc, editor ? documentSource(editor) : null, {
    serialize: (node, replaced, afterList) => {
      if (node.type.name === "frontMatter")
        return frontMatterMarkdown(node.textContent)
      const style = listStyle(
        /list$/i.test(node.type.name) ? replaced : undefined
      )
      const key = JSON.stringify([style, afterList])
      const known = serializedNodes.get(node) ?? new Map<string, string>()
      serializedNodes.set(node, known)
      let markdown = known.get(key)
      if (markdown === undefined) {
        const plain = plainBlock(node, style)
        markdown =
          // An indented paragraph after a list would become part of it.
          plain === null || (afterList && /^[ \t]/.test(plain))
            ? serializeNode(node)
            : plain
        known.set(key, markdown)
      }
      return markdown
    },
    typed: (node) =>
      node.type.name === "paragraph" ? (typedText(node)?.trimEnd() ?? "") : "",
    opensAs,
    rowCount: (text) => paragraphRows(text).length,
  })
}

const contentSignature = (html: string): string => {
  const root = container(html)
  for (const label of root.querySelectorAll("label,.code-block-header,svg"))
    label.remove()
  const text = (root.textContent ?? "").replace(/[\s\u200b]+/g, " ").trim()
  const images = Array.from(root.querySelectorAll("img")).map((img) => [
    img.getAttribute("data-markdown-src") ?? img.getAttribute("src"),
    img.alt,
  ])
  const links = Array.from(
    root.querySelectorAll<HTMLElement>("a,[data-document-ditto]")
  ).map((link) => [
    link.dataset.documentDitto ?? link.getAttribute("href"),
    link.textContent,
  ])
  const structure = Array.from(
    root.querySelectorAll("h1,h2,h3,h4,h5,h6,li,pre,table,tr,th,td")
  ).map((node) => node.tagName)
  const formatting: Array<[string, string]> = []
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT)
  while (walker.nextNode()) {
    const node = walker.currentNode as Text
    if (!(node.textContent ?? "").replace(/[\s\u200b]+/g, "")) continue
    const chain: HTMLElement[] = []
    for (
      let ancestor = node.parentElement;
      ancestor && ancestor !== root;
      ancestor = ancestor.parentElement
    )
      chain.unshift(ancestor)
    const style: Record<string, string> = {}
    for (const ancestor of chain) {
      if (["B", "STRONG"].includes(ancestor.tagName))
        style["font-weight"] = "bold"
      if (["I", "EM"].includes(ancestor.tagName)) style["font-style"] = "italic"
      if (ancestor.tagName === "U") style.underline = "true"
      if (["S", "DEL", "STRIKE"].includes(ancestor.tagName))
        style.strike = "true"
      for (const property of Array.from(ancestor.style)) {
        if (!supportedStyles.has(property)) continue
        const value = ancestor.style.getPropertyValue(property)
        if (property === "text-decoration") {
          if (value === "underline") style.underline = "true"
          else if (value === "line-through") style.strike = "true"
        } else if (property === "font-weight")
          style[property] =
            value === "700" ? "bold" : value === "400" ? "normal" : value
        else if (property === "font-family")
          style[property] = value.replace(/["']/g, "").toLowerCase()
        else style[property] = value
      }
    }
    for (const property of Object.keys(style)) {
      if (
        style[property] === "normal" ||
        (property === "text-align" && style[property] === "left")
      )
        delete style[property]
    }
    const key = JSON.stringify(
      Object.entries(style).sort(([a], [b]) => a.localeCompare(b))
    )
    const value = node.data.replace(/[\s\u200b]+/g, "")
    const previous = formatting.at(-1)
    if (previous?.[0] === key) previous[1] += value
    else formatting.push([key, value])
  }
  return JSON.stringify([text, images, links, structure, formatting])
}

/** The table around the cursor and where it starts. */
const tableAround = (
  state: EditorState
): { table: ProseMirrorNode; pos: number } | null => {
  const { $from } = state.selection
  for (let depth = $from.depth; depth > 0; depth -= 1)
    if ($from.node(depth).type.name === "table")
      return { table: $from.node(depth), pos: $from.before(depth) }
  return null
}

/**
 * New rows are aligned like the rows they were added to. The editor creates
 * their cells without an alignment, however the row was added.
 */
const TableRowAlignment = Extension.create({
  name: "tableRowAlignment",
  addProseMirrorPlugins: () => [
    new Plugin({
      appendTransaction: (transactions, before, after) => {
        if (
          !transactions.some((transaction) => transaction.docChanged) ||
          transactions.some(isHistoryTransaction)
        )
          return null
        const grown = tableAround(after)
        const old = grown && tableAround(before)
        if (
          !old ||
          old.pos !== grown.pos ||
          old.table.childCount >= grown.table.childCount
        )
          return null
        const known = new Set(children(old.table))
        const rows = children(grown.table)
        const isBody = (row: ProseMirrorNode) =>
          row.firstChild?.type.name === "tableCell"
        const transaction = after.tr
        let rowPos = grown.pos + 1
        rows.forEach((row, index) => {
          let cellPos = rowPos + 1
          rowPos += row.nodeSize
          if (known.has(row)) return
          const others = [
            ...rows.slice(0, index).reverse(),
            ...rows.slice(index + 1),
          ].filter((other) => known.has(other))
          const like = others.find(isBody) ?? others[0]
          children(row).forEach((cell, column) => {
            const neighbor = like?.maybeChild(column)
            const align = neighbor && cellAlignment(neighbor)
            if (align && cellAlignment(cell) === null)
              // A cell of an opened file has its alignment in both.
              for (const name of ["align", "textAlign"])
                transaction.setNodeAttribute(cellPos, name, align)
            cellPos += cell.nodeSize
          })
        })
        return transaction.docChanged ? transaction : null
      },
    }),
  ],
})

export function createDocumentEditor(options: DocumentEditorOptions): Editor {
  const html = documentEditorHTML(options.markdown)
  const editor = new Editor({
    element: options.element,
    editable: options.editable,
    coreExtensionOptions: { tabindex: { value: "0" } },
    injectCSS: false,
    content: html,
    parseOptions: { preserveWhitespace: true },
    extensions: [
      DocumentRoot,
      FrontMatter,
      StarterKit.configure({
        document: false,
        trailingNode: false,
        link: {
          openOnClick: false,
          autolink: true,
          isAllowedUri: (href) => isSafeLinkHref(href),
        },
        codeBlock: { enableTabIndentation: true },
        orderedList: false,
      }),
      NumberedList,
      TextStyleKit.configure({ lineHeight: false }),
      TextAlign.configure({
        types: ["heading", "paragraph", "tableCell", "tableHeader"],
      }),
      TableKit.configure({
        table: { resizable: false, View: DocumentTableView },
      }),
      TableRowAlignment,
      TaskList,
      TaskItem.configure({ nested: true }),
      DocumentMetadata,
      DocumentSearch,
      DocumentPagination,
      DittoReference,
      documentImage(options),
      documentImage(options, true),
    ],
    editorProps: {
      attributes: {
        class: "artifact-markdown-preview doc-page",
        role: "textbox",
        "aria-label": "Document content",
        "aria-multiline": "true",
        spellcheck: "true",
      },
      transformPastedHTML: (pasted) => {
        const root = container(
          DOMPurify.sanitize(pasted, {
            USE_PROFILES: { html: true },
            // The editor would copy its rules into style attributes later.
            FORBID_TAGS: ["style"],
          })
        )
        frontMatterAsCode(root)
        keepPlainStyles(root)
        return root.innerHTML
      },
      clipboardTextParser: (text, context, _plain, view) => {
        const plain = inertDocument.createElement("div")
        text.split(/(?:\r\n?|\n)+/).forEach((block) => {
          const paragraph = inertDocument.createElement("p")
          paragraph.textContent = block
          plain.append(paragraph)
        })
        if (!hasMarkdownClipboardSyntax(text))
          return ProseMirrorDOMParser.fromSchema(view.state.schema).parseSlice(
            plain,
            { context }
          )
        try {
          const markdownHTML = DOMPurify.sanitize(
            documentEditorHTMLFromInput(text, true),
            {
              USE_PROFILES: { html: true },
            }
          )
          return ProseMirrorDOMParser.fromSchema(view.state.schema).parseSlice(
            frontMatterAsCode(container(markdownHTML)),
            { context }
          )
        } catch (error) {
          if (!(error instanceof DocumentEditorCompatibilityError)) throw error
          return ProseMirrorDOMParser.fromSchema(view.state.schema).parseSlice(
            plain,
            { context }
          )
        }
      },
      handlePaste: (view, event, slice) => {
        // ProseMirror already inserts literal text in code blocks. Intercepting
        // it here would reinterpret Markdown-looking code as document blocks.
        if (view.state.selection.$from.parent.type.spec.code) return false
        const clipboard = event.clipboardData
        // An unformatted HTML wrapper is common when copying Markdown text.
        // Preserve actual rich structure/marks rather than reinterpreting its
        // plain-text fallback (for example, a code block containing # comment).
        if (clipboard?.getData("text/html")) {
          let rich = false
          slice.content.descendants((node) => {
            if (
              node.marks.length ||
              !["paragraph", "text"].includes(node.type.name)
            )
              rich = true
          })
          if (rich) return false
        }
        const text = clipboard?.getData("text/plain") ?? ""
        if (!text || !hasMarkdownClipboardSyntax(text)) return false

        try {
          const markdownHTML = DOMPurify.sanitize(
            documentEditorHTMLFromInput(text, true),
            {
              USE_PROFILES: { html: true },
            }
          )
          const pasted = container(markdownHTML)
          const { doc } = view.state
          if (
            pasted.firstElementChild?.matches("[data-front-matter]") &&
            doc.childCount === 1 &&
            doc.firstChild!.isTextblock &&
            !doc.firstChild!.childCount
          ) {
            // A whole file pasted into an empty document.
            event.preventDefault()
            const file = parseBlocks(view.state.schema, pasted.innerHTML)
            const transaction = view.state.tr.replaceWith(
              0,
              doc.content.size,
              file.content
            )
            view.dispatch(
              transaction
                .setSelection(Selection.atEnd(transaction.doc))
                .scrollIntoView()
                .setMeta("paste", true)
                .setMeta("uiEvent", "paste")
            )
            return true
          }
          const markdownSlice = ProseMirrorDOMParser.fromSchema(
            view.state.schema
          ).parseSlice(frontMatterAsCode(pasted), {
            context: view.state.selection.$from,
          })
          const pastedType = markdownSlice.content.firstChild?.type
          const joinsSurroundingList =
            ["bulletList", "orderedList", "taskList"].includes(
              pastedType?.name ?? ""
            ) &&
            Array.from(
              { length: view.state.selection.$from.depth + 1 },
              (_, depth) =>
                view.state.selection.$from.node(depth).type === pastedType
            ).some(Boolean)
          event.preventDefault()
          view.dispatch(
            view.state.tr
              .replaceSelection(
                (markdownSlice.content.childCount === 1 &&
                  markdownSlice.content.firstChild?.type.name ===
                    "paragraph") ||
                  joinsSurroundingList
                  ? markdownSlice
                  : new Slice(markdownSlice.content, 0, 0)
              )
              .scrollIntoView()
              .setMeta("paste", true)
              .setMeta("uiEvent", "paste")
          )
          return true
        } catch (error) {
          if (!(error instanceof DocumentEditorCompatibilityError)) throw error
          // Let ProseMirror insert its safe clipboard slice when this Markdown
          // contains formatting the visual editor cannot preserve.
          return false
        }
      },
      handleDOMEvents: {
        keydown: (view, event) =>
          // Do not let ProseMirror's baseKeymap consume Escape with
          // selectParentNode + preventDefault; let Escape bubble cleanly to
          // document overlays, fullscreen exit, and preview dismiss.
          !view.composing && !event.isComposing && event.key === "Escape",
      },
      handleKeyDown: (view, event) => {
        if (
          !view.composing &&
          !event.isComposing &&
          (event.metaKey || event.ctrlKey) &&
          event.key.toLowerCase() === "s"
        ) {
          event.preventDefault()
          if (view.editable) void options.onSave()
          return true
        }
        return false
      },
    },
    onUpdate: ({ editor: updated }) =>
      options.onUpdate(documentEditorMarkdown(updated), updated),
    onTransaction: ({ editor: updated }) => options.onSelectionUpdate(updated),
  })
  // Reject unsupported input before it can become an edited/saved draft.
  // Not editor.getHTML(): it builds the images in the page, which loads them.
  if (
    contentSignature(html) !== contentSignature(inertHTML(editor.state.doc))
  ) {
    editor.destroy()
    throw new DocumentEditorCompatibilityError()
  }
  originalDocuments.set(editor, {
    doc: editor.state.doc,
    markdown: options.markdown,
  })
  return editor
}

/** Explicit server/conflict restore starts a fresh history, never an undo path
 * into a previous document or the draft that the user chose to discard. */
export function replaceDocumentEditorContent(
  editor: Editor,
  markdown: string
): void {
  const doc = parseDocumentEditorContent(editor, markdown)
  editor.view.updateState(
    EditorState.create({
      schema: editor.schema,
      doc,
      plugins: editor.state.plugins,
    })
  )
  originalDocuments.set(editor, { doc, markdown })
}

/** AI candidates use the same sanitization and compatibility gate as the editor. */
export function parseDocumentEditorContent(
  editor: Editor,
  markdown: string
): ProseMirrorNode {
  const html = documentEditorHTML(markdown)
  const doc = ProseMirrorDOMParser.fromSchema(editor.schema).parse(
    container(html),
    { preserveWhitespace: true }
  )
  if (contentSignature(html) !== contentSignature(inertHTML(doc)))
    throw new DocumentEditorCompatibilityError()
  doc.check()
  doc.descendants((node) => {
    if (
      ["paragraph", "heading"].includes(node.type.name) &&
      node.attrs.lineHeight !== null &&
      !supportedLineHeight.test(String(node.attrs.lineHeight))
    )
      throw new DocumentEditorCompatibilityError(
        "This line spacing is not supported by the document editor."
      )
    if (
      isTableCell(node) &&
      (node.attrs.colspan !== 1 || node.attrs.rowspan !== 1)
    )
      throw new DocumentEditorCompatibilityError(
        "Merged table cells require the source editor."
      )
  })
  return doc
}
