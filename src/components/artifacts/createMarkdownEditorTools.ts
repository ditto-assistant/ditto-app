import { createEffect, createSignal } from "solid-js"
import {
  isSafeLinkHref,
  renderSafeStyledHtml,
} from "@/components/MarkdownRenderer"
import {
  editorFontFamilies,
  editorFontSizes,
  editorTableHTML,
  escapeEditorHTML,
} from "./markdownEditorFormatting"

export function createMarkdownEditorTools(options: {
  root: () => HTMLElement | undefined
  enabled: () => boolean
  canEdit: () => boolean
  sync: () => void
}) {
  let savedRange: Range | undefined
  let editedLink: HTMLAnchorElement | undefined
  let returnFocus: HTMLElement | undefined
  let originalLabel = ""
  let selectedHTML = ""
  const [panel, setPanel] = createSignal<"link" | "table" | null>(null)
  const [linkURL, setLinkURL] = createSignal("")
  const [linkText, setLinkText] = createSignal("")
  const [linkError, setLinkError] = createSignal(false)
  const [editingLink, setEditingLink] = createSignal(false)
  const [zoom, setZoom] = createSignal(100)
  const [wordCount, setWordCount] = createSignal(0)
  const [state, setState] = createSignal({
    bold: false,
    italic: false,
    underline: false,
    strikeThrough: false,
    insertUnorderedList: false,
    insertOrderedList: false,
    undo: false,
    redo: false,
    block: "p",
    font: "Arial",
    size: 16,
    alignment: "left",
    available: false,
    protectedText: false,
    protectedBlock: false,
  })
  const remember = () => {
    const root = options.root()
    const selection = window.getSelection()
    if (
      root &&
      selection?.rangeCount &&
      root.contains(selection.anchorNode) &&
      root.contains(selection.focusNode)
    )
      savedRange = selection.getRangeAt(0).cloneRange()
  }
  // Code and atomic attachments use dedicated Markdown codecs. Do not apply
  // styles that those codecs cannot persist, or replace an atom with its label.
  const selectionContext = () => {
    const root = options.root()
    const start = savedRange?.startContainer
    const element = start instanceof Element ? start : start?.parentElement
    const fragment =
      savedRange && !savedRange.collapsed ? savedRange.cloneContents() : null
    const matches = (selector: string) =>
      !!(element && root?.contains(element) && element.closest(selector)) ||
      !!fragment?.querySelector(selector)
    const protectedText = matches(
      "pre,code,figure[data-markdown-image],[data-ditto-kind]"
    )
    const task =
      element?.closest("li")?.querySelector("input[data-markdown-task]") ||
      fragment?.querySelector("input[data-markdown-task]")
    return { protectedText, protectedBlock: protectedText || !!task }
  }
  const blockCommand = (command: string) =>
    /^(formatBlock|justify|insertOrderedList|insertUnorderedList|insertHorizontalRule)/.test(
      command
    )
  const updateWordCount = () => {
    const root = options.root()
    if (!root) return
    const copy = root.cloneNode(true) as HTMLElement
    copy
      .querySelectorAll(".code-block-header")
      .forEach((element) => element.remove())
    copy
      .querySelectorAll("p,div,h1,h2,h3,h4,h5,h6,li,blockquote,pre,th,td")
      .forEach((element) => element.append(" "))
    const text = copy.textContent ?? ""
    setWordCount(
      typeof Intl.Segmenter === "function"
        ? Array.from(
            new Intl.Segmenter(undefined, { granularity: "word" }).segment(text)
          ).filter((segment) => segment.isWordLike).length
        : (text.match(/\S+/g)?.length ?? 0)
    )
  }
  const refresh = () => {
    const root = options.root()
    if (!root || !options.enabled()) return
    remember()
    const query = (command: string) =>
      String(document.queryCommandValue?.(command) ?? "")
    const block = query("formatBlock").toLowerCase().replace(/[<>]/g, "")
    const family = query("fontName").replace(/['"]/g, "")
    const nativeSize = Number(query("fontSize"))
    // A selected list item can begin at the preceding heading's end. Read
    // the selected text endpoint, not that empty leading boundary.
    let activeNode = savedRange?.collapsed
      ? savedRange.startContainer
      : savedRange?.endContainer
    if (
      activeNode instanceof Element &&
      savedRange &&
      savedRange.endOffset > 0
    ) {
      activeNode = activeNode.childNodes[savedRange.endOffset - 1] ?? activeNode
      while (activeNode.lastChild) activeNode = activeNode.lastChild
    }
    const activeElement =
      activeNode instanceof Element ? activeNode : activeNode?.parentElement
    const computed =
      activeElement && root.contains(activeElement)
        ? getComputedStyle(activeElement)
        : null
    const font =
      editorFontFamilies.find(
        (name) => family.toLowerCase() === name.toLowerCase()
      ) ?? "Arial"
    const alignment =
      ["left", "center", "right", "justify"].find((value) =>
        document.queryCommandState?.(
          `justify${value === "justify" ? "Full" : value[0].toUpperCase() + value.slice(1)}`
        )
      ) ?? "left"
    setState({
      bold: document.queryCommandState?.("bold") ?? false,
      italic: document.queryCommandState?.("italic") ?? false,
      underline: document.queryCommandState?.("underline") ?? false,
      strikeThrough: document.queryCommandState?.("strikeThrough") ?? false,
      insertUnorderedList:
        document.queryCommandState?.("insertUnorderedList") ?? false,
      insertOrderedList:
        document.queryCommandState?.("insertOrderedList") ?? false,
      undo: document.queryCommandEnabled?.("undo") ?? false,
      redo: document.queryCommandEnabled?.("redo") ?? false,
      block: ["p", "h1", "h2", "h3", "h4", "h5", "h6", "blockquote"].includes(
        block
      )
        ? block
        : "p",
      font,
      size:
        Number.parseFloat(computed?.fontSize ?? "") ||
        editorFontSizes[nativeSize - 1] ||
        16,
      alignment,
      available: typeof document.execCommand === "function",
      ...selectionContext(),
    })
  }
  const restore = () => {
    const root = options.root()
    if (!root) return
    root.focus({ preventScroll: true })
    const range =
      savedRange && root.contains(savedRange.commonAncestorContainer)
        ? savedRange
        : document.createRange()
    if (range !== savedRange) {
      range.selectNodeContents(root)
      range.collapse(false)
    }
    const selection = window.getSelection()
    selection?.removeAllRanges()
    selection?.addRange(range)
  }
  const run = (command: string, value?: string) => {
    const root = options.root()
    if (
      !root ||
      !options.canEdit() ||
      !options.enabled() ||
      typeof document.execCommand !== "function"
    )
      return
    const context = selectionContext()
    if (
      command !== "undo" &&
      command !== "redo" &&
      (context.protectedText ||
        (blockCommand(command) && context.protectedBlock))
    )
      return
    const scrollPositions: Array<[HTMLElement, number, number]> = []
    for (
      let element = root.parentElement;
      element;
      element = element.parentElement
    )
      scrollPositions.push([element, element.scrollTop, element.scrollLeft])
    restore()
    document.execCommand(command, false, value)
    options.sync()
    refresh()
    for (const [element, top, left] of scrollPositions) {
      element.scrollTop = top
      element.scrollLeft = left
    }
  }
  const closePanel = () => {
    setPanel(null)
    if (returnFocus?.isConnected) returnFocus.focus({ preventScroll: true })
  }
  const selectedLink = () => {
    const root = options.root()
    if (!root || !savedRange) return undefined
    const start =
      savedRange.startContainer instanceof Element
        ? savedRange.startContainer
        : savedRange.startContainer.parentElement
    const closest = start?.closest<HTMLAnchorElement>("a")
    if (closest && root.contains(closest)) return closest
    return savedRange.collapsed
      ? undefined
      : Array.from(root.querySelectorAll("a")).find((anchor) =>
          savedRange!.intersectsNode(anchor)
        )
  }
  const openLink = (link?: HTMLAnchorElement) => {
    if (!options.enabled() || !options.canEdit()) return
    remember()
    if (selectionContext().protectedText) return
    returnFocus =
      document.activeElement instanceof HTMLElement
        ? document.activeElement
        : options.root()
    editedLink = link ?? selectedLink()
    if (editedLink) {
      savedRange = document.createRange()
      savedRange.selectNode(editedLink)
    }
    const container = document.createElement("div")
    if (editedLink) container.innerHTML = editedLink.innerHTML
    else if (savedRange) container.append(savedRange.cloneContents())
    originalLabel = container.textContent ?? ""
    selectedHTML = renderSafeStyledHtml(container.innerHTML)
    setLinkText(originalLabel)
    setLinkURL(editedLink?.getAttribute("href") ?? "")
    setEditingLink(!!editedLink)
    setLinkError(false)
    setPanel("link")
  }
  const applyLink = () => {
    const href = linkURL().trim()
    if (!href || !isSafeLinkHref(href)) {
      setLinkError(true)
      return
    }
    const label = linkText() || href
    const html =
      label === originalLabel && selectedHTML
        ? selectedHTML
        : escapeEditorHTML(label)
    setPanel(null)
    run(
      "insertHTML",
      `<a href="${escapeEditorHTML(href)}" target="_blank" rel="noopener noreferrer">${html}</a>`
    )
  }
  const removeLink = () => {
    if (!editedLink) return
    setPanel(null)
    run("insertHTML", editedLink.innerHTML)
  }
  const openTable = () => {
    if (!options.enabled() || !options.canEdit()) return
    remember()
    if (selectionContext().protectedBlock) return
    returnFocus =
      document.activeElement instanceof HTMLElement
        ? document.activeElement
        : options.root()
    setPanel("table")
  }
  const insertTable = (rows: number, columns: number) => {
    const html = editorTableHTML(rows, columns)
    if (!html) return
    setPanel(null)
    run("insertHTML", html)
  }
  createEffect(options.enabled, (enabled) => {
    if (!enabled) return
    document.addEventListener("selectionchange", refresh)
    refresh()
    return () => document.removeEventListener("selectionchange", refresh)
  })
  createEffect(
    () => options.enabled() && options.canEdit(),
    (canEdit) => {
      if (!canEdit) setPanel(null)
    }
  )
  return {
    state,
    refresh,
    refreshContent: () => {
      updateWordCount()
      refresh()
    },
    run,
    remember,
    reset: () => {
      savedRange = undefined
      setPanel(null)
    },
    panel,
    closePanel,
    openLink,
    linkURL,
    setLinkURL,
    linkText,
    setLinkText,
    linkError,
    editingLink,
    applyLink,
    removeLink,
    openTable,
    insertTable,
    zoom,
    setZoom,
    wordCount,
  }
}

export type MarkdownEditorTools = ReturnType<typeof createMarkdownEditorTools>
