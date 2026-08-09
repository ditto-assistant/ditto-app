import { Component, For, Show } from "solid-js"
import { formatMonth, linearScale, monthTicks } from "./scales"

export interface BeeswarmMemory {
  pairId: string
  title: string
  /** Fractional month position on the shared axis (monthIdx + day fraction). */
  t: number
  timestamp: string
}

interface MemoryBeeswarmProps {
  months: string[]
  memories: BeeswarmMemory[]
  color: string
  onSelect?: (memory: BeeswarmMemory) => void
}

const WIDTH = 1000
const PAD_X = 20
const LANE_H = 92
const AXIS_H = 20
const R = 3.2

/**
 * One dot per memory at its actual timestamp — no binning, no smoothing.
 *
 * This is the only view here that cannot lie about the data: the aggregates
 * above it can hide whether a month's twelve memories were one burst or a steady
 * trickle. Used as the drill-down under a selected subject, where the counts are
 * small enough that the swarm doesn't saturate.
 */
export const MemoryBeeswarm: Component<MemoryBeeswarmProps> = (props) => {
  const x = () =>
    linearScale(0, Math.max(1, props.months.length - 1), PAD_X, WIDTH - PAD_X)

  // Pack dots into columns, alternating above/below the lane's centre line.
  const placed = () => {
    const scaleX = x()
    const cy = LANE_H / 2
    const step = R * 2 + 1
    const limit = LANE_H / 2 - R - 2
    const columns = new Map<number, number>()
    return props.memories.map((mem) => {
      const px = scaleX(mem.t)
      const key = Math.round(px / (R * 1.9))
      const n = columns.get(key) ?? 0
      columns.set(key, n + 1)
      const dir = n % 2 === 0 ? 1 : -1
      const ring = Math.floor((n + 1) / 2)
      const py = Math.max(
        cy - limit,
        Math.min(cy + limit, cy + dir * ring * step)
      )
      return { mem, px, py }
    })
  }

  const ticks = () => monthTicks(props.months.length)

  return (
    <svg
      viewBox={`0 0 ${WIDTH} ${LANE_H + AXIS_H}`}
      preserveAspectRatio="xMidYMid meet"
      class="block h-auto w-full"
      role="img"
      aria-label={`${props.memories.length} individual memories placed by date`}
    >
      <For each={ticks()}>
        {(i) => (
          <line
            x1={x()(i)}
            y1={4}
            x2={x()(i)}
            y2={LANE_H}
            class="stroke-border/40"
            stroke-width="1"
          />
        )}
      </For>

      <Show
        when={props.memories.length > 0}
        fallback={
          <text
            x={WIDTH / 2}
            y={LANE_H / 2}
            text-anchor="middle"
            class="fill-muted-foreground text-[12px]"
          >
            No dated memories for this subject
          </text>
        }
      >
        <For each={placed()}>
          {(d) => (
            <circle
              cx={d.px.toFixed(1)}
              cy={d.py.toFixed(1)}
              r={R}
              fill={props.color}
              fill-opacity="0.75"
              class="cursor-pointer"
              onClick={() => props.onSelect?.(d.mem)}
            >
              <title>
                {d.mem.title} — {new Date(d.mem.timestamp).toLocaleDateString()}
              </title>
            </circle>
          )}
        </For>
      </Show>

      <line
        x1={PAD_X}
        y1={LANE_H + 2}
        x2={WIDTH - PAD_X}
        y2={LANE_H + 2}
        class="stroke-border"
        stroke-width="1"
      />
      <For each={ticks()}>
        {(i) => (
          <text
            x={x()(i)}
            y={LANE_H + 15}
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
