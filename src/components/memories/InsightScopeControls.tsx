import { removesListItem } from "@/lib/doubleClick"
import {
  type Component,
  createMemo,
  createSignal,
  For,
  Match,
  Show,
  Switch,
} from "solid-js"
import {
  CalendarRange,
  Check,
  ChevronDown,
  Clock,
  Loader2,
  Search,
  Sparkles,
  Tags,
  X,
} from "lucide-solid"
import {
  DAILY_ON_DEMAND_INSIGHT_LIMIT,
  describeRateLimitReset,
  type InsightRateLimitStatus,
  type InsightScopeInput,
} from "@/api/insights"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "@/components/ui/popover"
import { useTopSubjects } from "@/hooks/useTopSubjects"
import { msg, T, useT, Var } from "@/i18n"
import { isComposingKey } from "@/lib/isComposingKey"
import { cn } from "@/lib/utils"

type PresetId = "all" | "30d" | "3m" | "12m" | "year" | "custom"

// Focus can move to another action before the activating key is released.
function preventRepeatedEnter(event: KeyboardEvent) {
  if (event.key === "Enter" && event.repeat && !isComposingKey(event))
    event.preventDefault()
}

function moveKeyboardFocus(event: MouseEvent, target?: HTMLElement) {
  if (event.detail === 0 && event.currentTarget === document.activeElement)
    target?.focus()
}

const PRESETS: ReadonlyArray<{ id: PresetId; label: string }> = [
  { id: "all", label: msg("All time") },
  { id: "30d", label: msg("Last 30 days") },
  { id: "3m", label: msg("Last 3 months") },
  { id: "12m", label: msg("Last 12 months") },
  { id: "year", label: msg("This year") },
  { id: "custom", label: msg("Custom range…") },
]

interface SelectedSubject {
  id: string
  name: string
}

interface InsightScopeControlsProps {
  generating: boolean
  /** Invoked with the assembled scope; an empty scope means the whole graph. */
  onGenerate: (scope: InsightScopeInput) => void
  /** Daily on-demand generation cap status; disables Generate when limited. */
  rateLimit?: InsightRateLimitStatus
}

// startOfDayISO / nextDayISO convert a yyyy-mm-dd date-input value into RFC3339
// instants. The window is half-open [start, end), so an inclusive "to" day is
// expressed as the start of the following day.
function startOfDayISO(value: string): string | undefined {
  if (!value) return undefined
  const d = new Date(`${value}T00:00:00`)
  return Number.isNaN(d.getTime()) ? undefined : d.toISOString()
}
function nextDayISO(value: string): string | undefined {
  if (!value) return undefined
  const d = new Date(`${value}T00:00:00`)
  if (Number.isNaN(d.getTime())) return undefined
  d.setDate(d.getDate() + 1)
  return d.toISOString()
}

// presetWindow returns the [start, end) instants for a relative preset, anchored
// to now. "all"/"custom" return no window (custom is driven by the date inputs).
function presetWindow(id: PresetId): { start?: string; end?: string } {
  if (id === "all" || id === "custom") return {}
  const now = new Date()
  const end = now.toISOString()
  const start = new Date(now)
  switch (id) {
    case "30d":
      start.setDate(start.getDate() - 30)
      break
    case "3m":
      start.setMonth(start.getMonth() - 3)
      break
    case "12m":
      start.setFullYear(start.getFullYear() - 1)
      break
    case "year":
      return { start: new Date(now.getFullYear(), 0, 1).toISOString(), end }
  }
  return { start: start.toISOString(), end }
}

/**
 * Controls for scoping a generated memory insight report to a time window
 * and/or a chosen group of subjects. Assembles an InsightScopeInput and hands it
 * to `onGenerate`; an unchanged "All time" + no topics yields a whole-graph
 * report (back-compatible empty scope).
 */
