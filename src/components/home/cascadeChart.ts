import { parse, register, render } from "pele/core"
import xychart from "pele/diagrams/xychart"

register(xychart)

/**
 * Home's Cascade charts, rendered by Pele (Obsidian's Mermaid renderer) as a
 * Mermaid xychart and themed through --pele-* CSS variables.
 *
 * Pele's xychart has lines and bars but no area mark, and the uncertainty band
 * is the point of the chart. So the band is built from Pele's own geometry:
 * the low and high scenarios are drawn as two Pele line series, and their
 * rendered paths are joined into one filled polygon underneath. Coordinates
 * therefore always agree with Pele's axes. The today rule and the end labels
 * are placed the same way, from points Pele has already drawn.
 */

export type Values = readonly (number | undefined)[]

export interface CascadeChartInput {
  /** Accessible name (aria-label / <title>). */
  label: string
  /** Accessible description: the numbers in words. */
  description: string
  categories: readonly string[]
  yMax: number
  /** Recorded facts: solid line. */
  actual: Values
  /** Expected path: dashed line. */
  expected?: Values
  /** Likely range: filled band between low and high. */
  band?: { low: Values; high: Values }
  /** A horizontal reference, drawn as a quiet dashed Pele line. */
  reference?: { value: number; label: string }
  /** Label at the end of the expected line (the central estimate). */
  endLabel?: string
  /** Label at the last recorded point. */
  actualLabel?: string
  /** Label on the today rule (translated by the caller). */
  todayLabel?: string
  width?: number
  height?: number
}

let chartSeq = 0

const ID = {
  actual: "actual",
  expected: "expected",
  low: "band-low",
  high: "band-high",
  reference: "reference",
} as const

type Point = { x: number; y: number }

function pathPoints(d: string | null): Point[] {
  if (!d) return []
  const out: Point[] = []
  for (const m of d.matchAll(/[ML]\s*(-?[\d.]+)\s*,\s*(-?[\d.]+)/g))
    out.push({ x: Number(m[1]), y: Number(m[2]) })
  return out
}

const round = (v: number) => Math.round(v * 100) / 100

/**
 * Mermaid source for the chart. Placeholders are zero; gaps are applied to
 * the parsed model (Pele's model accepts undefined points, its grammar does
 * not), so text and model always describe the same series.
 */
export function cascadeMermaid(input: CascadeChartInput): {
  source: string
  series: { id: string; values: Values }[]
} {
  const series: { id: string; values: Values }[] = []
  // Drawing order: band edges first so the actual line sits on top.
  if (input.band) {
    series.push({ id: ID.low, values: input.band.low })
    series.push({ id: ID.high, values: input.band.high })
  }
  if (input.reference)
    series.push({
      id: ID.reference,
      values: input.categories.map(() => input.reference!.value),
    })
  if (input.expected) series.push({ id: ID.expected, values: input.expected })
  series.push({ id: ID.actual, values: input.actual })
  const num = (v: number | undefined) =>
    v === undefined || !Number.isFinite(v) ? 0 : round(Math.max(0, v))
  const yMax = Math.max(1, round(input.yMax))
  const source = [
    "---",
    "config:",
    "  xyChart:",
    `    width: ${input.width ?? 360}`,
    `    height: ${input.height ?? 170}`,
    "    showLegend: false",
    "---",
    "xychart",
    `  x-axis [${input.categories.map((c) => JSON.stringify(c)).join(", ")}]`,
    `  y-axis 0 --> ${yMax}`,
    ...series.map(
      (s) =>
        `  line ${JSON.stringify(s.id)} [${input.categories.map((_, i) => num(s.values[i])).join(", ")}]`
    ),
  ].join("\n")
  return { source, series }
}

const SVG_NS = "http://www.w3.org/2000/svg"

function el(doc: Document, name: string, attrs: Record<string, string>) {
  const node = doc.createElementNS(SVG_NS, name)
  for (const [k, v] of Object.entries(attrs)) node.setAttribute(k, v)
  return node
}

