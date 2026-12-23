import {
  type Component,
  createMemo,
  createSignal,
  Match,
  Show,
  snapshot,
  Switch,
} from "solid-js"
import { AlertTriangle, Clock, Loader2, Sparkles } from "lucide-solid"
import {
  type InsightReport as InsightReportData,
  type InsightScopeInput,
  isWholeGraphScope,
  scopeSummary,
} from "@/api/insights"
import ErrorState from "@/components/ui/ErrorState"
import InsightReport from "@/components/InsightReport"
import InsightHistoryList from "@/components/memories/InsightHistoryList"
import InsightScopeControls from "@/components/memories/InsightScopeControls"
import { useInsightReport } from "@/hooks/useInsightReport"
import { useInsightRateLimit } from "@/hooks/useInsightRateLimit"
import { useSelectedKgWritable } from "@/hooks/useAccessibleKnowledgeGraphs"
import { setActiveSubject, setMemoriesTab } from "@/hooks/useHomeScreen"
import { msg, T, useT, Var } from "@/i18n"

function formatCreatedAt(iso?: string): string {
  if (!iso) return ""
  const d = new Date(iso)
  if (Number.isNaN(d.getTime())) return ""
  // Guard against a zero/unset timestamp (e.g. Go's 0001-01-01 zero time), which
  // is a valid date but would render nonsensically as "Generated Dec 31, 1".
  if (d.getFullYear() < 2000) return ""
  return d.toLocaleDateString(undefined, {
    month: "short",
    day: "numeric",
    year: "numeric",
  })
}

/**
 * "Memory" sub-page of the Insights tab. Lets the user generate a digest scoped
 * to a time window and/or subject group, view the resulting (or latest) report,
 * and browse past reports. A locally-selected report overrides the latest so
 * history browsing and fresh generations both drive the same panel.
 */
const MemoryInsightsView: Component = () => {
  const t = useT()
  const insight = useInsightReport()
  const rateLimit = useInsightRateLimit()
  // A subscribed graph is read-only: hide the generate controls (the owner's
  // reports still show below).
  const writable = useSelectedKgWritable()

  // null = follow the latest report; otherwise show this specific report (a
  // freshly generated one or a pick from history).
  const [selected, setSelected] = createSignal<InsightReportData | null>(null)

  const displayed = createMemo(() => selected() ?? insight.report())

  const handleGenerate = async (scope: InsightScopeInput) => {
    const rep = await insight.generate(
      isWholeGraphScope(scope) ? undefined : scope
    )
    if (rep) setSelected(rep)
  }

  return (
    <div class="native-bottom-reachability-scroll h-full min-h-0 overflow-y-auto">
      <div class="mx-auto max-w-3xl space-y-4 px-4 py-5">
        <Show when={writable()}>
          <InsightScopeControls
            generating={insight.generating()}
            onGenerate={(scope) => void handleGenerate(scope)}
            rateLimit={rateLimit.status()}
          />
        </Show>

        <Show
          when={!insight.isLoading()}
          fallback={
            <div class="flex h-40 items-center justify-center text-sm text-muted-foreground">
              <Loader2 class="mr-2 h-4 w-4 animate-spin" aria-hidden="true" />
              <T>Loading your insights…</T>
            </div>
          }
        >
          <Show
            when={displayed()}
            fallback={
              <Show
                when={insight.error()}
                fallback={
                  <div class="flex flex-col items-center justify-center gap-3 py-16 text-center">
                    <Sparkles
                      class="h-8 w-8 text-primary/70"
                      aria-hidden="true"
                    />
                    <p class="font-serif text-lg font-semibold text-foreground">
                      <T>No insight report yet</T>
                    </p>
                    <p class="max-w-sm text-sm text-muted-foreground">
                      <T>
                        Generate a synthesized, cited digest of what Ditto has
                        learned across your memories — the themes, connections,
                        and where they come from. Use the controls above to
                        cover everything, a time window, or a group of topics.
                      </T>
                    </p>
                  </div>
                }
              >
                <ErrorState
                  title={t(msg("Couldn't load your insights"))}
                  message={t(
                    msg(
                      "Something went wrong fetching your latest insight report."
                    )
                  )}
                  onRetry={() => void insight.refetch()}
                />
              </Show>
            }
          >
            {(report) => (
              <div class="space-y-4">
                {/* What this report covers + when it was generated */}
                <div class="flex flex-wrap items-center justify-between gap-2">
                  <span class="inline-flex items-center gap-1.5 rounded-full bg-muted px-2.5 py-1 text-[11px] font-medium text-muted-foreground">
                    {scopeSummary(report())}
                  </span>
                  <Show
                    when={
                      report().status === "ready" &&
                      formatCreatedAt(report().createdAt)
                    }
                  >
                    <span class="inline-flex items-center gap-1 text-[11px] text-muted-foreground">
                      <Clock class="h-3 w-3" aria-hidden="true" />
                      <T>
                        Generated{" "}
                        <Var>{formatCreatedAt(report().createdAt)}</Var>
                      </T>
                    </span>
                  </Show>
                </div>

                <Switch>
                  {/* Async build in progress — poll keeps generating() true. */}
                  <Match when={report().status === "pending"}>
                    <div class="flex flex-col items-center justify-center gap-3 rounded-xl border border-border bg-card py-16 text-center">
                      <Loader2
                        class="h-7 w-7 animate-spin text-primary"
                        aria-hidden="true"
                      />
                      <p class="font-serif text-lg font-semibold text-foreground">
                        <T>Building your insights…</T>
                      </p>
                      <p class="max-w-sm text-sm text-muted-foreground">
                        <T>
                          Ditto is reading across your memories, clustering
                          topics, and writing up what it finds. This can take a
                          little while on a large memory graph.
                        </T>
                      </p>
                    </div>
                  </Match>

                  {/* Build failed — surface the reason and let them retry above. */}
                  <Match when={report().status === "failed"}>
                    <div class="flex flex-col items-center justify-center gap-3 rounded-xl border border-destructive/30 bg-destructive/5 py-16 text-center">
                      <AlertTriangle
                        class="h-7 w-7 text-destructive"
                        aria-hidden="true"
                      />
                      <p class="font-serif text-lg font-semibold text-foreground">
                        <T>Couldn't build this report</T>
                      </p>
                      <p class="max-w-sm text-sm text-muted-foreground">
                        {report().error ? (
                          `${report().error}.`
                        ) : (
                          <T>Something went wrong while generating insights.</T>
                        )}{" "}
                        <T>Try again with the controls above.</T>
                      </p>
                    </div>
                  </Match>

                  <Match when={report().status === "ready"}>
                    <InsightReport
                      report={report()}
                      onOpenSubject={(id, name) => {
                        setActiveSubject({ id, name })
                        setMemoriesTab("subjects")
                      }}
                    />

                    <InsightHistoryList
                      activeId={report().id}
                      onSelect={(r) => setSelected(snapshot(r))}
                    />
                  </Match>
                </Switch>
              </div>
            )}
          </Show>
        </Show>
      </div>
    </div>
  )
}

export default MemoryInsightsView
