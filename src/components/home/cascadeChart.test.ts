import { describe, expect, it } from "vitest"
import { cascadeMermaid, renderCascadeChart } from "./cascadeChart"

const cats = Array.from({ length: 30 }, (_, i) => String(i + 1))
const today = 4
const actual = cats.map((_, i) => (i <= today ? 2 * (i + 1) : undefined))
const from = (rate: number) =>
  cats.map((_, i) => (i >= today ? 10 + rate * (i - today) : undefined))

const input = {
  label: "Credits this month",
  description: "Used $10 so far",
  categories: cats,
  yMax: 100,
  actual,
  expected: from(2),
  band: { low: from(1), high: from(3) },
  reference: { value: 60, label: "Oct" },
  endLabel: "$36–$88",
  actualLabel: "$10",
  todayLabel: "today",
}

const parse = (svg: string) =>
  new DOMParser().parseFromString(svg, "image/svg+xml").documentElement

describe("cascadeChart (Pele)", () => {
  it("emits a Mermaid xychart with every series and no legend", () => {
    const { source, series } = cascadeMermaid(input)
    expect(source).toMatch(/^---\n[\s\S]*showLegend: false[\s\S]*\nxychart\n/)
    expect(source).toContain("y-axis 0 --> 100")
    expect(series.map((s) => s.id)).toEqual([
      "band-low",
      "band-high",
      "reference",
      "expected",
      "actual",
    ])
  })

  it("draws the band from Pele's own low/high geometry and leaves gaps as gaps", () => {
    const root = parse(renderCascadeChart(input))
    const band = root.querySelector("path.cascade-band")
    expect(band).not.toBeNull()
    const d = band!.getAttribute("d")!
    // 26 projected days on each edge, closed.
    expect(d.match(/[ML]/g)).toHaveLength(52)
    expect(d.endsWith("Z")).toBe(true)
    expect(d).not.toMatch(/NaN|undefined/)
    // Band edges are replaced by the fill; facts keep their own lines.
    expect(root.querySelector('[data-id="band-low"]')).toBeNull()
    expect(root.querySelector('[data-id="band-high"]')).toBeNull()
    const actualPath = root
      .querySelector('[data-id="actual"] path')!
      .getAttribute("d")!
    expect(actualPath.match(/[ML]/g)).toHaveLength(today + 1)
    // Projection is dashed and starts where the facts end.
    const expected = root.querySelector('[data-id="expected"] path')!
    expect(expected.getAttribute("stroke-dasharray")).toBe("4 4")
    const lastActual = actualPath.match(/(-?[\d.]+),(-?[\d.]+)$/)!
    expect(
      expected
        .getAttribute("d")!
        .startsWith(`M${lastActual[1]},${lastActual[2]}`)
    ).toBe(true)
    expect(d.startsWith(`M${lastActual[1]},`)).toBe(true)
  })

  it("adds a today rule, end labels, and an accessible name", () => {
    const root = parse(renderCascadeChart(input))
    expect(root.getAttribute("role")).toBe("img")
    expect(root.getAttribute("aria-label")).toBe("Credits this month")
    const descId = root.getAttribute("aria-describedby")!
    expect(root.querySelector(`desc[id="${descId}"]`)?.textContent).toBe(
      "Used $10 so far"
    )
    expect(root.querySelector("path.cascade-today")).not.toBeNull()
    const texts = [...root.querySelectorAll("text")].map((t) => t.textContent)
    expect(texts).toEqual(
      expect.arrayContaining(["today", "$10", "$36–$88", "Oct"])
    )
    expect(root.querySelector(".pele-legend")).toBeNull()
  })

  it("has no band or projection when there is no range or future", () => {
    const root = parse(
      renderCascadeChart({
        ...input,
        band: undefined,
        expected: undefined,
        reference: undefined,
      })
    )
    expect(root.querySelector("path.cascade-band")).toBeNull()
    expect(root.querySelector('[data-id="expected"]')).toBeNull()
  })

  it("never bridges a gap inside the band; keeps the edges as lines", () => {
    const gap = (v: (number | undefined)[]) =>
      v.map((x, i) => (i === 15 ? undefined : x))
    const root = parse(
      renderCascadeChart({
        ...input,
        band: { low: gap(from(1)), high: gap(from(3)) },
      })
    )
    expect(root.querySelector("path.cascade-band")).toBeNull()
    for (const id of ["band-low", "band-high"]) {
      const edge = root.querySelector(`[data-id="${id}"]`)!
      expect(edge.querySelectorAll("circle")).toHaveLength(0)
      expect(edge.querySelector("path")!.getAttribute("stroke-dasharray")).toBe(
        "2 3"
      )
    }
  })

  it("anchors the today label inward on the last day of the month", () => {
    const full = cats.map((_, i) => 2 * (i + 1))
    const root = parse(
      renderCascadeChart({
        ...input,
        actual: full,
        expected: undefined,
        band: undefined,
      })
    )
    const today = root.querySelector("text.cascade-today-label")!
    expect(today.getAttribute("text-anchor")).toBe("end")
  })
})
