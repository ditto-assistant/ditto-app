import { Extension } from "@tiptap/core"
import type { EditorView } from "@tiptap/pm/view"
import { Plugin, PluginKey } from "@tiptap/pm/state"
import { Decoration, DecorationSet } from "@tiptap/pm/view"

export interface DocumentPageBlock {
  pos: number
  top: number
  height: number
  /** Measured text-line starts for blocks that are taller than a page. */
  splitPoints?: Omit<DocumentPageBlock, "splitPoints">[]
}

export interface DocumentPageBreak {
  pos: number
  fillHeight: number
  gapHeight: number
}

export function removePriorPageBreakSpace(
  points: Omit<DocumentPageBlock, "splitPoints">[],
  blockPos: number,
  breaks: DocumentPageBreak[]
): Omit<DocumentPageBlock, "splitPoints">[] {
  return points.map((point) => ({
    ...point,
    top:
      point.top -
      breaks
        .filter((pageBreak) => pageBreak.pos > blockPos && pageBreak.pos < point.pos)
        .reduce(
          (total, pageBreak) => total + pageBreak.fillHeight + pageBreak.gapHeight,
          0
        ),
  }))
}

interface DocumentPaginationState {
  breaks: DocumentPageBreak[]
  decorations: DecorationSet
}

const documentPaginationKey = new PluginKey<DocumentPaginationState>(
  "documentPagination"
)
const pageGap = 28

/** Keep each block intact when it fits on a page; move it when it would split. */
export function calculateDocumentPageBreaks(
  blocks: DocumentPageBlock[],
  pageContentHeight: number,
  gapHeight = pageGap
): DocumentPageBreak[] {
  if (!Number.isFinite(pageContentHeight) || pageContentHeight <= 0) return []

  const breaks: DocumentPageBreak[] = []
  for (const block of blocks) {
    const candidates =
      block.height > pageContentHeight ? (block.splitPoints ?? []) : [block]
    for (const candidate of candidates) {
      if (
        candidate.pos <= 0 ||
        !Number.isFinite(candidate.top) ||
        !Number.isFinite(candidate.height) ||
        candidate.height <= 0 ||
        candidate.height > pageContentHeight
      )
        continue

      const top = Math.max(0, candidate.top)
      const offset = top % pageContentHeight
      const remaining = pageContentHeight - offset
      // Even when a block or line starts exactly at a page boundary, add the
      // visible inter-page gap. Without it, adjacent pages merge into one sheet.
      if (top > 1 && offset <= 1) {
        breaks.push({ pos: candidate.pos, fillHeight: 0, gapHeight })
      } else if (offset > 1 && candidate.height > remaining + 1) {
        breaks.push({
          pos: candidate.pos,
          fillHeight: remaining,
          gapHeight,
        })
      }
    }
  }
  return breaks
}

const measureTextLineStarts = (
  view: EditorView,
  block: HTMLElement,
  rootRect: DOMRect,
  zoom: number,
  borderTop: number,
  paddingTop: number,
  previousSpacerHeight: number,
  blockPos: number,
  existingBreaks: DocumentPageBreak[]
): Omit<DocumentPageBlock, "splitPoints">[] => {
  const doc = block.ownerDocument
  const win = doc.defaultView
  if (!win) return []

  const fragments: DOMRect[] = []
  const walker = doc.createTreeWalker(block, win.NodeFilter.SHOW_TEXT)
  let node: Node | null
  while ((node = walker.nextNode())) {
    if (!node.textContent?.trim()) continue
    const range = doc.createRange()
    range.selectNodeContents(node)
    fragments.push(...Array.from(range.getClientRects()))
  }

  const lines: DOMRect[] = []
  for (const fragment of fragments.sort(
    (a, b) => a.top - b.top || a.left - b.left
  )) {
    if (fragment.width <= 0 || fragment.height <= 0) continue
    const sameLine = lines.find((line) => Math.abs(line.top - fragment.top) < 1)
    if (!sameLine) lines.push(fragment)
    else if (fragment.left < sameLine.left)
      lines[lines.indexOf(sameLine)] = fragment
  }

  const points: Omit<DocumentPageBlock, "splitPoints">[] = []
  for (const line of lines) {
    const hit = view.posAtCoords({
      left: line.left + Math.min(1, line.width / 2),
      top: line.top + line.height / 2,
    })
    if (!hit || hit.pos <= 0) continue
    points.push({
      pos: hit.pos,
      top:
        (line.top - rootRect.top) / Math.max(zoom, 0.01) -
        borderTop -
        paddingTop -
        previousSpacerHeight,
      height: line.height / Math.max(zoom, 0.01),
    })
  }
  return removePriorPageBreakSpace(points, blockPos, existingBreaks)
}

const sameBreaks = (a: DocumentPageBreak[], b: DocumentPageBreak[]) =>
  a.length === b.length &&
  a.every(
    (item, index) =>
      item.pos === b[index]?.pos &&
      Math.abs(item.fillHeight - (b[index]?.fillHeight ?? 0)) < 1 &&
      Math.abs(item.gapHeight - (b[index]?.gapHeight ?? 0)) < 1
  )

