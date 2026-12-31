import { Component, createEffect, For, Show, untrack } from "solid-js"
import { createStore } from "solid-js"
import { msg, T, useT } from "@/i18n"
import { isCronWithoutDay } from "./cronWithoutDay"

/**
 * CronBuilder is a non-technical schedule editor: pick a frequency
 * (hourly/daily/weekly/monthly) and a time/day, and it emits the corresponding
 * 5-field cron expression. Expressions it can't represent surface as "Custom",
 * leaving the raw cron field (rendered separately, as an Advanced option) in
 * charge.
 */

type Freq = "hourly" | "daily" | "weekly" | "monthly" | "custom"

export interface BuilderState {
  freq: Freq
  minute: number
  hour: number
  days: number[] // 0=Sun … 6=Sat
  dom: number // day of month, 1-31
}

export const DOW_LABELS = [
  msg("Sun"),
  msg("Mon"),
  msg("Tue"),
  msg("Wed"),
  msg("Thu"),
  msg("Fri"),
  msg("Sat"),
]
const pad = (n: number) => String(n).padStart(2, "0")
const isNum = (s: string) => /^\d+$/.test(s)
const clamp = (n: number, lo: number, hi: number) =>
  Math.max(lo, Math.min(hi, Number.isFinite(n) ? n : lo))

function defaults(): BuilderState {
  return { freq: "daily", minute: 0, hour: 9, days: [1], dom: 1 }
}

export function parseCron(cron: string): BuilderState {
  const base = defaults()
  const c = (cron || "").trim()
  if (!c) return base
  // Common descriptors.
  if (c === "@hourly") return { ...base, freq: "hourly", minute: 0 }
  if (c === "@daily" || c === "@midnight")
    return { ...base, freq: "daily", hour: 0, minute: 0 }
  if (c === "@weekly")
    return { ...base, freq: "weekly", hour: 0, minute: 0, days: [0] }
  if (c === "@monthly")
    return { ...base, freq: "monthly", hour: 0, minute: 0, dom: 1 }

  const f = c.split(/\s+/)
  if (isCronWithoutDay(c))
    return { ...base, freq: "weekly", hour: +f[1], minute: +f[0], days: [] }
  if (f.length !== 5) return { ...base, freq: "custom" }
  const [m, h, dom, mon, dow] = f
  if (mon !== "*") return { ...base, freq: "custom" }

  if (h === "*" && dom === "*" && dow === "*" && isNum(m))
    return { ...base, freq: "hourly", minute: +m }
  if (dom === "*" && dow === "*" && isNum(h) && isNum(m))
    return { ...base, freq: "daily", hour: +h, minute: +m }
  if (dom === "*" && dow !== "*" && isNum(h) && isNum(m)) {
    const days = weekdayList(dow)
    if (days) return { ...base, freq: "weekly", hour: +h, minute: +m, days }
  }
  if (dow === "*" && isNum(dom) && isNum(h) && isNum(m))
    return { ...base, freq: "monthly", hour: +h, minute: +m, dom: +dom }

  return { ...base, freq: "custom" }
}

// weekdayList reads a day-of-week field of numbers and ranges ("1,3",
// "1-5", "0,6") as sorted days 0–6 (7 is Sunday too), or null for anything
// else. Chat schedules arrive as "0 8 * * 1-5", which must read as weekdays,
// not as a custom expression.
function weekdayList(dow: string): number[] | null {
  const days = new Set<number>()
  for (const part of dow.split(",")) {
    const [a, b = a, extra] = part.split("-")
    if (extra !== undefined || !isNum(a) || !isNum(b)) return null
    const [from, to] = [+a, +b]
    if (from > to || to > 7) return null
    for (let d = from; d <= to; d++) days.add(d % 7)
  }
  return days.size ? [...days].sort((x, y) => x - y) : null
}

function buildCron(b: BuilderState): string {
  switch (b.freq) {
    case "hourly":
      return `${b.minute} * * * *`
    case "daily":
      return `${b.minute} ${b.hour} * * *`
    case "weekly": {
      // No day picked: leave it out (see isCronWithoutDay) so the form asks for
      // one instead of saving a day nobody chose.
      const days = [...b.days].sort((x, y) => x - y)
      return `${b.minute} ${b.hour} * * ${days.join(",")}`.trim()
    }
    case "monthly":
      return `${b.minute} ${b.hour} ${b.dom} * *`
    default:
      return "" // custom: builder does not control the expression
  }
}

const selectClass =
  "h-9 rounded-md border border-input bg-background px-3 text-sm text-foreground shadow-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
const inputClass =
  "h-9 w-fit rounded-md border border-input bg-background px-3 text-sm text-foreground shadow-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
const optionClass = "bg-background text-foreground"

