import { createEffect, createMemo, createSignal, For, Show } from "solid-js"
import {
  ArrowUpRight,
  Download,
  LoaderCircle,
  Pause,
  Play,
  Repeat,
} from "lucide-solid"
import type { WeekChordsDay } from "@/api/weekChords"
import { useMemoryViewer } from "@/hooks/useMemoryViewer"
import { useSurfaceCoordinator } from "@/hooks/useSurfaceCoordinator"
import { useWeekChords } from "@/hooks/useWeekChords"
import { msg, useT } from "@/i18n"
import { toast } from "@/lib/toast"
import { cn } from "@/lib/utils"
import { BrandIcon } from "@/components/shell/Brand"
import { barAt, stepAt, type WeekBar, type WeekProgression } from "./weekMusic"
import {
  audioSupported,
  exporting,
  loadProgression,
  looping,
  playing,
  position,
  renderWav,
  seek,
  setLoop,
  toggle,
} from "./weekPlayer"
import {
  clock,
  prefersReducedMotion,
  shareOrDownload,
  TONE_LABEL,
  toneColor,
  weekdayLong,
  weekdayShort,
  weekKey,
} from "./weekUi"
import "./week.css"

const focus =
  "focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary"

/** Pitch range drawn in a column: the vibraphone's F3 to F6. */
const LOW = 53
const SPAN = 36

function DayColumn(props: {
  bar: WeekBar
  day: WeekChordsDay | undefined
  active: boolean
  litStep: number
  selected: boolean
  onSelect: () => void
}) {
  const t = useT()
  const label = () =>
    props.bar.rest
      ? t(msg("{{day}}, rest. No memories."), {
          day: weekdayLong(props.bar.date),
        })
      : t(msg("{{day}}, {{chord}}, {{caption}}. {{count}} memories."), {
          day: weekdayLong(props.bar.date),
          chord: props.bar.name,
          caption: props.bar.caption ?? props.bar.subject?.label ?? "",
          count: props.bar.memoryCount,
        })
  const height = () => 18 + Math.round((props.bar.steps / 8) * 70)
  return (
    <button
      type="button"
      class={cn(
        "week-column group relative flex min-w-0 flex-1 flex-col items-stretch rounded-[16px] border p-1 text-left sm:rounded-[18px] sm:p-2",
        props.selected
          ? "border-[color-mix(in_oklch,var(--week-tone)_55%,transparent)] bg-[color-mix(in_oklch,var(--week-tone)_10%,var(--card))]"
          : "border-border/60 bg-card/40 hover:bg-card/80",
        props.bar.rest && "border-dashed",
        focus
      )}
      style={{ "--week-tone": toneColor(props.bar.tone) }}
      data-active={props.active ? "true" : "false"}
      data-testid={`week-day-${props.bar.index}`}
      aria-pressed={props.selected ? "true" : "false"}
      aria-label={label()}
      onClick={() => props.onSelect()}
    >
      <span class="text-center text-[11px] font-medium uppercase tracking-[0.08em] text-muted-foreground">
        {weekdayShort(props.bar.date)}
      </span>
      <span
        class="relative mt-1.5 block h-28 overflow-hidden rounded-[12px] bg-muted/40 sm:h-40"
        aria-hidden="true"
      >
        <Show
          when={!props.bar.rest}
          fallback={
            <span class="absolute inset-x-2 top-1/2 h-1 -translate-y-1/2 rounded-full bg-[var(--week-rest)]" />
          }
        >
          {/* The pad: a soft wash as tall as the day was busy. */}
          <span
            class="absolute inset-x-0 bottom-0 rounded-[12px] opacity-25"
            style={{
              height: `${height()}%`,
              background:
                "linear-gradient(to top, var(--week-tone), transparent)",
            }}
          />
          <For each={props.bar.arpeggio}>
            {(midi, step) => (
              <span
                class="week-note absolute size-1.5 rounded-full sm:size-2"
                data-lit={
                  props.active && step() <= props.litStep ? "true" : "false"
                }
                style={{
                  left: `calc(${((step() + 0.5) / props.bar.steps) * 100}% - 3px)`,
                  bottom: `calc(${((midi - LOW) / SPAN) * 88 + 4}% - 3px)`,
                  background: "var(--week-tone)",
                  opacity:
                    props.active && step() <= props.litStep ? "1" : "0.55",
                }}
              />
            )}
          </For>
        </Show>
      </span>
      <span
        class={cn(
          "mt-2 block text-center text-[15px] font-semibold tabular-nums sm:text-base",
          props.bar.rest ? "text-muted-foreground" : "text-foreground"
        )}
      >
        <Show when={!props.bar.rest} fallback={t(msg("Rest"))}>
          <span class="flex flex-col items-center leading-tight sm:flex-row sm:justify-center">
            <span>{props.bar.rootName}</span>
            <span class="text-[10px] font-medium text-muted-foreground sm:text-base sm:font-semibold sm:text-foreground">
              {props.bar.name.slice(props.bar.rootName.length)}
            </span>
          </span>
        </Show>
      </span>
      <span class="mt-0.5 hidden min-h-8 text-center text-[11px] leading-snug text-muted-foreground sm:line-clamp-2 sm:block">
        {props.day?.caption ?? ""}
      </span>
    </button>
  )
}

