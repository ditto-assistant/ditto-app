import {
  Component,
  createMemo,
  createSignal,
  For,
  Match,
  Show,
  Switch,
} from "solid-js"
import { AlertCircle, BarChart3, Grid3x3, Table2 } from "lucide-solid"
import type { SubjectTimelineLane } from "@/api/subjectTimeline"
import {
  clusterColor,
  NEUTRAL_NODE_COLOR,
} from "@/components/memories/map/colors"
import { useSubjectTimeline } from "@/hooks/useSubjectTimeline"
import { cn } from "@/lib/utils"
import { formatMonth } from "./scales"
import { type LaneGroup, SubjectLifelines } from "./SubjectLifelines"
import { SubjectMatrix } from "./SubjectMatrix"
import { type RiverSeries, ThemeRiver } from "./ThemeRiver"
import { SubjectDrilldown } from "./SubjectDrilldown"

type ViewMode = "threads" | "grid" | "table"

const VIEWS: ReadonlyArray<{
  id: ViewMode
  label: string
  icon: Component<{ class?: string }>
}> = [
  { id: "threads", label: "Threads", icon: BarChart3 },
  { id: "grid", label: "Grid", icon: Grid3x3 },
  { id: "table", label: "Table", icon: Table2 },
]

const UNTHEMED = -1

/**
 * The Memories → Timeline tab.
 *
 * Three questions, three marks: the river answers "what was this period about",
 * the lifelines answer "when did this subject run", and the drill-down answers
 * "which memories exactly". They share one x axis so the eye can travel straight
 * down between them.
 */
