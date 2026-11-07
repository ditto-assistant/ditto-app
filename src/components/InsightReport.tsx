import { type Component, createMemo, For, Show } from "solid-js"
import { Clock, Gem, Layers, Share2, Sparkles } from "lucide-solid"
import {
  coveragePhrase,
  type InsightReport as InsightReportData,
  recencyLabel,
} from "@/api/insights"
import { msg, T, useT, Var } from "@/i18n"

interface InsightReportProps {
  report: InsightReportData
  /** Trims themes/bridges for embedding in tight spaces (e.g. import screen). */
  compact?: boolean
  /** When provided, theme subject chips become buttons that open the subject. */
  onOpenSubject?: (id: string, name: string) => void
}

function formatMonthYear(iso?: string): string {
  if (!iso) return ""
  const d = new Date(iso)
  if (Number.isNaN(d.getTime())) return ""
  return d.toLocaleDateString(undefined, { month: "short", year: "numeric" })
}

// Format a "YYYY-MM" timeline bucket (the backend's busiest-month key) as a
// short label. Built as a UTC instant so the month never slips for users west
// of GMT.
function formatYearMonth(ym?: string): string {
  if (!ym) return ""
  const m = /^(\d{4})-(\d{2})$/.exec(ym)
  if (!m) return ""
  const d = new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1, 1))
  if (Number.isNaN(d.getTime())) return ""
  return d.toLocaleDateString(undefined, {
    month: "short",
    year: "numeric",
    timeZone: "UTC",
  })
}

const SourceChip: Component<{ source: string }> = (props) => (
  <span class="inline-flex items-center rounded-full bg-muted px-2 py-0.5 text-[11px] font-medium text-muted-foreground">
    {props.source}
  </span>
)