function DayDetail(props: { bar: WeekBar; day: WeekChordsDay | undefined }) {
  const t = useT()
  const viewer = useMemoryViewer()
  return (
    <section
      class="mt-6 rounded-[22px] border border-border/70 bg-card/50 p-5"
      style={{ "--week-tone": toneColor(props.bar.tone) }}
      aria-live="polite"
      data-testid="week-day-detail"
    >
      <div class="flex flex-wrap items-baseline gap-x-3 gap-y-1">
        <h2 class="text-lg font-semibold text-foreground">
          {weekdayLong(props.bar.date)}
          <Show when={!props.bar.rest}>
            <span class="text-muted-foreground"> · </span>
            <span style={{ color: "var(--week-tone)" }}>{props.bar.name}</span>
          </Show>
        </h2>
        <Show when={props.bar.tone}>
          {(tone) => (
            <span class="inline-flex items-center gap-1.5 rounded-full bg-muted px-2.5 py-0.5 text-xs font-medium text-muted-foreground">
              <span
                class="size-2 rounded-full"
                style={{ background: "var(--week-tone)" }}
              />
              {t(TONE_LABEL[tone()])}
            </span>
          )}
        </Show>
      </div>
      <Show
        when={!props.bar.rest}
        fallback={
          <p class="mt-2 text-sm text-muted-foreground">
            {t(msg("A quiet day. Nothing saved, so this bar rests."))}
          </p>
        }
      >
        <p class="mt-1.5 text-[15px] text-foreground">
          {props.bar.caption ?? props.bar.subject?.label}
        </p>
        <p class="mt-1 text-sm text-muted-foreground">
          {props.bar.cadence === "home"
            ? t(
                msg(
                  "{{subject}} set the root. The week ends here, back on the home chord."
                ),
                { subject: props.bar.subject?.label ?? t(msg("This day")) }
              )
            : props.bar.cadence === "unresolved"
              ? t(
                  msg(
                    "{{subject}} set the root. A restless week ends on a sus chord that never resolves."
                  ),
                  { subject: props.bar.subject?.label ?? t(msg("This day")) }
                )
              : t(
                  msg(
                    "{{subject}} set the root. {{count}} memories, {{steps}} notes in the bar."
                  ),
                  {
                    subject: props.bar.subject?.label ?? t(msg("This day")),
                    count: props.bar.memoryCount,
                    steps: props.bar.steps,
                  }
                )}
        </p>
        <Show when={(props.day?.memories.length ?? 0) > 0}>
          <h3 class="mt-4 text-xs font-medium uppercase tracking-[0.08em] text-muted-foreground">
            {t(msg("The memories in this chord"))}
          </h3>
          <ul class="mt-2 grid gap-2">
            <For each={props.day?.memories ?? []}>
              {(memory) => (
                <li>
                  <button
                    type="button"
                    class={cn(
                      "flex min-h-11 w-full items-start gap-3 rounded-[14px] border border-border/60 bg-background/60 px-3.5 py-3 text-left transition-colors hover:bg-muted",
                      focus
                    )}
                    onClick={() => void viewer.viewMemory(memory.pairID)}
                    data-testid="week-memory"
                  >
                    <span
                      class="mt-1.5 size-2 shrink-0 rounded-full"
                      style={{ background: "var(--week-tone)" }}
                      aria-hidden="true"
                    />
                    <span class="min-w-0 flex-1">
                      <span class="block text-sm font-medium text-foreground">
                        {memory.title}
                      </span>
                      <span class="mt-0.5 line-clamp-2 block text-[13px] text-muted-foreground">
                        {memory.snippet}
                      </span>
                    </span>
                    <ArrowUpRight
                      size={16}
                      class="mt-0.5 shrink-0 text-muted-foreground"
                      aria-hidden="true"
                    />
                  </button>
                </li>
              )}
            </For>
          </ul>
        </Show>
      </Show>
    </section>
  )
}