const readPageBreaks = (view: EditorView): DocumentPageBreak[] => {
  const root = view.dom as HTMLElement
  if (root.closest(".v2-doc-wide")) return []

  const win = root.ownerDocument.defaultView
  if (!win) return []

  const rootRect = root.getBoundingClientRect()
  const style = win.getComputedStyle(root)
  const zoomValue = Number.parseFloat(style.getPropertyValue("zoom"))
  const zoom = Number.isFinite(zoomValue)
    ? zoomValue > 10
      ? zoomValue / 100
      : zoomValue
    : 1
  const width = rootRect.width / Math.max(zoom, 0.01)
  if (width < 280) return []

  const borderTop = Number.parseFloat(style.borderTopWidth) || 0
  const borderBottom = Number.parseFloat(style.borderBottomWidth) || 0
  const paddingTop = Number.parseFloat(style.paddingTop) || 0
  const paddingBottom = Number.parseFloat(style.paddingBottom) || 0
  const pageHeight = (width * 22) / 17
  const contentHeight =
    pageHeight - borderTop - borderBottom - paddingTop - paddingBottom
  if (contentHeight <= 0) return []

  const existing = documentPaginationKey.getState(view.state)?.breaks ?? []
  const documentBlockPositions: number[] = []
  view.state.doc.forEach((_node, position) =>
    documentBlockPositions.push(position)
  )
  const blocks = Array.from(root.children).filter(
    (element): element is HTMLElement =>
      element instanceof HTMLElement &&
      !element.hasAttribute("data-document-page-break")
  )
  const metrics: DocumentPageBlock[] = []
  for (const [index, block] of blocks.entries()) {
    const pos = documentBlockPositions[index]
    if (pos === undefined) continue
    const rect = block.getBoundingClientRect()
    const previousSpacerHeight = existing
      .filter((item) => item.pos <= pos)
      .reduce((total, item) => total + item.fillHeight + item.gapHeight, 0)
    const top =
      (rect.top - rootRect.top) / Math.max(zoom, 0.01) -
      borderTop -
      paddingTop -
      previousSpacerHeight
    const metric: DocumentPageBlock = {
      pos,
      top,
      height: rect.height / Math.max(zoom, 0.01),
    }
    if (metric.height > contentHeight)
      metric.splitPoints = measureTextLineStarts(
        view,
        block,
        rootRect,
        zoom,
        borderTop,
        paddingTop,
        previousSpacerHeight,
        pos,
        existing
      )
    metrics.push(metric)
  }
  return calculateDocumentPageBreaks(metrics, contentHeight)
}

const createDecorations = (
  doc: Parameters<typeof DecorationSet.create>[0],
  breaks: DocumentPageBreak[]
) =>
  DecorationSet.create(
    doc,
    breaks.map((pageBreak) =>
      Decoration.widget(
        pageBreak.pos,
        () => {
          const spacer = document.createElement("div")
          spacer.className = "v2-doc-page-break"
          spacer.setAttribute("data-document-page-break", "true")
          spacer.setAttribute("aria-hidden", "true")
          spacer.contentEditable = "false"
          spacer.style.height = `${pageBreak.fillHeight + pageBreak.gapHeight}px`
          spacer.style.setProperty(
            "--doc-page-fill",
            `${pageBreak.fillHeight}px`
          )
          spacer.style.setProperty("--doc-page-gap", `${pageBreak.gapHeight}px`)
          return spacer
        },
        {
          key: `document-page-break-${pageBreak.pos}-${Math.round(pageBreak.fillHeight)}`,
          side: -1,
        }
      )
    )
  )

export const DocumentPagination = Extension.create({
  name: "documentPagination",
  addProseMirrorPlugins() {
    return [
      new Plugin<DocumentPaginationState>({
        key: documentPaginationKey,
        state: {
          init: () => ({ breaks: [], decorations: DecorationSet.empty }),
          apply: (transaction, previous) => {
            const nextBreaks = transaction.getMeta(documentPaginationKey) as
              | DocumentPageBreak[]
              | undefined
            if (nextBreaks)
              return {
                breaks: nextBreaks,
                decorations: createDecorations(transaction.doc, nextBreaks),
              }
            return {
              breaks: previous.breaks,
              decorations: previous.decorations.map(
                transaction.mapping,
                transaction.doc
              ),
            }
          },
        },
        props: {
          decorations: (state) =>
            documentPaginationKey.getState(state)?.decorations ?? null,
        },
        view: (initialView) => {
          const win = initialView.dom.ownerDocument.defaultView
          if (!win) return {}
          let view = initialView
          let frame = 0
          let destroyed = false
          const measure = () => {
            frame = 0
            if (destroyed) return
            const next = readPageBreaks(view)
            const previous =
              documentPaginationKey.getState(view.state)?.breaks ?? []
            if (!sameBreaks(previous, next))
              view.dispatch(view.state.tr.setMeta(documentPaginationKey, next))
          }
          const schedule = () => {
            if (frame || destroyed) return
            frame = win.requestAnimationFrame(measure)
          }
          const resizeObserver =
            typeof win.ResizeObserver === "undefined"
              ? undefined
              : new win.ResizeObserver(schedule)
          resizeObserver?.observe(initialView.dom)
          const shell = initialView.dom.closest<HTMLElement>(".v2-doc-editor")
          if (shell && shell !== initialView.dom) resizeObserver?.observe(shell)
          initialView.dom.addEventListener("load", schedule, true)
          win.addEventListener("resize", schedule)
          schedule()

          return {
            update(nextView) {
              view = nextView
              schedule()
            },
            destroy() {
              destroyed = true
              if (frame) win.cancelAnimationFrame(frame)
              resizeObserver?.disconnect()
              initialView.dom.removeEventListener("load", schedule, true)
              win.removeEventListener("resize", schedule)
            },
          }
        },
      }),
    ]
  },
})
