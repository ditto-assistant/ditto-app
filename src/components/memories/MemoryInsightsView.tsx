import { type Component, createMemo, createSignal, Show } from "solid-js"
import { Clock, Loader2, Sparkles } from "lucide-solid"
import {
  type InsightReport as InsightReportData,
  type InsightScopeInput,
  isWholeGraphScope,
  scopeSummary,
} from "@/api/insights"
import InsightReport from "@/components/InsightReport"
import InsightHistoryList from "@/components/memories/InsightHistoryList"
import InsightScopeControls from "@/components/memories/InsightScopeControls"
import { useInsightReport } from "@/hooks/useInsightReport"
import { useInsightRateLimit } from "@/hooks/useInsightRateLimit"
import { setActiveSubject, setMemoriesTab } from "@/hooks/useHomeScreen"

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
  const insight = useInsightReport()
  const rateLimit = useInsightRateLimit()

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
    <div class="memory-insights-view h-full min-h-0 overflow-y-auto">
      <div class="memory-insights-content mx-auto max-w-3xl space-y-4 px-4 py-5">
        <InsightScopeControls
          generating={insight.generating()}
          onGenerate={(scope) => void handleGenerate(scope)}
          rateLimit={rateLimit.status()}
        />

        <Show
          when={!insight.isLoading()}
          fallback={
            <div class="flex h-40 items-center justify-center text-sm text-muted-foreground">
              <Loader2 class="mr-2 h-4 w-4 animate-spin" aria-hidden="true" />
              Loading your insights…
            </div>
          }
        >
          <Show
            when={displayed()}
            fallback={
              <div class="flex flex-col items-center justify-center gap-3 py-16 text-center">
                <Sparkles class="h-8 w-8 text-primary/70" aria-hidden="true" />
                <p class="font-serif text-lg font-semibold text-foreground">
                  No insight report yet
                </p>
                <p class="max-w-sm text-sm text-muted-foreground">
                  Generate a synthesized, cited digest of what Ditto has learned
                  across your memories — the themes, connections, and where they
                  come from. Use the controls above to cover everything, a time
                  window, or a group of topics.
                </p>
              </div>
            }
          >
            {(report) => (
              <div class="space-y-4">
                {/* What this report covers + when it was generated */}
                <div class="flex flex-wrap items-center justify-between gap-2">
                  <span class="inline-flex items-center gap-1.5 rounded-full bg-muted px-2.5 py-1 text-[11px] font-medium text-muted-foreground">
                    {scopeSummary(report())}
                  </span>
                  <Show when={formatCreatedAt(report().createdAt)}>
                    <span class="inline-flex items-center gap-1 text-[11px] text-muted-foreground">
                      <Clock class="h-3 w-3" aria-hidden="true" />
                      Generated {formatCreatedAt(report().createdAt)}
                    </span>
                  </Show>
                </div>

                <InsightReport
                  report={report()}
                  onOpenSubject={(id, name) => {
                    setActiveSubject({ id, name })
                    setMemoriesTab("subjects")
                  }}
                />

                <InsightHistoryList
                  activeId={report().id}
                  onSelect={(r) => setSelected(r)}
                />
              </div>
            )}
          </Show>
        </Show>
      </div>
    </div>
  )
}

export default MemoryInsightsView
