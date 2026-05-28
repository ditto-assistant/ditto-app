import { type Component, Show } from "solid-js"
import { ArrowLeft, Loader2, RefreshCw, Sparkles } from "lucide-solid"
import { Button } from "@/components/ui/button"
import InsightReport from "@/components/InsightReport"
import { useInsightReport } from "@/hooks/useInsightReport"
import { requestMainAgent, requestSubjectView } from "@/hooks/useHomeScreen"

/**
 * Full-page surface showing the user's latest synthesized memory insight
 * report, with a Refresh action that regenerates it over the current graph.
 */
const InsightsSurface: Component = () => {
  const insight = useInsightReport()

  return (
    <section
      class="main-surface-shell"
      aria-label="Insights"
      data-main-surface="insights"
    >
      <div class="main-surface-header">
        <div class="flex min-w-0 items-center gap-3">
          <Button
            variant="ghost"
            size="icon"
            class="h-9 w-9 rounded-full"
            onClick={requestMainAgent}
            aria-label="Back to chat"
            title="Back to chat"
          >
            <ArrowLeft class="h-4 w-4 text-primary" />
          </Button>
          <Sparkles class="h-5 w-5 text-primary" />
          <div class="min-w-0">
            <p class="text-[10px] font-semibold uppercase tracking-wide text-muted-foreground">
              Memory
            </p>
            <h1 class="truncate font-serif text-xl font-bold text-foreground">
              Insights
            </h1>
          </div>
        </div>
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
            <Loader2 class="mr-2 h-4 w-4 animate-spin" aria-hidden="true" />
            Generating…
          </Show>
        </Button>
      </div>

      <div class="main-surface-body overflow-y-auto">
        <div class="mx-auto max-w-3xl px-4 py-6">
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
                  <Sparkles
                    class="h-8 w-8 text-primary/70"
                    aria-hidden="true"
                  />
                  <p class="font-serif text-lg font-semibold text-foreground">
                    No insight report yet
                  </p>
                  <p class="max-w-sm text-sm text-muted-foreground">
                    Generate a synthesized, cited digest of what Ditto has
                    learned across all your memory sources.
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
                <InsightReport
                  report={report()}
                  onOpenSubject={(id, name) => requestSubjectView({ id, name })}
                />
              )}
            </Show>
          </Show>
        </div>
      </div>
    </section>
  )
}

export default InsightsSurface
