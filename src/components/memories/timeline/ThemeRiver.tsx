import { Component, For, Show } from "solid-js"
import {
  bandPath,
  formatMonth,
  linearScale,
  monthTicks,
  type Point,
} from "./scales"

export interface RiverSeries {
  id: number
  label: string
  color: string
  /** One value per month, index-aligned with `months`. */
  values: number[]
}

interface ThemeRiverProps {
  months: string[]
  series: RiverSeries[]
  height?: number
  /** Highlighted month range [startIdx, endIdx], or null for the whole axis. */
  brush?: [number, number] | null
}

const PAD_X = 8
const AXIS_H = 18

/**
 * Stacked memory volume per month, one band per theme, on a centred baseline
 * (a ThemeRiver). Answers "what was this period about" at a glance; it
 * deliberately cannot answer anything about an individual subject — that's what
 * the lifelines below it are for.
 */
export const ThemeRiver: Component<ThemeRiverProps> = (props) => {
  const height = () => props.height ?? 150
  const plotH = () => height() - AXIS_H
  const width = 1000

  const totals = () =>
    props.months.map((_, i) =>
      props.series.reduce((sum, s) => sum + (s.values[i] ?? 0), 0)
    )
  const peak = () => Math.max(1, ...totals())
  const x = () =>
    linearScale(0, Math.max(1, props.months.length - 1), PAD_X, width - PAD_X)

  // Stack from a centred baseline, returning each band's top/bottom edges.
  const bands = () => {
    const scaleX = x()
    const sy = (plotH() - 16) / peak()
    const mid = plotH() / 2
    const acc = totals().map((t) => mid - (t * sy) / 2)
    return props.series.map((s) => {
      const top: Point[] = []
      const bottom: Point[] = []
      let thickest = 0
      let thickestIdx = 0
      props.months.forEach((_, i) => {
        const v = s.values[i] ?? 0
        const h = v * sy
        top.push([scaleX(i), acc[i]])
        bottom.push([scaleX(i), acc[i] + h])
        if (v > thickest) {
          thickest = v
          thickestIdx = i
        }
        acc[i] += h
      })
      const total = s.values.reduce((a, b) => a + b, 0)
      return { series: s, top, bottom, thickest, thickestIdx, total, sy }
    })
  }

  const ticks = () => monthTicks(props.months.length)

  return (
    <svg
      viewBox={`0 0 ${width} ${height()}`}
      preserveAspectRatio="xMidYMid meet"
      class="block h-auto w-full"
      role="img"
      aria-label={`Memories per month across ${props.series.length} themes over ${props.months.length} months`}
    >
      <Show when={props.brush}>
        {(b) => (
          <rect
            x={x()(b()[0])}
            y={0}
            width={Math.max(2, x()(b()[1]) - x()(b()[0]))}
            height={plotH()}
            class="fill-primary/10"
          />
        )}
      </Show>

      <For each={bands()}>
        {(band) => {
          const d = () => bandPath(band.top, band.bottom)
          return (
            <g>
              {/* 2px surface-coloured stroke is the gap between stacked fills —
                  a border drawn around marks would read as an outline instead. */}
              <path
                d={d()}
                fill={band.series.color}
                fill-opacity="0.85"
                stroke="var(--background)"
                stroke-width="2"
                stroke-linejoin="round"
              >
                <title>
                  {band.series.label} · {band.total}{" "}
                  {band.total === 1 ? "memory" : "memories"}
                </title>
              </path>
              {/* Direct label at the band's thickest month. With four-plus
                  themes colour alone is below the legibility gate, so these
                  labels are load-bearing, not decoration. */}
              <Show when={band.thickest * band.sy > 15}>
                <text
                  x={x()(band.thickestIdx)}
                  y={
                    (band.top[band.thickestIdx][1] +
                      band.bottom[band.thickestIdx][1]) /
                      2 +
                    4
                  }
                  text-anchor="middle"
                  class="pointer-events-none text-[11px] font-semibold"
                  fill="var(--background)"
                  stroke={band.series.color}
                  stroke-width="3"
                  paint-order="stroke"
                >
                  {band.series.label}
                </text>
              </Show>
            </g>
          )
        }}
      </For>

      <line
        x1={PAD_X}
        y1={plotH()}
        x2={width - PAD_X}
        y2={plotH()}
        class="stroke-border"
        stroke-width="1"
      />
      <For each={ticks()}>
        {(i) => (
          <text
            x={x()(i)}
            y={plotH() + 14}
            text-anchor={
              i === 0
                ? "start"
                : i === props.months.length - 1
                  ? "end"
                  : "middle"
            }
            class="fill-muted-foreground font-mono text-[10px]"
          >
            {formatMonth(props.months[i])}
          </text>
        )}
      </For>
    </svg>
  )
}
