import { type Component, createMemo, For, Show } from "solid-js"
import { Dynamic } from "solid-js/web"
import { CalendarRange, History, Loader2, Tags } from "lucide-solid"
import { type InsightReport, scopeSummary } from "@/api/insights"
import { useInsightHistory } from "@/hooks/useInsightHistory"
import ErrorState from "@/components/ui/ErrorState"
import { msg, T, useT, Var } from "@/i18n"
import { cn } from "@/lib/utils"

interface InsightHistoryListProps {
  /** Id of the report currently shown in the panel, for highlighting. */
  activeId?: string
  onSelect: (report: InsightReport) => void
}

function formatCreatedAt(iso?: string): string {
  if (!iso) return ""
  const d = new Date(iso)
  if (Number.isNaN(d.getTime())) return ""
  return d.toLocaleDateString(undefined, {
    month: "short",
    day: "numeric",
    year: "numeric",
  })
}

function scopeIcon(report: InsightReport) {
  if ((report.scope?.subjectIds?.length ?? 0) > 0) return Tags
  if (report.scope?.start || report.scope?.end) return CalendarRange
  return History
}

/**
 * Browsable list of the user's past insight reports (newest first). Selecting a
 * row asks the parent to display it. Hidden entirely until there is more than
 * one report, so a brand-new user with a single report sees no empty history.
 */
const InsightHistoryList: Component<InsightHistoryListProps> = (props) => {
  const t = useT()
  const history = useInsightHistory()
  const reports = createMemo(() => history.reports())
  const reportKeys = createMemo(() => reports().map((report) => report.id))
  const reportsByKey = createMemo(
    () => new Map(reports().map((report) => [report.id, report]))
  )

  return (
    <Show
      when={history.isError() && reports().length === 0}
      fallback={
        <Show when={!history.isLoading() && reports().length > 1}>
          <section class="space-y-2 border-t border-border pt-4">
            <div class="flex items-center gap-2 text-muted-foreground">
              <History class="h-3.5 w-3.5 text-primary/80" aria-hidden="true" />
              <h3 class="text-[11px] font-semibold uppercase tracking-wide">
                <T>Past reports</T>
              </h3>
            </div>
            <ul class="space-y-1.5">
              <For each={reportKeys()}>
                {(reportId) => {
                  const report = () => reportsByKey().get(reportId)!
                  const isActive = () => report().id === props.activeId
                  return (
                    <li>
                      <button
                        type="button"
                        aria-current={isActive() ? "true" : undefined}
                        onClick={() => props.onSelect(report())}
                        class={cn(
                          "flex w-full items-center gap-3 rounded-lg border p-2.5 text-left transition-colors",
                          isActive()
                            ? "border-primary/50 bg-primary/5"
                            : "border-border bg-card hover:bg-muted/50"
                        )}
                      >
                        <span
                          class={cn(
                            "flex h-8 w-8 shrink-0 items-center justify-center rounded-md",
                            isActive()
                              ? "bg-primary/15 text-primary"
                              : "bg-muted text-muted-foreground"
                          )}
                        >
                          <Dynamic
                            component={scopeIcon(report())}
                            class="h-4 w-4"
                            aria-hidden="true"
                          />
                        </span>
                        <span class="min-w-0 flex-1">
                          <span class="block truncate text-sm font-medium text-foreground">
                            {report().title || scopeSummary(report())}
                          </span>
                          <span class="mt-0.5 flex flex-wrap items-center gap-x-2 text-[11px] text-muted-foreground">
                            <span class="truncate">
                              {scopeSummary(report())}
                            </span>
                            <Show when={report().highlights.stats.memories > 0}>
                              <span aria-hidden="true">·</span>
                              <span>
                                <T>
                                  <Var>
                                    {report().highlights.stats.memories}
                                  </Var>{" "}
                                  memories
                                </T>
                              </span>
                            </Show>
                            <Show when={formatCreatedAt(report().createdAt)}>
                              <span aria-hidden="true">·</span>
                              <span>{formatCreatedAt(report().createdAt)}</span>
                            </Show>
                          </span>
                        </span>
                      </button>
                    </li>
                  )
                }}
              </For>
            </ul>
            <Show when={history.hasNextPage()}>
              <button
                type="button"
                onClick={() => history.fetchNextPage()}
                disabled={history.isFetchingNextPage()}
                class="flex w-full items-center justify-center gap-1.5 rounded-md py-1.5 text-xs text-muted-foreground transition-colors hover:bg-muted disabled:opacity-60"
              >
                <Show
                  when={history.isFetchingNextPage()}
                  fallback={
                    <span>
                      <T>Load older reports</T>
                    </span>
                  }
                >
                  <Loader2
                    class="h-3.5 w-3.5 animate-spin"
                    aria-hidden="true"
                  />
                  <T>Loading…</T>
                </Show>
              </button>
            </Show>
          </section>
        </Show>
      }
    >
      <section class="space-y-2 border-t border-border pt-4">
        <div class="flex items-center gap-2 text-muted-foreground">
          <History class="h-3.5 w-3.5 text-primary/80" aria-hidden="true" />
          <h3 class="text-[11px] font-semibold uppercase tracking-wide">
            <T>Past reports</T>
          </h3>
        </div>
        <ErrorState
          title={t(msg("Couldn't load past reports"))}
          message={t(
            msg(
              "Something went wrong fetching your report history. Check your connection and try again."
            )
          )}
          onRetry={() => history.refetch()}
        />
      </section>
    </Show>
  )
}

export default InsightHistoryList
