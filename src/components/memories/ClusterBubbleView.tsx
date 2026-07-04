import { type Component, For, Show } from "solid-js"
import { Layers } from "lucide-solid"
import type { RegionSummary } from "./map/clustering"

interface ClusterBubbleViewProps {
  regions: RegionSummary[]
  totalSubjects: number
  // Jump to the graph, focused on this region.
  onSelectRegion: (rank: number) => void
}

// Map a region's member count to a bubble diameter (px). sqrt keeps area roughly
// proportional to size without letting the biggest region dwarf the rest.
function bubbleSize(count: number, max: number): number {
  const MIN = 84
  const MAX = 220
  const t = max <= 1 ? 1 : Math.sqrt(count) / Math.sqrt(max)
  return Math.round(MIN + (MAX - MIN) * t)
}

// A calm, glanceable overview: each topic region as a sized, colored bubble.
// Answers "what are my biggest topics?" without any hairball, and drills into
// the graph focused on a region when clicked.
const ClusterBubbleView: Component<ClusterBubbleViewProps> = (props) => {
  const maxSize = () => props.regions.reduce((m, r) => Math.max(m, r.size), 1)

  return (
    <Show
      when={props.regions.length > 0}
      fallback={
        <div class="flex h-full flex-col items-center justify-center gap-3 p-6 text-center">
          <Layers class="h-10 w-10 text-primary/60" />
          <p class="max-w-sm text-sm text-muted-foreground">
            Not enough connected subjects yet to group into topic regions. Keep
            chatting and importing memories — regions will form as links build
            up.
          </p>
        </div>
      }
    >
      <div class="h-full overflow-y-auto p-4">
        <p class="mb-3 text-xs text-muted-foreground">
          {props.regions.length} topic regions across{" "}
          {props.totalSubjects.toLocaleString()} subjects · select a region to
          explore it on the map
        </p>
        <div class="flex flex-wrap items-center justify-center gap-3">
          <For each={props.regions}>
            {(region) => {
              const d = bubbleSize(region.size, maxSize())
              return (
                <button
                  type="button"
                  onClick={() => props.onSelectRegion(region.rank)}
                  aria-label={`Topic region ${region.label}, ${region.size} subjects. Open on map.`}
                  class="flex shrink-0 flex-col items-center justify-center rounded-full p-3 text-center shadow-sm ring-1 ring-inset ring-white/10 transition-transform hover:scale-[1.04] focus:outline-none focus:ring-2 focus:ring-primary"
                  style={{
                    width: `${d}px`,
                    height: `${d}px`,
                    "background-color": region.color,
                  }}
                >
                  <span
                    class="line-clamp-2 font-semibold leading-tight text-white drop-shadow"
                    style={{
                      "font-size": `${Math.max(12, Math.min(18, d / 9))}px`,
                    }}
                  >
                    {region.label}
                  </span>
                  <Show when={region.terms.length > 1}>
                    <span class="mt-0.5 line-clamp-2 px-1 text-[11px] leading-tight text-white/80">
                      {region.terms.slice(1, 4).join(" · ")}
                    </span>
                  </Show>
                  <span class="mt-1 text-xs font-medium text-white/85">
                    {region.size.toLocaleString()} subjects
                  </span>
                </button>
              )
            }}
          </For>
        </div>
      </div>
    </Show>
  )
}

export default ClusterBubbleView