/** Presentational render of a synthesized, cited memory insight report. */
const InsightReport: Component<InsightReportProps> = (props) => {
  const t = useT()
  const h = createMemo(() => props.report.highlights)
  const stats = createMemo(() => h().stats)
  const themes = createMemo(() => {
    const all = h().themes
    return props.compact ? all.slice(0, 4) : all
  })
  const bridges = createMemo(() => {
    const b = h().bridges
    return props.compact ? b.slice(0, 4) : b
  })
  const span = createMemo(() => {
    const e = formatMonthYear(stats().earliest)
    const l = formatMonthYear(stats().latest)
    if (e && l && e !== l) return `${e} – ${l}`
    return e || l || ""
  })
  // Honest "N themes across all M topics" line under the Themes header. Hidden
  // in compact embeds, where themes are trimmed to 4 and the full count would
  // mismatch what's rendered.
  const coverage = createMemo(() =>
    props.compact ? "" : coveragePhrase(props.report)
  )
  // Niche long-tail topics (big-graph reports only); never shown compact.
  const distinctive = createMemo(() => (props.compact ? [] : h().distinctive))
  // "Busiest in <month>" caption for the timeline.
  const busiest = createMemo(() => {
    const a = h().activity
    const label = formatYearMonth(a.busiestMonth)
    if (!label) return ""
    return a.busiestMonthPairs > 0
      ? t(msg("Busiest in {{month}} — {{count}} memories"), {
          month: label,
          count: a.busiestMonthPairs.toLocaleString(),
        })
      : t(msg("Busiest in {{month}}"), { month: label })
  })

  return (
    <div class="space-y-5">
      {/* Header */}
      <div class="space-y-1.5">
        <div class="flex items-center gap-2 text-primary">
          <Sparkles class="h-4 w-4" aria-hidden="true" />
          <span class="text-[10px] font-semibold uppercase tracking-wide">
            <T>Memory insight</T>
          </span>
        </div>
        <h2 class="font-serif text-xl font-bold leading-tight text-foreground">
          {props.report.title}
        </h2>
        <Show when={props.report.summary}>
          <p class="text-sm leading-relaxed text-muted-foreground">
            {props.report.summary}
          </p>
        </Show>
      </div>

      {/* Stats */}
      <div class="grid grid-cols-2 gap-2 sm:grid-cols-4">
        <Stat label={t(msg("Memories"))} value={stats().memories} />
        <Stat label={t(msg("Subjects"))} value={stats().subjects} />
        <Stat label={t(msg("Sources"))} value={stats().sources} />
        <Show
          when={stats().mergedConcepts > 0}
          fallback={<Stat label={t(msg("Span"))} value={span() || "—"} />}
        >
          <Stat
            label={t(msg("Concepts unified"))}
            value={stats().mergedConcepts}
          />
        </Show>
      </div>
      <Show when={stats().mergedConcepts > 0 && span()}>
        <p class="-mt-3 text-[11px] text-muted-foreground">{span()}</p>
      </Show>

      {/* Cross-source bridges — the connections only the converged graph reveals */}
      <Show when={bridges().length > 0}>
        <section class="space-y-2">
          <SectionHeader
            icon={Share2}
            label={t(msg("Connections across your sources"))}
          />
          <div class="space-y-2">
            <For each={bridges()}>
              {(b) => (
                <div class="rounded-lg border border-border bg-card p-3 shadow-surface">
                  <div class="flex flex-wrap items-center gap-2">
                    <span class="text-sm font-semibold text-foreground">
                      {b.subject}
                    </span>
                    <For each={b.sources}>
                      {(src) => <SourceChip source={src} />}
                    </For>
                  </div>
                  <Show when={b.blurb}>
                    <p class="mt-1 text-xs leading-relaxed text-muted-foreground">
                      {b.blurb}
                    </p>
                  </Show>
                </div>
              )}
            </For>
          </div>
        </section>
      </Show>

      {/* Themes */}
      <Show when={themes().length > 0}>
        <section class="space-y-2">
          <SectionHeader icon={Layers} label={t(msg("Themes"))} />
          {/* Honest coverage line — what fraction of the graph these themes span */}
          <Show when={coverage()}>
            <p class="-mt-1 text-[11px] text-muted-foreground">{coverage()}</p>
          </Show>
          <div class="grid gap-2 sm:grid-cols-2">
            <For each={themes()}>
              {(theme) => (
                <div class="rounded-lg border border-border bg-card p-3 shadow-surface">
                  <div class="flex items-baseline justify-between gap-2">
                    <span class="flex min-w-0 items-baseline gap-1.5">
                      <span class="truncate text-sm font-semibold text-foreground">
                        {theme.label}
                      </span>
                      <Show when={recencyLabel(theme.recency)}>
                        {(label) => (
                          <RecencyBadge
                            recency={theme.recency ?? ""}
                            label={label()}
                          />
                        )}
                      </Show>
                    </span>
                    <span class="shrink-0 text-[10px] uppercase tracking-wide text-muted-foreground">
                      <T>
                        <Var>{theme.pairCount}</Var> memories
                      </T>
                    </span>
                  </div>
                  <Show when={theme.blurb}>
                    <p class="mt-1 text-xs leading-relaxed text-muted-foreground">
                      {theme.blurb}
                    </p>
                  </Show>
                  <div class="mt-2 flex flex-wrap gap-1">
                    <For each={theme.subjectTexts}>
                      {(text, i) => (
                        <Show
                          when={props.onOpenSubject && theme.subjectIds[i()]}
                          fallback={<SubjectChip text={text} />}
                        >
                          <button
                            type="button"
                            class="rounded-full bg-muted px-2 py-0.5 text-[11px] text-muted-foreground transition-colors hover:bg-primary/15 hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/50"
                            onClick={() =>
                              props.onOpenSubject?.(theme.subjectIds[i()], text)
                            }
                          >
                            {text}
                          </button>
                        </Show>
                      )}
                    </For>
                  </div>
                </div>
              )}
            </For>
          </div>
        </section>
      </Show>

      {/* Distinctive topics — niche, personal long-tail topics the high-frequency
          themes miss. Big-graph reports only; hidden in compact embeds. */}
      <Show when={distinctive().length > 0}>
        <section class="space-y-2">
          <SectionHeader icon={Gem} label={t(msg("Distinctive to you"))} />
          <div class="space-y-2">
            <For each={distinctive()}>
              {(d) => (
                <div class="rounded-lg border border-border bg-card p-3 shadow-surface">
                  <div class="flex items-baseline justify-between gap-2">
                    <Show
                      when={props.onOpenSubject && d.subjectId}
                      fallback={
                        <span class="min-w-0 truncate text-sm font-semibold text-foreground">
                          {d.subject}
                        </span>
                      }
                    >
                      <button
                        type="button"
                        class="min-w-0 truncate text-left text-sm font-semibold text-foreground transition-colors hover:text-primary"
                        onClick={() =>
                          props.onOpenSubject?.(d.subjectId, d.subject)
                        }
                      >
                        {d.subject}
                      </button>
                    </Show>
                    <span class="shrink-0 text-[10px] uppercase tracking-wide text-muted-foreground">
                      <T>
                        <Var>{d.pairCount}</Var> memories
                      </T>
                    </span>
                  </div>
                  <Show when={d.description}>
                    <p class="mt-1 text-xs leading-relaxed text-muted-foreground">
                      {d.description}
                    </p>
                  </Show>
                </div>
              )}
            </For>
          </div>
        </section>
      </Show>

      {/* Source mix */}
      <Show when={h().sourceMix.length > 0}>
        <section class="space-y-2">
          <SectionHeader icon={Sparkles} label={t(msg("Where it came from"))} />
          <SourceMixBars sources={h().sourceMix} />
        </section>
      </Show>

      {/* Timeline */}
      <Show when={!props.compact && h().timeline.length > 1}>
        <section class="space-y-2">
          <SectionHeader icon={Clock} label={t(msg("Over time"))} />
          {/* Busiest stretch, surfaced from the activity highlights */}
          <Show when={busiest()}>
            <p class="-mt-1 text-[11px] text-muted-foreground">{busiest()}</p>
          </Show>
          <Timeline timeline={h().timeline} />
        </section>
      </Show>
    </div>
  )
}