/** Renders the chart to an SVG string. Throws only on a Pele error. */
export function renderCascadeChart(input: CascadeChartInput): string {
  const { source, series } = cascadeMermaid(input)
  const model = parse(source) as unknown as {
    plots: { title: string; data: [string, number | undefined][] }[]
  }
  for (const plot of model.plots) {
    const values = series.find((s) => s.id === plot.title)?.values
    if (!values) continue
    plot.data.forEach((point, i) => {
      const v = values[i]
      if (v === undefined || !Number.isFinite(v)) point[1] = undefined
    })
  }
  const { svg } = render(model as never)
  const doc = new DOMParser().parseFromString(svg, "image/svg+xml")
  const root = doc.documentElement
  root.classList.add("cascade-chart")
  root.setAttribute("role", "img")
  root.setAttribute("aria-label", input.label)
  root.removeAttribute("aria-roledescription")
  const title = el(doc, "title", {})
  title.textContent = input.label
  // aria-label names the image; the description must be a <desc> referenced
  // by aria-describedby or assistive technology never reads it.
  const descId = `cascade-desc-${++chartSeq}`
  const desc = el(doc, "desc", { id: descId })
  desc.textContent = input.description
  root.insertBefore(desc, root.firstChild)
  root.insertBefore(title, root.firstChild)
  root.setAttribute("aria-describedby", descId)

  const group = (id: string) =>
    root.querySelector(`g.pele-series[data-id="${id}"]`)
  const edge = (id: string) =>
    group(id)?.querySelector("path")?.getAttribute("d") ?? null
  const points = (id: string) => pathPoints(edge(id))
  // A gap splits Pele's path into several runs (one "M" each). A polygon
  // over flattened runs would bridge the gap, so draw no band then and keep
  // the edges as lines.
  const runs = (d: string | null) => (d?.match(/M/gi) ?? []).length

  // Band: high edge left→right, then low edge right→left.
  const high = points(ID.high)
  const low = points(ID.low)
  const banded =
    high.length > 1 &&
    low.length === high.length &&
    runs(edge(ID.high)) === 1 &&
    runs(edge(ID.low)) === 1
  if (banded) {
    const ring = [...high, ...low.slice().reverse()]
    const band = el(doc, "path", {
      class: "cascade-band",
      d: `M${ring.map((p) => `${p.x},${p.y}`).join("L")}Z`,
      fill: "var(--cascade-accent, var(--pele-accent, currentColor))",
      "fill-opacity": "0.16",
      stroke: "none",
    })
    const plot = root.querySelector("g.pele-plot")
    plot?.insertBefore(band, plot.firstChild)
  }
  if (banded) for (const id of [ID.low, ID.high]) group(id)?.remove()

  // Markers belong to the facts only; the projection is a line, not dots.
  // Styling is set as attributes (no component stylesheet): expected is a
  // dashed accent line, the reference a thin dashed muted rule.
  for (const id of [ID.expected, ID.reference, ID.low, ID.high])
    group(id)
      ?.querySelectorAll("circle")
      .forEach((c) => c.remove())
  const stroke = (id: string, attrs: Record<string, string>) => {
    const path = group(id)?.querySelector("path")
    if (path)
      for (const [k, v] of Object.entries(attrs)) path.setAttribute(k, v)
  }
  // Colours are bound per series, not by Pele's series index, so adding or
  // dropping an optional series never recolours the facts.
  const accent = "var(--cascade-accent, var(--pele-accent, currentColor))"
  const muted = "var(--pele-muted, currentColor)"
  stroke(ID.actual, { stroke: accent, "stroke-width": "2.5" })
  group(ID.actual)?.setAttribute("fill", accent)
  stroke(ID.expected, {
    stroke: accent,
    "stroke-dasharray": "4 4",
    "stroke-width": "2",
  })
  // Band edges survive only when a gap prevents the fill: thin muted
  // dashed bounds, never markers.
  for (const id of [ID.low, ID.high])
    stroke(id, { stroke: muted, "stroke-dasharray": "2 3", "stroke-width": "1" })
  stroke(ID.reference, {
    stroke: muted,
    "stroke-dasharray": "2 4",
    "stroke-width": "1",
  })

  // Today rule at the last recorded point, spanning the plot.
  const axis = root.querySelector("path.pele-axis")?.getAttribute("d") ?? ""
  const width = Number(root.getAttribute("width") ?? input.width ?? 360)
  // Labels near either edge anchor inward so they are never clipped.
  const anchorFor = (x: number, room: number) =>
    x > width - room ? "end" : x < room ? "start" : "middle"
  const frame = axis.match(/M\s*(-?[\d.]+),(-?[\d.]+)V(-?[\d.]+)/)
  const actual = points(ID.actual)
  const last = actual.at(-1)
  if (frame && last) {
    const top = Number(frame[2])
    const bottom = Number(frame[3])
    root.appendChild(
      el(doc, "path", {
        class: "cascade-today",
        d: `M${last.x},${top}V${bottom}`,
        stroke: "var(--pele-muted, currentColor)",
        "stroke-opacity": "0.5",
        "stroke-width": "1",
      })
    )
    const today = el(doc, "text", {
      class: "cascade-today-label",
      x: String(last.x),
      y: String(top - 4),
      "text-anchor": anchorFor(last.x, 30),
      "font-size": "11",
      fill: "var(--pele-muted, currentColor)",
    })
    today.textContent = input.todayLabel ?? "today"
    root.appendChild(today)
  }
  const label = (text: string, at: Point | undefined, cls: string) => {
    if (!text || !at) return
    const anchor = anchorFor(at.x, 70)
    const node = el(doc, "text", {
      class: cls,
      x: String(at.x),
      y: String(Math.max(12, at.y - 8)),
      "text-anchor": anchor,
      "font-size": "12",
      "font-weight": "600",
      fill: "var(--pele-fg, currentColor)",
    })
    node.textContent = text
    root.appendChild(node)
  }
  label(input.actualLabel ?? "", last, "cascade-label cascade-label-actual")
  // The end label names the central estimate, so it sits on the expected
  // line, not on the top of the band.
  const expectedEnd = points(ID.expected).at(-1)
  const end = expectedEnd ?? high.at(-1)
  label(input.endLabel ?? "", end, "cascade-label cascade-label-end")
  const ref = points(ID.reference)
  if (input.reference && ref.length) {
    const first = ref[0]
    const node = el(doc, "text", {
      class: "cascade-label cascade-label-reference",
      x: String(first.x),
      y: String(first.y - 5),
      "text-anchor": "start",
      "font-size": "11",
      fill: "var(--pele-muted, currentColor)",
    })
    node.textContent = input.reference.label
    root.appendChild(node)
  }
  return new XMLSerializer().serializeToString(root)
}
