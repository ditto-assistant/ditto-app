import { Component, For, Show } from "solid-js"
import type { SubjectTimelineLane } from "@/api/subjectTimeline"
import { formatMonth, linearScale, monthTicks } from "./scales"
import type { LaneGroup } from "./SubjectLifelines"

interface SubjectMatrixProps {
  months: string[]
  groups: LaneGroup[]
  peak: number
  onSelect?: (lane: SubjectTimelineLane) => void
}

const WIDTH = 1000
const GUTTER = 176
const ROW_H = 18
const GROUP_GAP = 9
const GROUP_LABEL_H = 13
const AXIS_H = 22

/**
 * Subject × month heatmap — the dense, precise view.
 *
 * Magnitude uses ONE sequential ramp (light → dark in a single hue), never a
 * per-theme hue ramp: colouring cells by theme AND darkness would double-encode
 * two variables into one channel. Theme identity lives in the left rail and the
 * group header instead, which leaves the fill free to mean exactly one thing.
 */
export const SubjectMatrix: Component<SubjectMatrixProps> = (props) => {
  // Six steps of one hue. Step 0 is reserved for "no memories" so an empty cell
  // reads as absence rather than as a very small value.
  const RAMP = [
    "var(--timeline-seq-0)",
    "var(--timeline-seq-1)",
    "var(--timeline-seq-2)",
    "var(--timeline-seq-3)",
    "var(--timeline-seq-4)",
    "var(--timeline-seq-5)",
  ]

  const cellW = () => (WIDTH - 20 - GUTTER) / Math.max(1, props.months.length)
  const x = () =>
    linearScale(0, Math.max(1, props.months.length - 1), GUTTER, WIDTH - 20)

  const bin = (n: number) => {
    if (n <= 0) return 0
    return Math.min(
      RAMP.length - 1,
      1 + Math.floor((n / props.peak) * (RAMP.length - 1.01))
    )
  }

  const layout = () => {
    let y = 12
    const rows: Array<{
      kind: "group" | "lane"
      y: number
      group: LaneGroup
      lane?: SubjectTimelineLane
      groupStart?: number
      groupEnd?: number
    }> = []
    props.groups.forEach((group, gi) => {
      if (gi > 0) y += GROUP_GAP
      rows.push({ kind: "group", y, group })
      y += GROUP_LABEL_H
      const start = y
      for (const lane of group.lanes) {
        rows.push({ kind: "lane", y, group, lane })
        y += ROW_H + 1
      }
      rows.push({ kind: "group", y: 0, group, groupStart: start, groupEnd: y })
    })
    return { rows, height: y + AXIS_H }
  }

  const ticks = () => monthTicks(props.months.length)

  return (
    <svg
      viewBox={`0 0 ${WIDTH} ${layout().height}`}
      preserveAspectRatio="xMidYMid meet"
      class="block h-auto w-full"
      role="img"
      aria-label={`Heatmap of memory volume for ${props.groups.reduce((n, g) => n + g.lanes.length, 0)} subjects across ${props.months.length} months`}
    >
      <For each={layout().rows}>
        {(row) => (
          <Show
            when={row.kind === "lane" && row.lane}
            fallback={
              <Show
                when={row.groupStart !== undefined}
                fallback={
                  <text
                    x={GUTTER - 10}
                    y={row.y + 8}
                    text-anchor="end"
                    class="font-mono text-[9.5px] uppercase tracking-[0.13em]"
                    fill={row.group.color}
                  >
                    {row.group.label}
                  </text>
                }
              >
                {/* Theme rail: identity without spending the fill channel. */}
                <rect
                  x={GUTTER - 5}
                  y={row.groupStart}
                  width={2.5}
                  height={Math.max(
                    0,
                    (row.groupEnd ?? 0) - (row.groupStart ?? 0) - 1
                  )}
                  rx={1.25}
                  fill={row.group.color}
                />
              </Show>
            }
          >
            {(lane) => (
              <g
                class="cursor-pointer"
                onClick={() => props.onSelect?.(lane())}
                role="button"
                tabindex="0"
                onKeyDown={(e) => {
                  if (e.key === "Enter" || e.key === " ") {
                    e.preventDefault()
                    props.onSelect?.(lane())
                  }
                }}
                aria-label={`${lane().title}, ${lane().pairCount} memories`}
              >
                <text
                  x={GUTTER - 10}
                  y={row.y + ROW_H - 5}
                  text-anchor="end"
                  class="fill-foreground text-[11.5px]"
                >
                  {lane().title}
                </text>
                <For each={props.months}>
                  {(month, i) => {
                    const n = () =>
                      lane().buckets.find((b) => b.m === i())?.n ?? 0
                    return (
                      <rect
                        x={GUTTER + i() * cellW() + 1}
                        y={row.y}
                        width={Math.max(1, cellW() - 2)}
                        height={ROW_H - 2}
                        rx={2}
                        fill={RAMP[bin(n())]}
                      >
                        <title>
                          {lane().title} — {formatMonth(month)} — {n()}{" "}
                          {n() === 1 ? "memory" : "memories"}
                        </title>
                      </rect>
                    )
                  }}
                </For>
              </g>
            )}
          </Show>
        )}
      </For>

      <For each={ticks()}>
        {(i) => (
          <text
            x={x()(i)}
            y={layout().height - 4}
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
