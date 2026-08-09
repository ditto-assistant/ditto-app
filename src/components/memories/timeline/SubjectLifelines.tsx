import { Component, For, Show } from "solid-js"
import type { SubjectTimelineLane } from "@/api/subjectTimeline"
import {
  activityRuns,
  areaPath,
  formatMonth,
  linearScale,
  monthTicks,
  type Point,
  smoothPath,
} from "./scales"

export interface LaneGroup {
  id: number
  label: string
  color: string
  lanes: SubjectTimelineLane[]
}

interface SubjectLifelinesProps {
  months: string[]
  groups: LaneGroup[]
  /** Global peak across all lanes, so row heights are comparable. */
  peak: number
  onSelect?: (lane: SubjectTimelineLane) => void
  selectedId?: string
  /** Month range to keep at full strength; lanes outside it recede. */
  brush?: [number, number] | null
}

const WIDTH = 1000
const GUTTER = 168
const ROW_H = 24
const ROW_GAP = 3
const GROUP_GAP = 10
const GROUP_LABEL_H = 13
const AXIS_H = 22

/**
 * One row per subject, grouped by theme and ordered by first appearance.
 *
 * The row is drawn as one capsule + ridge PER CONTIGUOUS RUN of active months,
 * never as a single first→last span. A single span would paper over the exact
 * thing this view exists to show: a subject that ran hot, went quiet for a year,
 * and came back reads as continuously active if you only draw its extremes.
 */
export const SubjectLifelines: Component<SubjectLifelinesProps> = (props) => {
  const x = () =>
    linearScale(0, Math.max(1, props.months.length - 1), GUTTER, WIDTH - 20)

  // Lay rows out top-down, remembering each one's y so the JSX stays flat.
  const layout = () => {
    let y = 14
    const rows: Array<{
      kind: "group" | "lane"
      y: number
      group: LaneGroup
      lane?: SubjectTimelineLane
    }> = []
    props.groups.forEach((group, gi) => {
      if (gi > 0) y += GROUP_GAP
      rows.push({ kind: "group", y, group })
      y += GROUP_LABEL_H
      for (const lane of group.lanes) {
        rows.push({ kind: "lane", y, group, lane })
        y += ROW_H + ROW_GAP
      }
    })
    return { rows, height: y + AXIS_H }
  }

  const laneOutsideBrush = (lane: SubjectTimelineLane) => {
    const b = props.brush
    if (!b || lane.buckets.length === 0) return false
    return !lane.buckets.some((bk) => bk.m >= b[0] && bk.m <= b[1])
  }

  const ticks = () => monthTicks(props.months.length)

  return (
    <svg
      viewBox={`0 0 ${WIDTH} ${layout().height}`}
      preserveAspectRatio="xMidYMid meet"
      class="block h-auto w-full"
      role="img"
      aria-label={`${props.groups.reduce((n, g) => n + g.lanes.length, 0)} subjects as activity spans over ${props.months.length} months`}
    >
      <For each={ticks()}>
        {(i) => (
          <line
            x1={x()(i)}
            y1={10}
            x2={x()(i)}
            y2={layout().height - AXIS_H}
            class="stroke-border/40"
            stroke-width="1"
          />
        )}
      </For>

      <For each={layout().rows}>
        {(row) => (
          <Show
            when={row.kind === "lane" && row.lane}
            fallback={
              <text
                x={GUTTER}
                y={row.y + 2}
                class="font-mono text-[9.5px] uppercase tracking-[0.13em]"
                fill={row.group.color}
              >
                {row.group.label}
              </text>
            }
          >
            {(lane) => {
              // Only the brush recedes a lane. Selecting one deliberately does
              // NOT dim the others: the drill-down below already says what's
              // open, and greying eleven rows to highlight one costs more than
              // it explains.
              const dim = () => laneOutsideBrush(lane())
              const isSelected = () => props.selectedId === lane().id
              const baseY = () => row.y + ROW_H - 3
              return (
                <g
                  // outline-none: the default focus ring is drawn around the
                  // <g>'s union bounding box, which spans the full chart width
                  // and reads as a giant box. The row rect below carries a
                  // proper focus-visible ring instead.
                  class="cursor-pointer outline-none [&:focus-visible>rect.row-hit]:stroke-primary"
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
                  aria-pressed={isSelected()}
                >
                  <For each={activityRuns(lane().buckets)}>
                    {(run) => {
                      const xa = () => x()(run[0].m)
                      const xb = () => x()(run[run.length - 1].m)
                      const points = (): Point[] =>
                        run.map((b) => [
                          x()(b.m),
                          baseY() - (b.n / props.peak) * (ROW_H - 6),
                        ])
                      // A one-month run has no width to curve over; give it a
                      // small pedestal so it still reads as a mark.
                      const pts = () => {
                        const p = points()
                        return p.length === 1
                          ? ([
                              [p[0][0] - 3, p[0][1]],
                              [p[0][0] + 3, p[0][1]],
                            ] as Point[])
                          : p
                      }
                      return (
                        <>
                          <rect
                            x={xa() - 3}
                            y={row.y + 2}
                            width={xb() - xa() + 6}
                            height={ROW_H - 4}
                            rx={(ROW_H - 4) / 2}
                            fill={row.group.color}
                            fill-opacity={dim() ? 0.08 : 0.17}
                          />
                          <path
                            d={areaPath(pts(), baseY())}
                            fill={row.group.color}
                            fill-opacity={dim() ? 0.22 : 0.58}
                          />
                          {/* A crisp top edge keeps a 3px ridge readable. */}
                          <path
                            d={smoothPath(pts())}
                            fill="none"
                            stroke={row.group.color}
                            stroke-opacity={dim() ? 0.4 : 1}
                            stroke-width="1.5"
                            stroke-linejoin="round"
                            stroke-linecap="round"
                          />
                        </>
                      )
                    }}
                  </For>
                  {/* Full-width hit target: the ridges are too thin to click.
                      Doubles as the selected/focused row indicator. */}
                  <rect
                    class="row-hit"
                    x={GUTTER}
                    y={row.y}
                    width={WIDTH - 20 - GUTTER}
                    height={ROW_H}
                    rx={4}
                    fill="transparent"
                    stroke={isSelected() ? "var(--primary)" : "transparent"}
                    stroke-width="1.5"
                  >
                    <title>
                      {lane().title} — {lane().pairCount}{" "}
                      {lane().pairCount === 1 ? "memory" : "memories"}
                      {activityRuns(lane().buckets).length > 1
                        ? ` · ${activityRuns(lane().buckets).length} bursts`
                        : ""}
                    </title>
                  </rect>
                  <text
                    x={GUTTER - 10}
                    y={row.y + ROW_H / 2 + 4}
                    text-anchor="end"
                    class="text-[11.5px]"
                    fill={
                      dim() ? "var(--muted-foreground)" : "var(--foreground)"
                    }
                  >
                    {lane().title}
                  </text>
                </g>
              )
            }}
          </Show>
        )}
      </For>

      <line
        x1={GUTTER}
        y1={layout().height - AXIS_H + 4}
        x2={WIDTH - 20}
        y2={layout().height - AXIS_H + 4}
        class="stroke-border"
        stroke-width="1"
      />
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
