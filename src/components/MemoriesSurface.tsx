import {
  type Component,
  createEffect,
  For,
  lazy,
  Match,
  Show,
  Switch,
} from "solid-js"
import { ArrowLeft, Hash, Lightbulb, Network } from "lucide-solid"
import { SidebarErrorBoundary } from "@/components/SidebarErrorBoundary"
import AtlasPipeline from "@/components/memories/AtlasPipeline"
import InsightsView from "@/components/memories/InsightsView"
import KnowledgeGraphSelector from "@/components/memories/KnowledgeGraphSelector"
import { SubjectBrowser } from "@/components/SubjectSurface"
import {
  type MemoriesTab,
  memoriesTab,
  requestMainAgent,
  setActiveSubject,
  setMemoriesTab,
} from "@/hooks/useHomeScreen"
import { useThreads } from "@/hooks/useThreads"
import { track } from "@/lib/analytics"
import { cn } from "@/lib/utils"

// The Sigma/graphology graph bundle is large; only load it when the Map tab is
// actually viewed.
const MemoryMapView = lazy(() => import("@/components/memories/MemoryMapView"))

const TABS: ReadonlyArray<{
  id: MemoriesTab
  label: string
  icon: typeof Network
}> = [
  { id: "map", label: "Atlas", icon: Network },
  { id: "subjects", label: "Subjects", icon: Hash },
  { id: "insights", label: "Insights", icon: Lightbulb },
]

const MemoriesSurface: Component<{ embedded?: boolean }> = (props) => {
  const { activeThreadId } = useThreads()
  const activeAgentId = () => activeThreadId() ?? "main"

  createEffect(() => {
    activeAgentId()
    setActiveSubject(null)
  })

  const selectTab = (tab: MemoriesTab) => {
    if (memoriesTab() === tab) return
    setMemoriesTab(tab)
    track("memories", { action: "tab", tab })
  }

  return (
    <div
      class={cn(
        "memories-surface flex h-full min-h-0 flex-col",
        props.embedded && "memories-surface-embedded"
      )}
      data-embedded-surface={props.embedded ? "true" : undefined}
    >
      <header class="flex shrink-0 items-center gap-2 border-b border-border px-3 py-2">
        <Show when={!props.embedded}>
          <button
            type="button"
            onClick={requestMainAgent}
            class="flex h-9 w-9 shrink-0 items-center justify-center rounded-md text-muted-foreground transition-colors hover:bg-muted hover:text-foreground focus:outline-none focus:ring-2 focus:ring-primary/35"
            aria-label="Back to chat"
            title="Back to chat"
          >
            <ArrowLeft class="h-4 w-4" />
          </button>
          <h1 class="mr-1 text-sm font-semibold text-foreground">Memories</h1>
        </Show>
        <div
          role="tablist"
          aria-label="Memories views"
          class="flex items-center gap-1 rounded-lg bg-muted/60 p-1"
        >
          <For each={TABS}>
            {(tab) => (
              <button
                type="button"
                role="tab"
                aria-selected={memoriesTab() === tab.id}
                onClick={() => selectTab(tab.id)}
                class={cn(
                  "flex items-center gap-1.5 rounded-md px-3 py-1.5 text-sm font-medium transition-colors focus:outline-none focus:ring-2 focus:ring-primary/35",
                  memoriesTab() === tab.id
                    ? "bg-background text-foreground shadow-sm ring-1 ring-border/70"
                    : "text-muted-foreground hover:text-foreground"
                )}
              >
                <tab.icon class="h-4 w-4" />
                <span>{tab.label}</span>
              </button>
            )}
          </For>
        </div>
        <KnowledgeGraphSelector />
      </header>

      <AtlasPipeline agentId={activeAgentId()} />

      <div class="min-h-0 flex-1" role="tabpanel">
        <Switch>
          <Match when={memoriesTab() === "map"}>
            <SidebarErrorBoundary context="memories_map">
              <MemoryMapView agentId={activeAgentId()} />
            </SidebarErrorBoundary>
          </Match>
          <Match when={memoriesTab() === "subjects"}>
            <SidebarErrorBoundary context="memories_subjects">
              <SubjectBrowser
                agentId={activeAgentId()}
                onBack={() => setActiveSubject(null)}
              />
            </SidebarErrorBoundary>
          </Match>
          <Match when={memoriesTab() === "insights"}>
            <InsightsView agentId={activeAgentId()} />
          </Match>
        </Switch>
      </div>
    </div>
  )
}

export default MemoriesSurface