function Player(props: {
  progression: WeekProgression
  days: WeekChordsDay[]
}) {
  const t = useT()
  const reduced = prefersReducedMotion()
  const [picked, setPicked] = createSignal<number | null>(null)
  const activeBar = () => barAt(props.progression, position())
  const litStep = () => stepAt(props.progression, position())
  // Playing follows the music; a tap pins a day until playback moves on.
  const selected = () => (playing() ? activeBar() : (picked() ?? activeBar()))
  const bar = () => props.progression.bars[selected()]
  /** How much of a bar's segment the playhead has crossed, 0 to 1. */
  const barFill = (index: number) =>
    Math.max(0, Math.min(1, position() / props.progression.barSeconds - index))

  const onToggle = async () => {
    if (!audioSupported()) {
      toast.error(t(msg("This browser can't play audio.")))
      return
    }
    const ok = await toggle()
    if (!ok) toast.error(t(msg("Tap play again to start the sound.")))
  }
  const onSelect = (index: number) => {
    setPicked(index)
    seek(index * props.progression.barSeconds)
  }
  const onExport = async () => {
    try {
      const blob = await renderWav()
      if (!blob) {
        toast.error(t(msg("This browser can't export audio.")))
        return
      }
      const result = await shareOrDownload(blob, "my-week-in-chords.wav")
      if (result === "downloaded")
        toast.success(t(msg("Saved your week as a WAV file.")))
    } catch (error) {
      console.warn("[week] export failed", error)
      toast.error(t(msg("Couldn't export your week. Try again.")))
    }
  }

  return (
    <>
      <div class="relative mt-6">
        <div
          class="flex gap-1.5 sm:gap-3"
          role="group"
          aria-label={t(msg("Seven bars, one for each day"))}
        >
          <For each={props.progression.bars}>
            {(item, index) => (
              <DayColumn
                bar={item}
                day={props.days[index()]}
                active={playing() && activeBar() === index()}
                litStep={litStep()}
                selected={selected() === index()}
                onSelect={() => onSelect(index())}
              />
            )}
          </For>
        </div>
        <Show when={!reduced && (playing() || position() > 0)}>
          <span
            class="pointer-events-none absolute -top-1 bottom-0 w-px bg-foreground/30"
            style={{
              left: `${(position() / props.progression.totalSeconds) * 100}%`,
            }}
            aria-hidden="true"
          />
        </Show>
      </div>

      <div class="mt-5 flex items-center gap-3 sm:gap-4">
        <button
          type="button"
          class={cn(
            "inline-flex size-14 shrink-0 items-center justify-center rounded-full bg-primary text-primary-foreground shadow-sm transition-transform active:scale-95 motion-reduce:transition-none",
            focus
          )}
          onClick={() => void onToggle()}
          aria-label={playing() ? t(msg("Pause")) : t(msg("Play your week"))}
          data-testid="week-play"
        >
          <Show when={playing()} fallback={<Play size={24} class="ml-0.5" />}>
            <Pause size={24} />
          </Show>
        </button>
        <div class="min-w-0 flex-1">
          {/* A drawn track under a transparent native range: the input keeps
              keyboard, touch and screen reader behaviour. */}
          <div class="relative h-11 rounded-full has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-offset-2 has-[:focus-visible]:outline-primary">
            <div
              class="pointer-events-none absolute inset-x-0 top-1/2 flex h-1.5 -translate-y-1/2 gap-[3px]"
              aria-hidden="true"
            >
              <For each={props.progression.bars}>
                {(item) => (
                  <span
                    class="relative flex-1 overflow-hidden rounded-full bg-muted"
                    style={{ "--week-tone": toneColor(item.tone) }}
                  >
                    <span
                      class="absolute inset-y-0 left-0 bg-[var(--week-tone)]"
                      style={{
                        width: `${barFill(item.index) * 100}%`,
                      }}
                    />
                  </span>
                )}
              </For>
            </div>
            <span
              class="pointer-events-none absolute top-1/2 size-4 -translate-x-1/2 -translate-y-1/2 rounded-full border-2 border-background bg-foreground shadow"
              style={{
                left: `${(position() / props.progression.totalSeconds) * 100}%`,
              }}
              aria-hidden="true"
            />
            <input
              type="range"
              min="0"
              max={props.progression.totalSeconds}
              step="0.05"
              value={position()}
              onInput={(event) => seek(Number(event.currentTarget.value))}
              class="absolute inset-0 h-full w-full cursor-pointer opacity-0"
              aria-label={t(msg("Position in the week"))}
              aria-valuetext={t(msg("{{time}}, {{day}}"), {
                time: clock(position()),
                day: weekdayLong(props.progression.bars[activeBar()].date),
              })}
              data-testid="week-scrubber"
            />
          </div>
          <div class="flex justify-between text-xs tabular-nums text-muted-foreground">
            <span>{clock(position())}</span>
            <span>{clock(props.progression.totalSeconds)}</span>
          </div>
        </div>
        <button
          type="button"
          class={cn(
            "inline-flex size-11 shrink-0 items-center justify-center rounded-full border transition-colors",
            looping()
              ? "border-foreground bg-foreground/10 text-foreground"
              : "border-border text-muted-foreground hover:text-foreground",
            focus
          )}
          onClick={() => setLoop(!looping())}
          aria-pressed={looping() ? "true" : "false"}
          aria-label={t(msg("Loop"))}
          title={t(msg("Loop"))}
          data-testid="week-loop"
        >
          <Repeat size={18} />
        </button>
        <button
          type="button"
          class={cn(
            "inline-flex min-h-11 shrink-0 items-center gap-2 rounded-full border border-border px-3 text-sm text-muted-foreground transition-colors hover:text-foreground disabled:opacity-60 sm:px-4",
            focus
          )}
          onClick={() => void onExport()}
          disabled={exporting()}
          aria-label={t(msg("Export as WAV"))}
          data-testid="week-export"
        >
          <Show
            when={exporting()}
            fallback={<Download size={18} aria-hidden="true" />}
          >
            <LoaderCircle
              size={18}
              class="animate-spin motion-reduce:animate-none"
              aria-hidden="true"
            />
          </Show>
          <span class="hidden sm:inline">{t(msg("Export"))}</span>
        </button>
      </div>

      <Show when={bar()}>
        {(current) => (
          <DayDetail bar={current()} day={props.days[current().index]} />
        )}
      </Show>
    </>
  )
}

