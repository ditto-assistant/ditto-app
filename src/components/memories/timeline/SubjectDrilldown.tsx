import { Component, createResource, Show } from "solid-js"
import { X } from "lucide-solid"
import type { SubjectTimelineLane } from "@/api/subjectTimeline"
import { fetchSubjectWithMemories } from "@/api/getSubjectWithMemories"
import { useActiveGraphKgID } from "@/hooks/useActiveGraph"
import { type BeeswarmMemory, MemoryBeeswarm } from "./MemoryBeeswarm"

interface SubjectDrilldownProps {
  lane: SubjectTimelineLane
  months: string[]
  color: string
  onClose: () => void
}

/**
 * Individual memories for one subject, on the same x axis as the charts above.
 *
 * Uses the existing v5 subject endpoint — SubjectMemoryPreview already carries a
 * per-memory timestamp, so this needs no new API. createResource rather than a
 * query hook because it is strictly view-local: it is keyed to whichever lane is
 * open, and nothing else in the app wants to share or invalidate that cache.
 */
export const SubjectDrilldown: Component<SubjectDrilldownProps> = (props) => {
  const activeKgID = useActiveGraphKgID()

  const [detail] = createResource(
    () => ({ id: props.lane.id, kg: activeKgID() }),
    async (key) => {
      if (!key.id) return null
      return fetchSubjectWithMemories(
        key.id,
        key.kg && key.kg !== "main" ? key.kg : undefined
      )
    }
  )

  // Map each memory's timestamp onto the shared month axis: month index plus the
  // fraction through that month, so dots land where the date actually falls
  // rather than snapping to a column.
  //
  // Reading detail() RETHROWS a failed fetch, which would escape to the surface
  // error boundary and take the whole Timeline tab down with it. A drill-down
  // that can't load is a degraded panel, not a broken tab — so the error is
  // checked first and every read below it is on the success path.
  const points = (): BeeswarmMemory[] => {
    if (detail.error) return []
    const d = detail()
    if (!d) return []
    const idx = new Map(props.months.map((m, i) => [m, i]))
    const out: BeeswarmMemory[] = []
    for (const mem of d.memories) {
      if (!mem.timestamp) continue
      const date = new Date(mem.timestamp)
      if (Number.isNaN(date.getTime())) continue
      const key = `${date.getUTCFullYear()}-${String(date.getUTCMonth() + 1).padStart(2, "0")}`
      const i = idx.get(key)
      if (i === undefined) continue
      const daysInMonth = new Date(
        Date.UTC(date.getUTCFullYear(), date.getUTCMonth() + 1, 0)
      ).getUTCDate()
      out.push({
        pairId: mem.pairId,
        title: mem.title || mem.preview.slice(0, 60) || "Memory",
        t: i + (date.getUTCDate() - 1) / daysInMonth,
        timestamp: mem.timestamp,
      })
    }
    return out
  }

  return (
    <section
      class="rounded-lg border border-border bg-card p-2"
      aria-label={`Individual memories for ${props.lane.title}`}
    >
      <div class="flex items-center justify-between gap-3 px-2 pb-1">
        <div class="flex items-baseline gap-2">
          <span class="text-sm font-semibold">{props.lane.title}</span>
          <span class="font-mono text-[11px] text-muted-foreground">
            {props.lane.pairCount}{" "}
            {props.lane.pairCount === 1 ? "memory" : "memories"} · one dot each
          </span>
        </div>
        <button
          type="button"
          onClick={props.onClose}
          aria-label="Close subject detail"
          class="flex size-7 items-center justify-center rounded text-muted-foreground transition-colors hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/35"
        >
          <X class="h-4 w-4" />
        </button>
      </div>
      <Show
        when={!detail.loading}
        fallback={
          <div
            class="h-[112px] animate-pulse rounded bg-muted/50"
            aria-hidden="true"
          />
        }
      >
        <Show
          when={!detail.error}
          fallback={
            <p class="flex h-[112px] items-center justify-center px-4 text-center text-sm text-muted-foreground">
              Couldn’t load the individual memories for this subject.
            </p>
          }
        >
          <MemoryBeeswarm
            months={props.months}
            memories={points()}
            color={props.color}
          />
        </Show>
      </Show>
    </section>
  )
}