export const TimelineView: Component = () => {
  const query = useSubjectTimeline()
  const [view, setView] = createSignal<ViewMode>("threads")
  const [selected, setSelected] = createSignal<SubjectTimelineLane | null>(null)

  // Guard every .data read behind isSuccess: an unguarded read on a cold cache
  // suspends to the nearest boundary and blanks the surrounding surface.
  const payload = () => (query.isSuccess ? query.data : undefined)
  const months = () => payload()?.months ?? []
  const lanes = () => payload()?.subjects ?? []

  /**
   * Cluster id → colour, ranked by size descending.
   *
   * Ranking (not the raw id) is what makes the Timeline's bands match the
   * Atlas's territory colours: rankRegions() there also sorts by size and feeds
   * the rank into clusterColor(), so the same theme gets the same hue on both
   * surfaces and the two views teach each other.
   */
  const clusterPalette = createMemo(() => {
    const clusters = [...(payload()?.clusters ?? [])].sort(
      (a, b) => b.size - a.size || a.id - b.id
    )
    const map = new Map<number, { color: string; label: string }>()
    clusters.forEach((c, rank) => {
      map.set(c.id, {
        color: clusterColor(rank),
        label: c.label || `Theme ${c.id}`,
      })
    })
    return map
  })

  const groups = createMemo<LaneGroup[]>(() => {
    const palette = clusterPalette()
    const byCluster = new Map<number, SubjectTimelineLane[]>()
    for (const lane of lanes()) {
      const key = lane.clusterId ?? UNTHEMED
      const bucket = byCluster.get(key)
      if (bucket) bucket.push(lane)
      else byCluster.set(key, [lane])
    }
    const ordered = [...byCluster.entries()].sort((a, b) => {
      // Unthemed subjects sink to the bottom; otherwise keep palette rank order.
      if (a[0] === UNTHEMED) return 1
      if (b[0] === UNTHEMED) return -1
      return b[1].length - a[1].length
    })
    return ordered.map(([id, group]) => ({
      id,
      label: palette.get(id)?.label ?? "Unthemed",
      color: palette.get(id)?.color ?? NEUTRAL_NODE_COLOR,
      // Within a theme, order by first appearance so the eye reads onset
      // top-to-bottom rather than by an arbitrary id.
      lanes: [...group].sort(
        (a, b) => (a.buckets[0]?.m ?? 0) - (b.buckets[0]?.m ?? 0)
      ),
    }))
  })

  const river = createMemo<RiverSeries[]>(() =>
    groups().map((g) => ({
      id: g.id,
      label: g.label,
      color: g.color,
      values: months().map((_, i) =>
        g.lanes.reduce(
          (sum, lane) => sum + (lane.buckets.find((b) => b.m === i)?.n ?? 0),
          0
        )
      ),
    }))
  )

  // Global peak across every lane, so a row's ridge height is comparable to
  // every other row's rather than being normalised per-subject.
  const peak = createMemo(() => {
    let m = 1
    for (const lane of lanes())
      for (const b of lane.buckets) if (b.n > m) m = b.n
    return m
  })

  const isEmpty = () => query.isSuccess && lanes().length === 0
  // Only surface the error state when there's nothing to show — a failed
  // background refetch must not blow away an already-rendered timeline.
  const showError = () => query.isError && lanes().length === 0

  return (
    <div class="flex h-full min-h-0 flex-col">
      <div class="flex shrink-0 items-center justify-between gap-3 border-b border-border/60 px-3 py-2">
        <div
          role="group"
          aria-label="Timeline view"
          class="flex items-center gap-1 rounded-lg bg-muted/60 p-1"
        >
          <For each={VIEWS}>
            {(v) => (
              <button
                type="button"
                onClick={() => setView(v.id)}
                aria-pressed={view() === v.id}
                class={cn(
                  "flex min-h-9 items-center gap-1.5 rounded-md px-3 py-1 text-sm transition-colors",
                  view() === v.id
                    ? "bg-background text-foreground shadow-sm ring-1 ring-border/70"
                    : "text-muted-foreground hover:text-foreground"
                )}
              >
                <v.icon class="h-3.5 w-3.5" />
                {v.label}
              </button>
            )}
          </For>
        </div>
        <Show when={query.isSuccess && months().length > 0}>
          <span class="font-mono text-[11px] text-muted-foreground">
            {formatMonth(months()[0])} —{" "}
            {formatMonth(months()[months().length - 1])}
          </span>
        </Show>
      </div>

      <div class="min-h-0 flex-1 overflow-y-auto px-3 py-3">
        <Switch>
          <Match when={showError()}>
            <div class="flex h-full flex-col items-center justify-center gap-3 px-6 text-center">
              <AlertCircle class="h-6 w-6 text-muted-foreground" />
              <p class="max-w-xs text-sm text-muted-foreground">
                Couldn’t load your timeline. Check your connection and try
                again.
              </p>
              <button
                type="button"
                onClick={() => query.refetch()}
                class="rounded-md bg-primary px-3 py-1.5 text-sm font-medium text-primary-foreground transition-colors hover:bg-primary/90"
              >
                Retry
              </button>
            </div>
          </Match>

          <Match when={isEmpty()}>
            <div class="flex h-full flex-col items-center justify-center gap-2 px-6 text-center">
              <p class="max-w-xs text-sm text-muted-foreground">
                Once Ditto has learned a few subjects, this is where you’ll see
                when each one was on your mind.
              </p>
            </div>
          </Match>

          <Match when={query.isSuccess}>
            <div class="flex flex-col gap-4">
              <Switch>
                <Match when={view() === "threads"}>
                  <section
                    class="rounded-lg border border-border bg-card p-2"
                    aria-label="Memories per month by theme"
                  >
                    <ThemeRiver months={months()} series={river()} />
                  </section>
                  <section
                    class="rounded-lg border border-border bg-card p-2"
                    aria-label="Subjects as activity spans"
                  >
                    <SubjectLifelines
                      months={months()}
                      groups={groups()}
                      peak={peak()}
                      selectedId={selected()?.id}
                      onSelect={(lane) =>
                        setSelected((cur) =>
                          cur?.id === lane.id ? null : lane
                        )
                      }
                    />
                  </section>
                </Match>

                <Match when={view() === "grid"}>
                  <section
                    class="rounded-lg border border-border bg-card p-2"
                    aria-label="Memory volume per subject per month"
                  >
                    <SubjectMatrix
                      months={months()}
                      groups={groups()}
                      peak={peak()}
                      onSelect={setSelected}
                    />
                    <div class="flex flex-wrap items-center gap-2 px-2 pb-1 pt-2 font-mono text-[10px] text-muted-foreground">
                      <span>memories / month</span>
                      <For each={[0, 1, 2, 3, 4, 5]}>
                        {(i) => (
                          <span
                            class="inline-block size-2.5 rounded-[2px] ring-1 ring-border"
                            style={{ background: `var(--timeline-seq-${i})` }}
                          />
                        )}
                      </For>
                      <span>{peak()}</span>
                      <span class="ml-2">theme shown by the left rail</span>
                    </div>
                  </section>
                </Match>

                <Match when={view() === "table"}>
                  <TimelineTable groups={groups()} months={months()} />
                </Match>
              </Switch>

              <Show when={selected()}>
                {(lane) => (
                  <SubjectDrilldown
                    lane={lane()}
                    months={months()}
                    color={
                      clusterPalette().get(lane().clusterId ?? UNTHEMED)
                        ?.color ?? NEUTRAL_NODE_COLOR
                    }
                    onClose={() => setSelected(null)}
                  />
                )}
              </Show>
            </div>
          </Match>
        </Switch>
      </div>
    </div>
  )
}