/** /week: the last seven days, played back as a seven-bar progression. */
export default function WeekSurface() {
  const t = useT()
  const surfaces = useSurfaceCoordinator()
  const week = useWeekChords()
  const ready = createMemo(() => {
    const data = week.data()
    const progression = week.progression()
    if (!data || !progression) return undefined
    return { data, progression }
  })
  // The player is shared with the Home card; loading the same week keeps it
  // playing. A write, so it runs in the effect phase, not in the memo.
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

  return (
    <section class="depth-surface" data-main-surface="week">
      <header class="depth-header">
        <h1 tabindex={-1}>{t(msg("Your week"))}</h1>
        <button
          type="button"
          class="icon-action ml-auto"
          onClick={() => surfaces.openChatDirectory()}
          aria-label={t(msg("Back to Home"))}
        >
          <BrandIcon name="back" />
        </button>
      </header>
      <div class="min-h-0 flex-1 overflow-y-auto">
        <div class="mx-auto w-full max-w-4xl px-4 pb-16 pt-4 sm:px-8 sm:pt-8">
          <Show
            when={ready()}
            fallback={
              <Show
                when={week.enabled()}
                fallback={
                  <p class="mt-10 rounded-[22px] border border-border/70 p-6 text-center text-sm text-muted-foreground">
                    {t(
                      msg(
                        "Your week in chords is not available for your account yet."
                      )
                    )}
                  </p>
                }
              >
                <Show
                  when={week.query.isError}
                  fallback={
                    <div
                      role="status"
                      aria-label={t(msg("Loading your week"))}
                      class="mt-8 flex gap-1.5 sm:gap-3"
                    >
                      <For each={[0, 1, 2, 3, 4, 5, 6]}>
                        {() => (
                          <span class="h-52 flex-1 animate-pulse rounded-[18px] bg-muted/50 motion-reduce:animate-none sm:h-64" />
                        )}
                      </For>
                    </div>
                  }
                >
                  <div class="mt-10 rounded-[22px] border border-border/70 p-6 text-center">
                    <p class="text-foreground">
                      {t(msg("Couldn't load your week."))}
                    </p>
                    <button
                      type="button"
                      class={cn(
                        "mt-3 inline-flex min-h-11 items-center rounded-full border border-border px-4 text-sm",
                        focus
                      )}
                      onClick={() => void week.query.refetch()}
                    >
                      {t(msg("Try again"))}
                    </button>
                  </div>
                </Show>
              </Show>
            }
          >
            {(state) => (
              <>
                <p class="text-xs font-medium uppercase tracking-[0.12em] text-muted-foreground">
                  {t(msg("Your week in chords"))}
                </p>
                <h2 class="mt-2 text-3xl font-semibold tracking-tight text-foreground sm:text-4xl">
                  {t(msg("Hear your week."))}
                </h2>
                <p class="mt-2 max-w-xl text-[15px] text-muted-foreground">
                  {t(
                    msg(
                      "{{count}} memories in the key of {{key}}. Each day is a bar: what you spent it on sets the chord, how it felt sets the color, busier days play faster."
                    ),
                    {
                      count: state().data.total,
                      key: state().progression.key.name,
                    }
                  )}
                </p>
                <Player
                  progression={state().progression}
                  days={state().data.days}
                />
                <Show when={state().data.toneSource === "counts"}>
                  <p class="mt-4 text-xs text-muted-foreground">
                    {t(
                      msg(
                        "Tones are estimated from activity this time, so every day plays calm."
                      )
                    )}
                  </p>
                </Show>
              </>
            )}
          </Show>
        </div>
      </div>
    </section>
  )
}
