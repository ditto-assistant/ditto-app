import { type Component, For, lazy, Match, Show, Switch } from "solid-js"
import { ArrowLeft, Hash, Lightbulb, Network, Share2 } from "lucide-solid"
import { SidebarErrorBoundary } from "@/components/SidebarErrorBoundary"
import AtlasPipeline from "@/components/memories/AtlasPipeline"
import InsightsView from "@/components/memories/InsightsView"
import { SubjectBrowser } from "@/components/SubjectSurface"
import {
  type MemoriesTab,
  memoriesTab,
  requestMainAgent,
  requestSettings,
  setActiveSubject,
  setMemoriesTab,
  setSettingsSurfaceTab,
} from "@/hooks/useHomeScreen"
import { useAtlasStatus } from "@/hooks/useAtlasStatus"
import { useMemoryCount } from "@/hooks/useMemoryCount"
import ErrorState from "@/components/ui/ErrorState"
import { msg, T, useT } from "@/i18n"
import { track } from "@/lib/analytics"
import { cn } from "@/lib/utils"

// The Sigma/graphology graph bundle is large; only load it when the Map tab is
// actually viewed.
const MemoryMapView = lazy(
  () => import("@/components/memories/MemoryGraphOverview")
)

const TABS: ReadonlyArray<{
  id: MemoriesTab
  label: string
  icon: typeof Network
}> = [
  { id: "map", label: msg("Atlas"), icon: Network },
  { id: "subjects", label: msg("Subjects"), icon: Hash },
  { id: "insights", label: msg("Insights"), icon: Lightbulb },
]

const MemoriesSurface: Component = () => {
  const t = useT()
  const atlas = useAtlasStatus()
  const memoryCount = useMemoryCount()
  // Graph-scoped emptiness: a brand-new user (or an empty graph) has no subjects
  // yet. Short-circuit on isLoading so we never read atlas.status() while the
  // query is still pending (which would suspend the surface).
  const isEmpty = () =>
    !atlas.isLoading() &&
    !memoryCount.loading &&
    (atlas.status()?.totalSubjects ?? 0) === 0 &&
    !(memoriesTab() === "map" && memoryCount.count > 0)
  // Nothing-to-show gate: only surface the error state when the fetch failed
  // AND there is no retained data — a failed background poll with data still
  // cached keeps the rendered surface instead of blowing it away.
  const isErrored = () => atlas.isError() && atlas.status() === null

  const selectTab = (tab: MemoriesTab) => {
    if (memoriesTab() === tab) return
    setMemoriesTab(tab)
    track("memories", { action: "tab", tab })
  }

  return (
    <div class="flex h-full min-h-0 flex-col bg-background">
      <header class="flex shrink-0 items-center gap-2 border-b border-border px-3 py-2">
        <button
          type="button"
          onClick={requestMainAgent}
          class="flex h-9 w-9 shrink-0 items-center justify-center rounded-md text-muted-foreground transition-colors hover:bg-muted hover:text-foreground focus:outline-none focus:ring-2 focus:ring-primary/35"
          aria-label={t(msg("Back to chat"))}
          title={t(msg("Back to chat"))}
        >
          <ArrowLeft class="h-4 w-4" />
        </button>
        <h1 class="mr-1 text-sm font-semibold text-foreground">
          <T>Memories</T>
        </h1>
        <div
          role="tablist"
          aria-label={t(msg("Memories views"))}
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
                <span>{t(tab.label)}</span>
              </button>
            )}
          </For>
        </div>
        {/* Graph selection lives in the single sidebar Graphs switcher (synced to
            ?graph=), so the Memories surface no longer has its own dropdown. */}
        {/* Sharing for the active graph also lives in Settings → Groups; surface
            it here so a user browsing their memories can share that graph (with
            a company / friends / publicly) without hunting through Settings. */}
        <button
          type="button"
          onClick={() => {
            requestSettings()
            setSettingsSurfaceTab("groups")
            track("memories", { action: "share" })
          }}
          class="ml-auto flex items-center gap-1.5 rounded-md px-2.5 py-1.5 text-sm font-medium text-muted-foreground transition-colors hover:bg-muted hover:text-foreground focus:outline-none focus:ring-2 focus:ring-primary/35"
          aria-label={t(msg("Share this workspace"))}
          title={t(msg("Share this workspace"))}
        >
          <Share2 class="h-4 w-4" />
          <span class="hidden sm:inline">
            <T>Share</T>
          </span>
        </button>
      </header>

      {/* Plain-language framing so the Atlas isn't a wall of unexplained nodes.
          Hidden once a graph is empty — the empty state does the explaining. */}
      <Show
        when={
          memoriesTab() === "map" &&
          (atlas.status()?.totalSubjects ?? 0) > 0 &&
          !isErrored()
        }
      >
        <p class="shrink-0 border-b border-border/60 px-3 py-1.5 text-xs leading-snug text-muted-foreground">
          <T>
            Your memories are grouped by topic. Each bubble is something Ditto
            has learned about you.
          </T>
        </p>
      </Show>

      <AtlasPipeline />

      <div class="min-h-0 flex-1" role="tabpanel">
        <Switch>
          <Match when={isErrored()}>
            <ErrorState
              title={t(msg("Couldn't load your memories"))}
              message={t(
                msg(
                  "Something went wrong fetching your memories. Check your connection and try again."
                )
              )}
              onRetry={() => atlas.refetch()}
            />
          </Match>
          <Match when={isEmpty()}>
            <div class="flex h-full flex-col items-center justify-center gap-3 px-6 text-center">
              <div class="flex h-12 w-12 items-center justify-center rounded-full bg-muted text-muted-foreground">
                <Network class="h-6 w-6" />
              </div>
              <p class="max-w-xs text-sm text-muted-foreground">
                <Show
                  when={memoryCount.count > 0}
                  fallback={
                    <T>Chat with Ditto and your memory map will grow here.</T>
                  }
                >
                  <T>
                    Your memories are saved. Their topics will appear here when
                    they are ready.
                  </T>
                </Show>
              </p>
              <Show when={memoryCount.count === 0}>
                <button
                  type="button"
                  onClick={requestMainAgent}
                  class="rounded-md bg-primary px-3 py-1.5 text-sm font-medium text-primary-foreground transition-colors hover:bg-primary/90 focus:outline-none focus:ring-2 focus:ring-primary/40"
                >
                  <T>Start a chat</T>
                </button>
              </Show>
            </div>
          </Match>
          <Match when={memoriesTab() === "map"}>
            <SidebarErrorBoundary context="memories_map">
              <MemoryMapView />
            </SidebarErrorBoundary>
          </Match>
          <Match when={memoriesTab() === "subjects"}>
            <SidebarErrorBoundary context="memories_subjects">
              <SubjectBrowser onBack={() => setActiveSubject(null)} />
            </SidebarErrorBoundary>
          </Match>
          <Match when={memoriesTab() === "insights"}>
            <InsightsView />
          </Match>
        </Switch>
      </div>
    </div>
  )
}

export default MemoriesSurface