/**
 * The table twin. Every chart above encodes values as colour or length, which
 * is unreadable to a screen reader and lossy in print — this is the exact same
 * numbers in a form that isn't.
 */
const TimelineTable: Component<{ groups: LaneGroup[]; months: string[] }> = (
  props
) => (
  <div class="overflow-x-auto rounded-lg border border-border bg-card">
    <table class="w-full min-w-[560px] text-sm">
      <thead>
        <tr class="border-b border-border">
          <th class="px-4 py-2.5 text-left font-mono text-[10.5px] uppercase tracking-wider text-muted-foreground">
            Subject
          </th>
          <th class="px-4 py-2.5 text-left font-mono text-[10.5px] uppercase tracking-wider text-muted-foreground">
            Theme
          </th>
          <th class="px-4 py-2.5 text-right font-mono text-[10.5px] uppercase tracking-wider text-muted-foreground">
            First
          </th>
          <th class="px-4 py-2.5 text-right font-mono text-[10.5px] uppercase tracking-wider text-muted-foreground">
            Last
          </th>
          <th class="px-4 py-2.5 text-right font-mono text-[10.5px] uppercase tracking-wider text-muted-foreground">
            Active months
          </th>
          <th class="px-4 py-2.5 text-right font-mono text-[10.5px] uppercase tracking-wider text-muted-foreground">
            Memories
          </th>
        </tr>
      </thead>
      <tbody>
        <For each={props.groups}>
          {(group) => (
            <For each={group.lanes}>
              {(lane) => {
                const first = () => lane.buckets[0]?.m
                const last = () => lane.buckets[lane.buckets.length - 1]?.m
                return (
                  <tr class="border-b border-border/50 last:border-0">
                    <td class="px-4 py-2 font-medium">{lane.title}</td>
                    <td class="px-4 py-2">
                      <span class="inline-flex items-center gap-1.5 text-muted-foreground">
                        <span
                          class="inline-block size-2 rounded-full"
                          style={{ background: group.color }}
                        />
                        {group.label}
                      </span>
                    </td>
                    <td class="px-4 py-2 text-right font-mono tabular-nums text-muted-foreground">
                      {first() === undefined
                        ? "—"
                        : formatMonth(props.months[first()!])}
                    </td>
                    <td class="px-4 py-2 text-right font-mono tabular-nums text-muted-foreground">
                      {last() === undefined
                        ? "—"
                        : formatMonth(props.months[last()!])}
                    </td>
                    <td class="px-4 py-2 text-right font-mono tabular-nums text-muted-foreground">
                      {lane.buckets.length}
                    </td>
                    <td class="px-4 py-2 text-right font-mono tabular-nums">
                      {lane.pairCount}
                    </td>
                  </tr>
                )
              }}
            </For>
          )}
        </For>
      </tbody>
    </table>
  </div>
)

export default TimelineView