export default InsightReport

const SectionHeader: Component<{
  icon: typeof Share2
  label: string
}> = (props) => (
  <div class="flex items-center gap-2 text-muted-foreground">
    <props.icon class="h-3.5 w-3.5 text-primary/80" aria-hidden="true" />
    <h3 class="text-[11px] font-semibold uppercase tracking-wide">
      {props.label}
    </h3>
  </div>
)

const Stat: Component<{ label: string; value: string | number }> = (props) => {
  // Numeric stats are short and stay big/bold on one line. String values (the
  // date-range span) are wider, so they wrap at a smaller size rather than being
  // clipped with an ellipsis.
  const isText = () => typeof props.value === "string"
  return (
    <div class="rounded-md border border-border bg-muted/20 p-2.5">
      <p class="text-[10px] uppercase tracking-wide text-muted-foreground">
        {props.label}
      </p>
      <p
        class={[
          "mt-0.5 font-serif font-bold text-foreground",
          {
            "truncate text-lg": !isText(),
            "flex min-h-[1.75rem] items-center text-sm leading-tight break-words":
              isText(),
          },
        ]}
      >
        {props.value}
      </p>
    </div>
  )
}

// Small badge marking a theme's recency: "Emerging" (mostly recent activity,
// primary tint) or "Core" (long-standing, muted). Steady themes render no badge.
const RecencyBadge: Component<{ recency: string; label: string }> = (props) => (
  <span
    class={[
      "shrink-0 rounded-full px-1.5 py-0.5 text-[9px] font-semibold uppercase tracking-wide",
      {
        "bg-primary/15 text-primary": props.recency === "emerging",
        "bg-muted text-muted-foreground": props.recency === "core",
      },
    ]}
  >
    {props.label}
  </span>
)

const SubjectChip: Component<{ text: string }> = (props) => (
  <span class="rounded-full bg-muted px-2 py-0.5 text-[11px] text-muted-foreground">
    {props.text}
  </span>
)

const SourceMixBars: Component<{
  sources: { source: string; pairs: number }[]
}> = (props) => {
  const max = createMemo(() =>
    Math.max(1, ...props.sources.map((s) => s.pairs))
  )
  return (
    <div class="space-y-1.5">
      <For each={props.sources}>
        {(s) => (
          <div class="flex items-center gap-2 text-xs">
            <span class="w-24 shrink-0 truncate text-muted-foreground">
              {s.source}
            </span>
            <div class="h-2 flex-1 overflow-hidden rounded-full bg-muted">
              <div
                class="h-full rounded-full bg-primary/70"
                style={{ width: `${Math.round((s.pairs / max()) * 100)}%` }}
              />
            </div>
            <span class="w-10 shrink-0 text-right font-mono text-[11px] text-muted-foreground">
              {s.pairs}
            </span>
          </div>
        )}
      </For>
    </div>
  )
}

const Timeline: Component<{
  timeline: { month: string; pairs: number }[]
}> = (props) => {
  const months = createMemo(() => props.timeline.slice(-18))
  const max = createMemo(() => Math.max(1, ...months().map((m) => m.pairs)))
  return (
    <div>
      <div class="flex h-16 items-end gap-0.5">
        <For each={months()}>
          {(m) => (
            <div
              class="flex-1 rounded-sm bg-primary/55"
              style={{ height: `${Math.max(4, (m.pairs / max()) * 100)}%` }}
              title={`${m.month}: ${m.pairs}`}
            />
          )}
        </For>
      </div>
      <Show when={months().length > 0}>
        <div class="mt-1 flex justify-between text-[10px] text-muted-foreground">
          <span>{months()[0].month}</span>
          <span>{months()[months().length - 1].month}</span>
        </div>
      </Show>
    </div>
  )
}
