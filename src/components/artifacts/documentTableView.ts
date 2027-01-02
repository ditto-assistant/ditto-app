import { TableView } from "@tiptap/extension-table"
import { watchSideEdges } from "@/lib/scrollEdges"

/** A table in its own sideways scroller, marked while columns are out of view. */
export class DocumentTableView extends TableView {
  private stop = watchSideEdges(this.dom)

  destroy() {
    this.stop()
  }
}

/** Scroll a table sideways, if `from` to `to` lies in a column out of view. */
export function scrollTableColumnIntoView(
  node: Node,
  from: number,
  to: number
): void {
  const scroller = (
    node instanceof Element ? node : node.parentElement
  )?.closest<HTMLElement>(".tableWrapper")
  if (!scroller?.offsetWidth) return
  const bounds = scroller.getBoundingClientRect()
  // Clear of the faded edges too.
  const edge = Math.min(48, bounds.width / 4)
  if (from >= bounds.left + edge && to <= bounds.right - edge) return
  // Positions include the document's zoom; scroll distances don't.
  const zoom = bounds.width / scroller.offsetWidth
  scroller.scrollLeft += (from - (bounds.left + bounds.right) / 2) / zoom
}
