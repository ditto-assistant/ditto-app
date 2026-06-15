import { type Component, createMemo, For, Show } from "solid-js"
import { Grid3x3 } from "lucide-solid"
import type { KGGraph } from "@/api/kg"

interface SubjectMatrixViewProps {
  data: KGGraph
  // The subject to center the neighborhood on; falls back to the top hub.
  focusId: string | undefined
  onSelectSubject: (id: string, title: string) => void
}

const MAX_NEIGHBORS = 16

interface Cell {
  semantic: number
  cooccur: number
}

// A focused detail lens: an N×N heatmap of one subject's neighborhood. The
// upper triangle encodes semantic similarity, the lower triangle co-occurrence,
// so both relationship types are legible at once without any edge crossings —
// the one task a node-link map is worst at (reading exact connection strength).
const SubjectMatrixView: Component<SubjectMatrixViewProps> = (props) => {
  const titleOf = createMemo(() => {
    const m = new Map<string, string>()
    for (const n of props.data.nodes) m.set(n.id, n.title)
    return m
  })

  // Degree (rendered connections) per node, to pick a fallback focus hub.
  const degree = createMemo(() => {
    const d = new Map<string, number>()
    for (const e of props.data.edges) {
      d.set(e.src, (d.get(e.src) ?? 0) + 1)
      d.set(e.dst, (d.get(e.dst) ?? 0) + 1)
    }
    return d
  })

  const focusId = createMemo(() => {
    if (props.focusId && titleOf().has(props.focusId)) return props.focusId
    let best: string | undefined
    let bestDeg = -1
    for (const [id, deg] of degree()) {
      if (deg > bestDeg) {
        bestDeg = deg
        best = id
      }
    }
    return best ?? props.data.nodes[0]?.id
  })

  // Ordered subject set: focus first, then its strongest-linked neighbors.
  const order = createMemo(() => {
    const focus = focusId()
    if (!focus) return [] as string[]
    const best = new Map<string, number>()
    for (const e of props.data.edges) {
      if (e.src === focus)
        best.set(e.dst, Math.max(best.get(e.dst) ?? 0, e.weight))
      else if (e.dst === focus)
        best.set(e.src, Math.max(best.get(e.src) ?? 0, e.weight))
    }
    const neighbors = [...best.entries()]
      .sort((a, b) => b[1] - a[1])
      .slice(0, MAX_NEIGHBORS)
      .map(([id]) => id)
    return [focus, ...neighbors]
  })

  // Pairwise weights among the ordered set, plus per-type maxima for scaling.
  const matrix = createMemo(() => {
    const ids = order()
    const index = new Map(ids.map((id, i) => [id, i]))
    const cells = new Map<string, Cell>()
    let maxSem = 0
    let maxCo = 0
    const key = (a: number, b: number) => `${Math.min(a, b)}-${Math.max(a, b)}`
    for (const e of props.data.edges) {
      const a = index.get(e.src)
      const b = index.get(e.dst)
      if (a === undefined || b === undefined || a === b) continue
      const k = key(a, b)
      const cell = cells.get(k) ?? { semantic: 0, cooccur: 0 }
      if (e.type === "semantic") {
        cell.semantic = Math.max(cell.semantic, e.weight)
        maxSem = Math.max(maxSem, cell.semantic)
      } else {
        cell.cooccur = Math.max(cell.cooccur, e.weight)
        maxCo = Math.max(maxCo, cell.cooccur)
      }
      cells.set(k, cell)
    }
    return { ids, cells, maxSem, maxCo, key }
  })

  const cellColor = (row: number, col: number): string => {
    if (row === col) return "transparent"
    const { cells, maxSem, maxCo, key } = matrix()
    const cell = cells.get(key(row, col))
    if (!cell) return "transparent"
    // Upper triangle (col > row) = semantic similarity; lower = co-occurrence.
    if (col > row) {
      if (cell.semantic <= 0) return "transparent"
      const a = 0.12 + 0.78 * (maxSem > 0 ? cell.semantic / maxSem : 0)
      return `rgba(99,102,241,${a.toFixed(2)})`
    }
    if (cell.cooccur <= 0) return "transparent"
    const a = 0.12 + 0.78 * (maxCo > 0 ? cell.cooccur / maxCo : 0)
    return `rgba(148,163,184,${a.toFixed(2)})`
  }

  const cellTitle = (row: number, col: number): string => {
    const { ids, cells, key } = matrix()
    if (row === col) return titleOf().get(ids[row]) ?? ""
    const a = titleOf().get(ids[row]) ?? ""
    const b = titleOf().get(ids[col]) ?? ""
    const cell = cells.get(key(row, col))
    const w = col > row ? (cell?.semantic ?? 0) : (cell?.cooccur ?? 0)
    const kind = col > row ? "similar" : "shared"
    return `${a} ↔ ${b}: ${kind} ${w.toFixed(2)}`
  }

  return (
    <Show
      when={order().length > 1}
      fallback={
        <div class="flex h-full flex-col items-center justify-center gap-3 p-6 text-center">
          <Grid3x3 class="h-10 w-10 text-primary/60" />
          <p class="max-w-sm text-sm text-muted-foreground">
            Pick a subject with connections to see its neighborhood as a grid.
          </p>
        </div>
      }
    >
      <div class="h-full overflow-auto p-4">
        <div class="mb-3 flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-muted-foreground">
          <span>
            Neighborhood of{" "}
            <span class="font-semibold text-foreground">
              {titleOf().get(order()[0])}
            </span>
          </span>
          <span class="flex items-center gap-1.5">
            <span
              class="inline-block h-2.5 w-2.5 rounded-sm"
              style={{ "background-color": "rgba(99,102,241,0.85)" }}
            />
            Upper · similar meaning
          </span>
          <span class="flex items-center gap-1.5">
            <span
              class="inline-block h-2.5 w-2.5 rounded-sm"
              style={{ "background-color": "rgba(148,163,184,0.85)" }}
            />
            Lower · shared memories
          </span>
        </div>

        <table class="border-separate" style={{ "border-spacing": "2px" }}>
          <thead>
            <tr>
              <th class="sticky left-0 z-10" />
              <For each={order()}>
                {(id) => (
                  <th class="h-28 align-bottom p-0">
                    <button
                      type="button"
                      onClick={() =>
                        props.onSelectSubject(id, titleOf().get(id) ?? "")
                      }
                      class="mx-auto block max-h-28 truncate text-left text-[11px] text-muted-foreground hover:text-foreground focus:outline-none focus:text-foreground"
                      style={{
                        "writing-mode": "vertical-rl",
                        transform: "rotate(180deg)",
                        "max-height": "7rem",
                      }}
                      title={titleOf().get(id)}
                    >
                      {titleOf().get(id)}
                    </button>
                  </th>
                )}
              </For>
            </tr>
          </thead>
          <tbody>
            <For each={order()}>
              {(rowId, row) => (
                <tr>
                  <th
                    scope="row"
                    class="max-w-[10rem] py-0 pr-2 text-right align-middle"
                  >
                    <button
                      type="button"
                      onClick={() =>
                        props.onSelectSubject(rowId, titleOf().get(rowId) ?? "")
                      }
                      class="block max-w-[10rem] truncate text-[11px] text-muted-foreground hover:text-foreground focus:outline-none focus:text-foreground"
                      title={titleOf().get(rowId)}
                    >
                      {titleOf().get(rowId)}
                    </button>
                  </th>
                  <For each={order()}>
                    {(_colId, col) => (
                      <td class="p-0">
                        <div
                          class="h-6 w-6 rounded-sm"
                          classList={{
                            "ring-1 ring-inset ring-border": row() === col(),
                          }}
                          style={{
                            "background-color": cellColor(row(), col()),
                          }}
                          title={cellTitle(row(), col())}
                        />
                      </td>
                    )}
                  </For>
                </tr>
              )}
            </For>
          </tbody>
        </table>
      </div>
    </Show>
  )
}

export default SubjectMatrixView
