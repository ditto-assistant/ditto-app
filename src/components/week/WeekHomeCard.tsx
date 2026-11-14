import { createEffect, createMemo, For, Show } from "solid-js"
import { ArrowUpRight, Pause, Play } from "lucide-solid"
import { useFeature } from "@/hooks/useFeatures"
import { useSurfaceCoordinator } from "@/hooks/useSurfaceCoordinator"
import { useWeekChords } from "@/hooks/useWeekChords"
import { msg, useT } from "@/i18n"
import { toast } from "@/lib/toast"
import { cn } from "@/lib/utils"
import { waveformPoints } from "./weekMusic"
import {
  audioSupported,
  loadedKey,
  loadProgression,
  playing,
  position,
  toggle,
} from "./weekPlayer"
import { clock, toneColor, weekKey } from "./weekUi"
import "./week.css"

export const FLAG_WEEK_CHORDS = "week_chords"

const focus =
  "focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary"
const POINTS_PER_BAR = 12

/** Home: "Your week, as music". Plays in place; the arrow opens /week. */
export default function WeekHomeCard() {
  const enabled = useFeature(FLAG_WEEK_CHORDS)
  return (
    <Show when={enabled()}>
      <WeekHomeCardBody />
    </Show>
  )
}

function WeekHomeCardBody() {
  const t = useT()
  const surfaces = useSurfaceCoordinator()
  const week = useWeekChords()
  const ready = createMemo(() => {
    const data = week.data()
    const progression = week.progression()
    if (!data || !progression || data.total === 0) return undefined
    return {
      data,
      progression,
      points: waveformPoints(progression, POINTS_PER_BAR),
    }
  })
  createEffect(
    () => {
      const state = ready()
      return state
        ? { key: weekKey(state.data), progression: state.progression }
        : undefined
    },
    (load) => {
      if (load) loadProgression(load.key, load.progression)
    }
  )
  const mine = () => {
    const state = ready()
    return !!state && loadedKey() === weekKey(state.data)
  }
  const progress = () => {
    const state = ready()
    if (!state || !mine()) return 0
    return position() / state.progression.totalSeconds
  }

  const onPlay = async () => {
    if (!audioSupported()) {
      toast.error(t(msg("This browser can't play audio.")))
      return
    }
    const ok = await toggle()
    if (!ok) toast.error(t(msg("Tap play again to start the sound.")))
  }

  return (
    <Show when={ready()}>
      {(state) => (
        <section
          class="mt-9 rounded-[22px] border border-border/70 bg-card/50 p-4 sm:p-5"
          aria-label={t(msg("Your week, as music"))}
          data-testid="week-home-card"
        >
          <div class="flex items-center gap-3 sm:gap-4">
            <button
              type="button"
              class={cn(
                "inline-flex size-12 shrink-0 items-center justify-center rounded-full bg-primary text-primary-foreground transition-transform active:scale-95 motion-reduce:transition-none",
                focus
              )}
              onClick={() => void onPlay()}
              aria-label={
                playing() && mine()
                  ? t(msg("Pause your week"))
                  : t(msg("Play your week"))
              }
              data-testid="week-home-play"
            >
              <Show
                when={playing() && mine()}
                fallback={<Play size={20} class="ml-0.5" />}
              >
                <Pause size={20} />
              </Show>
            </button>
            <div class="min-w-0 flex-1">
              <h2 class="text-[15px] font-semibold text-foreground">
                {t(msg("Your week, as music"))}
              </h2>
              <p class="truncate text-[13px] text-muted-foreground">
                {t(msg("Seven days in {{key}}, {{time}} long"), {
                  key: state().progression.key.name,
                  time: clock(state().progression.totalSeconds),
                })}
              </p>
            </div>
            <button
              type="button"
              class={cn(
                "inline-flex min-h-11 shrink-0 items-center gap-1 rounded-full px-3 text-sm text-muted-foreground transition-colors hover:bg-muted hover:text-foreground",
                focus
              )}
              onClick={() => surfaces.openWeek()}
              data-testid="week-home-open"
            >
              {t(msg("Open"))}
              <ArrowUpRight size={15} aria-hidden="true" />
            </button>
          </div>
          {/* Mini waveform: one stroke per pulse, colored by the day's tone. */}
          <div
            class="mt-3 flex h-10 items-center justify-between gap-px"
            aria-hidden="true"
          >
            <For each={state().points}>
              {(level, index) => {
                const bar = () =>
                  state().progression.bars[Math.floor(index() / POINTS_PER_BAR)]
                const played = () =>
                  (index() + 0.5) / state().points.length <= progress()
                return (
                  <span
                    class="week-note w-[3px] min-w-0 shrink rounded-full"
                    style={{
                      height: `${Math.round(level * 100)}%`,
                      background: toneColor(bar()?.tone ?? null),
                      opacity: played() ? "1" : "0.38",
                    }}
                  />
                )
              }}
            </For>
          </div>
        </section>
      )}
    </Show>
  )
}