export const CronBuilder: Component<{
  value: string
  onChange: (cron: string) => void
}> = (props) => {
  const t = useT()
  const [b, setB] = createStore<BuilderState>(
    untrack(() => parseCron(props.value))
  )
  // Track the last expression we emitted so an external change (e.g. a template
  // or the Advanced field) re-seeds the builder, but our own emits don't loop.
  let lastEmit = untrack(() => props.value)

  createEffect(
    () => props.value,
    (v) => {
      if (v !== lastEmit) {
        setB(() => parseCron(v))
        lastEmit = v
      }
    }
  )

  // Apply a state patch, then emit the rebuilt cron (unless we're in custom mode,
  // where the raw field owns the value).
  const patch = (p: Partial<BuilderState>) => {
    const next = { ...b, ...p }
    setB((draft) => {
      Object.assign(draft, p)
    })
    if (next.freq === "custom") return
    const c = buildCron(next)
    lastEmit = c
    props.onChange(c)
  }

  const timeValue = () => `${pad(b.hour)}:${pad(b.minute)}`
  const setTime = (v: string) => {
    const [hh, mm] = v.split(":")
    patch({ hour: clamp(+hh, 0, 23), minute: clamp(+mm, 0, 59) })
  }
  const toggleDay = (d: number) => {
    const set = new Set(b.days)
    if (set.has(d)) set.delete(d)
    else set.add(d)
    patch({ days: [...set] })
  }
  // In custom mode the raw expression owns the value; write it straight through
  // and record it as our own emit so the effect doesn't reparse it back into a
  // builder frequency (which would yank the user out of custom mode mid-type).
  const onCustomInput = (v: string) => {
    lastEmit = v
    props.onChange(v)
  }

  return (
    <div class="flex flex-wrap items-center gap-2">
      <select
        aria-label={t(msg("Repeats"))}
        class={`${selectClass} w-40 shrink-0`}
        value={b.freq}
        onChange={(e) => patch({ freq: e.currentTarget.value as Freq })}
      >
        <option class={optionClass} value="hourly">
          {t(msg("Hourly"))}
        </option>
        <option class={optionClass} value="daily">
          {t(msg("Daily"))}
        </option>
        <option class={optionClass} value="weekly">
          {t(msg("Weekly"))}
        </option>
        <option class={optionClass} value="monthly">
          {t(msg("Monthly"))}
        </option>
        <option class={optionClass} value="custom">
          {t(msg("Custom…"))}
        </option>
      </select>

      <Show when={b.freq === "hourly"}>
        <label class="flex items-center gap-2 text-sm text-muted-foreground">
          <T>at minute</T>
          <input
            type="number"
            min="0"
            max="59"
            class={inputClass}
            value={b.minute}
            onInput={(e) =>
              patch({ minute: clamp(+e.currentTarget.value, 0, 59) })
            }
          />
        </label>
      </Show>

      <Show when={b.freq === "daily" || b.freq === "monthly"}>
        <label class="flex items-center gap-2 text-sm text-muted-foreground">
          <T>at</T>
          <input
            type="time"
            class={inputClass}
            value={timeValue()}
            onInput={(e) => setTime(e.currentTarget.value)}
          />
        </label>
      </Show>

      <Show when={b.freq === "monthly"}>
        <label class="flex items-center gap-2 text-sm text-muted-foreground">
          <T>on day</T>
          <input
            type="number"
            min="1"
            max="31"
            class={inputClass}
            value={b.dom}
            onInput={(e) =>
              patch({ dom: clamp(+e.currentTarget.value, 1, 31) })
            }
          />
          <T>of the month</T>
        </label>
        {/* Cron skips a month without that day; it doesn't use the last one. */}
        <Show when={b.dom > 28}>
          <p class="w-full text-xs text-muted-foreground">
            {t(msg("Months without a day {{day}} are skipped."), {
              day: b.dom,
            })}
          </p>
        </Show>
      </Show>

      <Show when={b.freq === "weekly"}>
        <div
          role="group"
          aria-label={t(msg("Days"))}
          class="flex flex-wrap items-center gap-1.5"
        >
          <For each={DOW_LABELS}>
            {(label, i) => (
              <button
                type="button"
                aria-pressed={b.days.includes(i()) ? "true" : "false"}
                class={`rounded-md border px-2 py-1 text-xs ${
                  b.days.includes(i())
                    ? "border-primary bg-primary text-primary-foreground"
                    : "border-input text-muted-foreground"
                }`}
                onClick={() => toggleDay(i())}
              >
                {t(label)}
              </button>
            )}
          </For>
        </div>
        <label class="flex items-center gap-2 text-sm text-muted-foreground">
          <T>at</T>
          <input
            type="time"
            class={inputClass}
            value={timeValue()}
            onInput={(e) => setTime(e.currentTarget.value)}
          />
        </label>
      </Show>

      <Show when={b.freq === "custom"}>
        <input
          type="text"
          class={`${inputClass} w-full font-mono`}
          value={props.value}
          onInput={(e) => onCustomInput(e.currentTarget.value)}
          placeholder={t(msg("0 9 * * *  or  @daily"))}
        />
        <p class="text-xs text-muted-foreground">
          <T>
            A 5-field cron expression, or a shortcut like @daily / @hourly /
            @weekly.
          </T>
        </p>
      </Show>
    </div>
  )
}
