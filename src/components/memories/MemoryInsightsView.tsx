import { type Component, Show } from "solid-js"
import { Loader2, RefreshCw, Sparkles } from "lucide-solid"
import { Button } from "@/components/ui/button"
import InsightReport from "@/components/InsightReport"
import { useInsightReport } from "@/hooks/useInsightReport"
import { setActiveSubject, setMemoriesTab } from "@/hooks/useHomeScreen"

/**
 * Insights subtab of the Memories surface. Reuses the shared insight-report
 * data hook + presentational component (the "insights page"), wrapped as a
 * scrollable panel with an on-demand Generate/Refresh action.
 */
const MemoryInsightsView: Component = () => {
  const insight = useInsightReport()

  return (
    <div class="h-full min-h-0 overflow-y-auto">
      <div class="mx-auto max-w-3xl px-4 py-5">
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
            when={insight.report()}
            fallback={
              <div class="flex flex-col items-center justify-center gap-3 py-16 text-center">
                <Sparkles class="h-8 w-8 text-primary/70" aria-hidden="true" />
                <p class="font-serif text-lg font-semibold text-foreground">
                  No insight report yet
                </p>
                <p class="max-w-sm text-sm text-muted-foreground">
                  Generate a synthesized, cited digest of what Ditto has learned
                  across your memories — the themes, connections, and where they
                  come from.
                </p>
                <Button
                  size="sm"
                  onClick={() => void insight.generate()}
                  disabled={insight.generating()}
                >
                  <Show
                    when={insight.generating()}
                    fallback={
                      <>
                        <Sparkles class="mr-2 h-4 w-4" aria-hidden="true" />
                        Generate insights
                      </>
                    }
                  >
                    <Loader2
                      class="mr-2 h-4 w-4 animate-spin"
                      aria-hidden="true"
                    />
                    Generating…
                  </Show>
                </Button>
              </div>
            }
          >
            {(report) => (
              <div class="space-y-4">
                <div class="flex justify-end">
                  <Button
                    variant="outline"
                    size="sm"
                    onClick={() => void insight.generate()}
                    disabled={insight.generating()}
                    title="Regenerate from your current memory graph"
                  >
                    <Show
                      when={insight.generating()}
                      fallback={
                        <>
                          <RefreshCw class="mr-2 h-4 w-4" aria-hidden="true" />
                          Refresh
                        </>
                      }
                    >
                      <Loader2
                        class="mr-2 h-4 w-4 animate-spin"
                        aria-hidden="true"
                      />
                      Generating…
                    </Show>
                  </Button>
                </div>
                <InsightReport
                  report={report()}
                  onOpenSubject={(id, name) => {
                    setActiveSubject({ id, name })
                    setMemoriesTab("subjects")
                  }}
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
