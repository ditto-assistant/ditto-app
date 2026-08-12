// Two-thumb range control over the Atlas's memory time domain.
//
// Lives under memories/map/ and is imported only by MemoryMapView so it stays
// inside the lazily-loaded Sigma chunk. (Kobalte itself is already in the eager
// bundle via MemorySlider, so reusing it costs nothing new.)
import { Slider as SliderPrimitive } from "@kobalte/core/slider"
import { RotateCcw } from "lucide-solid"
import { Component, createMemo, Show } from "solid-js"
import { cn } from "@/lib/utils"

interface TimeScrubberProps {
  // Full [startMs, endMs] domain across every dated subject in the graph.
  domain: [number, number]
  // Current window, or null when unfiltered (the whole domain).
  value: [number, number] | null
  onChange: (next: [number, number] | null) => void
  // "N of M subjects" readout, so the control says what it just did.
  visible: number
  total: number
  disabled?: boolean
}

// Day resolution: the scrubber filters subject SPANS, which are measured in days
// at minimum, so a finer step would only add jitter to the thumbs.
const DAY_MS = 86_400_000

function formatDay(ms: number): string {
  return new Date(ms).toLocaleDateString(undefined, {
    year: "numeric",
    month: "short",
  })
}

export const TimeScrubber: Component<TimeScrubberProps> = (props) => {
  const days = createMemo(() =>
    Math.max(1, Math.round((props.domain[1] - props.domain[0]) / DAY_MS))
  )
  // Kobalte works in a numeric range; use "days since domain start" so the step
  // is a whole number and the thumbs land on clean dates.
  const toDay = (ms: number) => Math.round((ms - props.domain[0]) / DAY_MS)
  const toMs = (day: number) => props.domain[0] + day * DAY_MS

  const current = createMemo<[number, number]>(() => {
    const v = props.value
    return v ? [toDay(v[0]), toDay(v[1])] : [0, days()]
  })
  const isFiltered = () => props.value !== null

  const handleChange = (next: number[]) => {
    const [lo, hi] = next
    // Snapping back to the full domain clears the filter rather than storing a
    // window that merely equals it, so the readout and the reset affordance
    // agree about whether anything is being filtered.
    if (lo <= 0 && hi >= days()) {
      props.onChange(null)
      return
    }
    props.onChange([toMs(lo), toMs(hi)])
  }

  return (
    <div
      class="flex flex-col gap-1 rounded-md border border-border bg-background/90 px-2.5 py-2 text-xs shadow-sm backdrop-blur"
      role="group"
      aria-label="Filter subjects by time"
    >
      <div class="flex items-center justify-between gap-3">
        <span class="font-medium text-foreground">
          {formatDay(toMs(current()[0]))} – {formatDay(toMs(current()[1]))}
        </span>
        <Show when={isFiltered()}>
          <button
            type="button"
            onClick={() => props.onChange(null)}
            class="flex min-h-11 items-center gap-1 rounded px-1.5 text-muted-foreground transition-colors hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/35"
            title="Show the whole timeline again"
          >
            <RotateCcw class="h-3 w-3" aria-hidden="true" />
            Reset
          </button>
        </Show>
      </div>

      <SliderPrimitive
        value={current()}
        onChange={handleChange}
        minValue={0}
        maxValue={days()}
        step={1}
        minStepsBetweenThumbs={1}
        disabled={props.disabled}
        getValueLabel={(params) =>
          `${formatDay(toMs(params.values[0]))} to ${formatDay(toMs(params.values[1]))}`
        }
        aria-label="Time range"
        class="relative flex w-56 max-w-[60vw] touch-none select-none items-center data-[disabled]:opacity-50"
      >
        <SliderPrimitive.Track class="relative h-1.5 w-full grow overflow-hidden rounded-full bg-muted">
          <SliderPrimitive.Fill
            class={cn(
              "absolute h-full",
              isFiltered() ? "bg-primary" : "bg-muted-foreground/40"
            )}
          />
        </SliderPrimitive.Track>
        <SliderPrimitive.Thumb class="block size-4 shrink-0 rounded-full border-2 border-primary bg-background shadow-md ring-ring/50 transition-[box-shadow] hover:ring-4 focus-visible:ring-4 focus-visible:outline-none" />
        <SliderPrimitive.Thumb class="block size-4 shrink-0 rounded-full border-2 border-primary bg-background shadow-md ring-ring/50 transition-[box-shadow] hover:ring-4 focus-visible:ring-4 focus-visible:outline-none" />
      </SliderPrimitive>

      <span class="text-muted-foreground" aria-live="polite">
        <Show
          when={isFiltered()}
          fallback={`${props.total} ${props.total === 1 ? "subject" : "subjects"}`}
        >
          {props.visible} of {props.total} subjects in range
        </Show>
      </span>
    </div>
  )
}