const InsightScopeControls: Component<InsightScopeControlsProps> = (props) => {
  const t = useT()
  const subjects = useTopSubjects()
  let timeframeTrigger: HTMLElement | undefined
  let topicsTrigger: HTMLElement | undefined
  let filterInput: HTMLInputElement | undefined
  let chips: HTMLDivElement | undefined

  const [preset, setPreset] = createSignal<PresetId>("all")
  const [customStart, setCustomStart] = createSignal("")
  const [customEnd, setCustomEnd] = createSignal("")
  const [selected, setSelected] = createSignal<SelectedSubject[]>([])
  const [labelOverride, setLabelOverride] = createSignal("")
  const [subjectQuery, setSubjectQuery] = createSignal("")

  const presetLabel = createMemo(
    () => PRESETS.find((p) => p.id === preset())?.label ?? "All time"
  )

  const window = createMemo((): { start?: string; end?: string } => {
    if (preset() === "custom") {
      return {
        start: startOfDayISO(customStart()),
        end: nextDayISO(customEnd()),
      }
    }
    return presetWindow(preset())
  })

  const hasWindow = createMemo(() => {
    const w = window()
    return Boolean(w.start || w.end)
  })

  // A short, human label suggested from the current selection — used when the
  // user hasn't typed their own. Kept readable for the history list.
  const autoLabel = createMemo(() => {
    const parts: string[] = []
    if (preset() === "custom") {
      if (customStart() || customEnd()) {
        parts.push(`${customStart() || "…"} – ${customEnd() || "now"}`)
      }
    } else if (preset() !== "all") {
      parts.push(presetLabel())
    }
    const sel = selected()
    if (sel.length === 1) parts.push(sel[0].name)
    else if (sel.length > 1) parts.push(`${sel.length} topics`)
    return parts.join(" · ")
  })

  const isWholeGraph = createMemo(() => !hasWindow() && selected().length === 0)

  const customInvalid = createMemo(() => {
    if (preset() !== "custom") return false
    const s = startOfDayISO(customStart())
    const e = nextDayISO(customEnd())
    return Boolean(s && e && s >= e)
  })

  // Daily on-demand generation cap (mirrors the backend; the 429 is authoritative).
  const rateLimited = createMemo(() => props.rateLimit?.limited === true)
  const remaining = createMemo(
    () => props.rateLimit?.remaining ?? DAILY_ON_DEMAND_INSIGHT_LIMIT
  )
  const used = createMemo(() => props.rateLimit?.used ?? 0)
  const resetPhrase = createMemo(() =>
    describeRateLimitReset(props.rateLimit?.resetsAt)
  )

  const scope = createMemo((): InsightScopeInput => {
    const w = window()
    const label = (labelOverride().trim() || autoLabel()).trim()
    return {
      start: w.start,
      end: w.end,
      subjectIds: selected().map((s) => s.id),
      label: label || undefined,
    }
  })

  const toggleSubject = (id: string, name: string) => {
    setSelected((prev) =>
      prev.some((s) => s.id === id)
        ? prev.filter((s) => s.id !== id)
        : [...prev, { id, name }]
    )
  }

  const filteredSubjects = createMemo(() => {
    const q = subjectQuery().trim().toLowerCase()
    const all = subjects.subjects()
    if (!q) return all
    return all.filter((s) => s.subjectText.toLowerCase().includes(q))
  })

  const resetScope = (event: MouseEvent) => {
    moveKeyboardFocus(event, timeframeTrigger)
    setPreset("all")
    setCustomStart("")
    setCustomEnd("")
    setSelected([])
    setLabelOverride("")
  }

  return (
    <section
      class="rounded-xl border border-border bg-card/60 p-3 shadow-surface"
      aria-label={t(msg("Insight scope"))}
    >
      <div class="flex flex-wrap items-center gap-2">
        {/* Timeframe */}
        <Popover>
          <PopoverTrigger
            as={Button}
            ref={(element: HTMLElement) => {
              timeframeTrigger = element
            }}
            onKeyDown={preventRepeatedEnter}
            variant="outline"
            size="sm"
            class={cn(
              "gap-1.5",
              hasWindow() && "border-primary/50 text-foreground"
            )}
          >
            <CalendarRange class="h-4 w-4 text-primary/80" aria-hidden="true" />
            <span>{t(presetLabel())}</span>
            <ChevronDown class="h-3.5 w-3.5 opacity-60" aria-hidden="true" />
          </PopoverTrigger>
          <PopoverContent class="w-56 p-1.5">
            <div role="listbox" aria-label={t(msg("Timeframe"))}>
              <For each={PRESETS}>
                {(p) => (
                  <button
                    type="button"
                    role="option"
                    aria-selected={preset() === p.id ? "true" : "false"}
                    onClick={() => setPreset(p.id)}
                    class={cn(
                      "flex w-full items-center justify-between rounded-md px-2.5 py-1.5 text-left text-sm transition-colors hover:bg-muted",
                      preset() === p.id
                        ? "font-medium text-foreground"
                        : "text-muted-foreground"
                    )}
                  >
                    <span>{t(p.label)}</span>
                    <Show when={preset() === p.id}>
                      <Check class="h-4 w-4 text-primary" aria-hidden="true" />
                    </Show>
                  </button>
                )}
              </For>
            </div>
          </PopoverContent>
        </Popover>

        {/* Subjects */}
        <Popover>
          <PopoverTrigger
            as={Button}
            ref={(element: HTMLElement) => {
              topicsTrigger = element
            }}
            onKeyDown={preventRepeatedEnter}
            variant="outline"
            size="sm"
            class={cn(
              "gap-1.5",
              selected().length > 0 && "border-primary/50 text-foreground"
            )}
          >
            <Tags class="h-4 w-4 text-primary/80" aria-hidden="true" />
            <span>
              {selected().length > 0 ? (
                t(msg("Topics: {{count}} selected"), {
                  count: selected().length,
                })
              ) : (
                <T>All topics</T>
              )}
            </span>
            <ChevronDown class="h-3.5 w-3.5 opacity-60" aria-hidden="true" />
          </PopoverTrigger>
          <PopoverContent class="w-72 p-0">
            <div class="border-b border-border p-2">
              <div class="flex items-center gap-2 rounded-md bg-muted/60 px-2">
                <Search
                  class="h-3.5 w-3.5 shrink-0 text-muted-foreground"
                  aria-hidden="true"
                />
                <input
                  type="text"
                  ref={(element) => {
                    filterInput = element
                  }}
                  value={subjectQuery()}
                  onInput={(e) => setSubjectQuery(e.currentTarget.value)}
                  placeholder={t(msg("Filter topics…"))}
                  aria-label={t(msg("Filter topics"))}
                  class="w-full bg-transparent py-1.5 text-sm outline-none placeholder:text-muted-foreground"
                />
              </div>
            </div>
            <div class="max-h-64 overflow-y-auto p-1">
              <Switch>
                <Match
                  when={subjects.error() && subjects.subjects().length === 0}
                >
                  <div class="px-2 py-6 text-center text-xs text-muted-foreground">
                    <p>
                      <T>Couldn't load topics.</T>
                    </p>
                    <button
                      type="button"
                      onClick={() => subjects.refetch()}
                      class="mt-1 font-medium text-primary underline hover:decoration-2"
                    >
                      <T>Retry</T>
                    </button>
                  </div>
                </Match>
                <Match when={subjects.isLoading()}>
                  <div class="flex items-center justify-center gap-2 py-6 text-xs text-muted-foreground">
                    <Loader2 class="h-3.5 w-3.5 animate-spin" />
                    <T>Loading topics…</T>
                  </div>
                </Match>
                <Match when={filteredSubjects().length === 0}>
                  <p class="px-2 py-6 text-center text-xs text-muted-foreground">
                    <T>No topics match.</T>
                  </p>
                </Match>
                <Match when={true}>
                  <For each={filteredSubjects()}>
                    {(s) => {
                      const checked = () =>
                        selected().some((sel) => sel.id === s.id)
                      return (
                        <button
                          type="button"
                          role="menuitemcheckbox"
                          onKeyDown={preventRepeatedEnter}
                          aria-checked={checked() ? "true" : "false"}
                          onClick={() => toggleSubject(s.id, s.subjectText)}
                          class="flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-left text-sm text-muted-foreground transition-colors hover:bg-muted"
                        >
                          <span
                            class={cn(
                              "flex h-4 w-4 shrink-0 items-center justify-center rounded border",
                              checked()
                                ? "border-primary bg-primary text-primary-foreground"
                                : "border-border"
                            )}
                          >
                            <Show when={checked()}>
                              <Check class="h-3 w-3" aria-hidden="true" />
                            </Show>
                          </span>
                          <span class="truncate text-foreground">
                            {s.subjectText}
                          </span>
                        </button>
                      )
                    }}
                  </For>
                  <Show when={subjects.hasNextPage()}>
                    <button
                      type="button"
                      onClick={() => subjects.fetchNextPage()}
                      disabled={subjects.isFetchingNextPage()}
                      class="mt-1 flex w-full items-center justify-center gap-1.5 rounded-md px-2 py-1.5 text-xs text-muted-foreground transition-colors hover:bg-muted disabled:opacity-60"
                    >
                      <Show
                        when={subjects.isFetchingNextPage()}
                        fallback={
                          <span>
                            <T>Load more topics</T>
                          </span>
                        }
                      >
                        <Loader2 class="h-3.5 w-3.5 animate-spin" />
                        <T>Loading…</T>
                      </Show>
                    </button>
                  </Show>
                </Match>
              </Switch>
            </div>
            <Show when={selected().length > 0}>
              <div class="flex items-center justify-between border-t border-border px-2 py-1.5">
                <span class="text-xs text-muted-foreground">
                  <T>
                    <Var>{selected().length}</Var> selected
                  </T>
                </span>
                <button
                  type="button"
                  onClick={(event) => {
                    moveKeyboardFocus(event, filterInput)
                    setSelected([])
                  }}
                  class="text-xs font-medium text-primary underline hover:decoration-2"
                >
                  <T>Clear</T>
                </button>
              </div>
            </Show>
          </PopoverContent>
        </Popover>

        <div class="ml-auto flex items-center gap-2">
          <Show when={!isWholeGraph()}>
            <Button
              variant="ghost"
              size="sm"
              onClick={resetScope}
              class="gap-1.5 text-muted-foreground"
              title={t(msg("Clear scope (whole graph)"))}
            >
              <X class="h-3.5 w-3.5" aria-hidden="true" />
              <T>Reset</T>
            </Button>
          </Show>
          <Button
            size="sm"
            onClick={() => props.onGenerate(scope())}
            disabled={props.generating || customInvalid() || rateLimited()}
            title={
              rateLimited()
                ? t(msg("Daily limit of {{limit}} reports reached"), {
                    limit: DAILY_ON_DEMAND_INSIGHT_LIMIT,
                  })
                : isWholeGraph()
                  ? t(msg("Generate a digest over your whole memory graph"))
                  : t(msg("Generate a scoped digest"))
            }
          >
            <Show
              when={props.generating}
              fallback={
                <>
                  <Sparkles class="mr-2 h-4 w-4" aria-hidden="true" />
                  {isWholeGraph() ? <T>Generate</T> : <T>Generate scoped</T>}
                </>
              }
            >
              <Loader2 class="mr-2 h-4 w-4 animate-spin" aria-hidden="true" />
              <T>Generating…</T>
            </Show>
          </Button>
        </div>
      </div>

      {/* Custom date range */}
      <Show when={preset() === "custom"}>
        <div class="mt-3 flex flex-wrap items-end gap-3">
          <label class="flex flex-col gap-1 text-xs text-muted-foreground">
            <T>From</T>
            <Input
              type="date"
              value={customStart()}
              onInput={(e) => setCustomStart(e.currentTarget.value)}
              class="h-9 w-40"
            />
          </label>
          <label class="flex flex-col gap-1 text-xs text-muted-foreground">
            <T>To</T>
            <Input
              type="date"
              value={customEnd()}
              onInput={(e) => setCustomEnd(e.currentTarget.value)}
              class="h-9 w-40"
            />
          </label>
          <Show when={customInvalid()}>
            <p class="pb-2 text-xs text-destructive">
              <T>The start date must be before the end date.</T>
            </p>
          </Show>
        </div>
      </Show>

      {/* Selected topic chips + label */}
      <Show when={selected().length > 0}>
        <div
          ref={(element) => {
            chips = element
          }}
          class="mt-3 flex flex-wrap gap-1.5"
        >
          <For each={selected()}>
            {(s, index) => (
              <span class="inline-flex items-center gap-1 rounded-full bg-primary/10 py-0.5 pl-2.5 pr-1 text-[11px] font-medium text-foreground">
                {s.name}
                <button
                  ref={removesListItem}
                  type="button"
                  onKeyDown={preventRepeatedEnter}
                  onClick={(event) => {
                    const buttons = chips?.querySelectorAll("button")
                    moveKeyboardFocus(
                      event,
                      buttons?.[index() + 1] ??
                        buttons?.[index() - 1] ??
                        topicsTrigger
                    )
                    toggleSubject(s.id, s.name)
                  }}
                  class="flex h-4 w-4 items-center justify-center rounded-full text-muted-foreground transition-colors hover:bg-primary/20 hover:text-foreground"
                  aria-label={t(msg("Remove {{name}}"), { name: s.name })}
                >
                  <X class="h-3 w-3" aria-hidden="true" />
                </button>
              </span>
            )}
          </For>
        </div>
      </Show>

      <Show when={!isWholeGraph()}>
        <div class="mt-3 flex flex-col gap-1">
          <label
            for="insight-scope-label"
            class="text-xs text-muted-foreground"
          >
            <T>Label</T>{" "}
            <span class="opacity-60">
              <T>(optional, shown in history)</T>
            </span>
          </label>
          <Input
            id="insight-scope-label"
            type="text"
            value={labelOverride()}
            onInput={(e) => setLabelOverride(e.currentTarget.value)}
            placeholder={autoLabel() || t(msg("e.g. Q1 2026"))}
            class="h-9 max-w-xs"
          />
        </div>
      </Show>

      {/* Daily generation cap: explain the limit and when it frees up. */}
      <Show
        when={rateLimited()}
        fallback={
          <Show when={used() > 0}>
            <p class="mt-2 text-[11px] text-muted-foreground">
              <T>
                <Var>{remaining()}</Var> of{" "}
                <Var>{DAILY_ON_DEMAND_INSIGHT_LIMIT}</Var> daily reports
                remaining. The limit keeps synthesis fast and affordable for
                everyone.
              </T>
            </p>
          </Show>
        }
      >
        <div
          role="status"
          class="mt-3 flex items-start gap-2 rounded-lg border border-amber-500/40 bg-amber-500/10 px-3 py-2 text-xs text-foreground"
        >
          <Clock
            class="mt-0.5 h-3.5 w-3.5 shrink-0 text-amber-600 dark:text-amber-400"
            aria-hidden="true"
          />
          <span>
            <T>
              You've reached the daily limit of{" "}
              <Var>{DAILY_ON_DEMAND_INSIGHT_LIMIT}</Var> insight reports.
            </T>{" "}
            <Show
              when={resetPhrase()}
              fallback={<T>You can generate more soon.</T>}
            >
              <T>
                You can generate more <Var>{resetPhrase()}</Var>.
              </T>
            </Show>{" "}
            <T>Browsing your past reports below is always available.</T>
          </span>
        </div>
      </Show>
    </section>
  )
}

export default InsightScopeControls
