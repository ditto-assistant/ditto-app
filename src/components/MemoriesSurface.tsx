import { type Component, lazy, Match, Show, Switch } from "solid-js"
import { Network, Share2 } from "@/components/v2/V2AppIcons"
import { SidebarErrorBoundary } from "@/components/SidebarErrorBoundary"
import AtlasPipeline from "@/components/memories/AtlasPipeline"
import InsightsView from "@/components/memories/InsightsView"
import { SubjectBrowser } from "@/components/SubjectSurface"
import { V2Icon } from "@/components/v2/V2Brand"
import V2MemoryGraphFiles from "@/components/v2/V2MemoryGraphFiles"
import V2ProfileMenu from "@/components/v2/V2ProfileMenu"
import { memoriesTab, setActiveSubject } from "@/hooks/useHomeScreen"
import { useAtlasStatus } from "@/hooks/useAtlasStatus"
import { useSurfaceCoordinator } from "@/hooks/useSurfaceCoordinator"
import { useWorkspaceDirectory } from "@/hooks/useWorkspaceDirectory"
import ErrorState from "@/components/ui/ErrorState"
import { msg, T, useT } from "@/i18n"
import { track } from "@/lib/analytics"
import { cn } from "@/lib/utils"

// The Sigma/graphology graph bundle is large; only load it when the Map tab is
// actually viewed.
const MemoryMapView = lazy(() => import("@/components/memories/MemoryMapView"))

const V2MemoriesDirectory: Component<{
  totalSubjects: () => number
}> = (props) => {
  const directory = useWorkspaceDirectory()
  const surfaces = useSurfaceCoordinator()

  return (
    <section
      class="v2-depth-surface v2-memories-surface v2-memory-folder-surface"
      data-main-surface="memories"
    >
      <header class="v2-depth-header v2-memory-folder-header">
        <V2ProfileMenu />
        <span class="v2-memory-folder-title">
          <small>Files</small>
          <strong>Memories</strong>
        </span>
        <button
          type="button"
          class="v2-icon-action"
          onClick={() => surfaces.openFiles({ workspaceId: null })}
          aria-label="Back to Files"
          title="Back to Files"
        >
          <V2Icon name="back" />
        </button>
      </header>

      <div class="v2-depth-scroll v2-memory-folder-scroll">
        <header class="v2-memory-folder-summary">
          <div>
            <h1>Knowledge graphs</h1>
            <small>Open a graph to explore its connected memories.</small>
          </div>
          <span>
            {directory.isPending()
              ? "Loading"
              : `${directory.workspaces().length} ${
                  directory.workspaces().length === 1 ? "graph" : "graphs"
                }`}
          </span>
        </header>
        <V2MemoryGraphFiles activeSubjectCount={props.totalSubjects} />
      </div>
    </section>
  )
}

const MemoriesSurface: Component = () => {
  const t = useT()
  const atlas = useAtlasStatus()
  const surfaces = useSurfaceCoordinator()
  // Graph-scoped emptiness: a brand-new user (or an empty graph) has no subjects
  // yet. Short-circuit on isLoading so we never read atlas.status() while the
  // query is still pending (which would suspend the surface).
  const isEmpty = () =>
    !atlas.isLoading() && (atlas.status()?.totalSubjects ?? 0) === 0
  // Nothing-to-show gate: only surface the error state when the fetch failed
  // AND there is no retained data — a failed background poll with data still
  // cached keeps the rendered surface instead of blowing it away.
  const isErrored = () => atlas.isError() && atlas.status() === null

  // Memories is nested under Files in the shell, so "back" walks that nesting:
  // the graph returns to the subject list, and the subject list returns to Files.
  const leaveMemories = (): void => {
    if (memoriesTab() === "map") {
      surfaces.openMemories("subjects")
      return
    }
    surfaces.openFiles({ workspaceId: null })
  }

  return (
    <Show
      when={memoriesTab() === "subjects"}
      fallback={
        <div class="v2-memory-graph-route flex h-full min-h-0 flex-col bg-background">
          <header class="v2-memory-graph-header flex shrink-0 items-center gap-2 border-b border-border px-3 py-2">
            <button
              type="button"
              onClick={leaveMemories}
              class="flex h-9 w-9 shrink-0 items-center justify-center rounded-md text-muted-foreground transition-colors hover:bg-muted hover:text-foreground focus:outline-none focus:ring-2 focus:ring-primary/35"
              aria-label={
                memoriesTab() === "map" ? "Back to memories" : "Back to files"
              }
              title={
                memoriesTab() === "map" ? "Back to memories" : "Back to files"
              }
            >
              <V2Icon name="back" />
            </button>
            <h1 class="mr-1 text-sm font-semibold text-foreground">
              {memoriesTab() === "map" ? "Graph" : "Memories"}
            </h1>
            <Show when={memoriesTab() !== "map"}>
              <button
                type="button"
                onClick={() => surfaces.openMemories("map")}
                class="ml-auto flex items-center gap-1.5 rounded-md px-2.5 py-1.5 text-sm font-medium text-muted-foreground transition-colors hover:bg-muted hover:text-foreground focus:outline-none focus:ring-2 focus:ring-primary/35"
                aria-label="Open graph"
                title="Open graph"
              >
                <Network class="h-4 w-4" />
                <span>Graph</span>
              </button>
            </Show>
            {/* Graph selection lives in the single sidebar Graphs switcher (synced to
            ?graph=), so the Memories surface no longer has its own dropdown. */}
            {/* Sharing for the active graph also lives in Settings → Groups; surface
            it here so a user browsing their memories can share that graph (with
            a company / friends / publicly) without hunting through Settings. */}
            <button
              type="button"
              onClick={() => {
                surfaces.openSettings("groups")
                track("memories", { action: "share" })
              }}
              class={cn(
                "flex items-center gap-1.5 rounded-md px-2.5 py-1.5 text-sm font-medium text-muted-foreground transition-colors hover:bg-muted hover:text-foreground focus:outline-none focus:ring-2 focus:ring-primary/35",
                memoriesTab() === "map" ? "ml-auto" : ""
              )}
              aria-label="Share this workspace"
              title="Share this workspace"
            >
              <Share2 class="h-4 w-4" />
              <span class="hidden sm:inline">Share</span>
            </button>
          </header>

          {/* Plain-language framing so the Atlas isn't a wall of unexplained nodes.
          Hidden once a graph is empty — the empty state does the explaining. */}
          <Show when={memoriesTab() === "map" && !isEmpty() && !isErrored()}>
            <p class="v2-memory-graph-copy shrink-0 border-b border-border/60 px-3 py-1.5 text-xs leading-snug text-muted-foreground">
              Your memories are grouped by topic. Each bubble is something Ditto
              has learned about you.
            </p>
          </Show>

          <AtlasPipeline v2 />

          <div class="v2-memory-graph-body min-h-0 flex-1" role="tabpanel">
            <Switch>
              <Match when={isErrored()}>
                <ErrorState
                  title="Couldn't load your memories"
                  message="Something went wrong fetching your memories. Check your connection and try again."
                  onRetry={() => atlas.refetch()}
                />
              </Match>
              <Match when={isEmpty()}>
                <div class="flex h-full flex-col items-center justify-center gap-3 px-6 text-center">
                  <div class="flex h-12 w-12 items-center justify-center rounded-full bg-muted text-muted-foreground">
                    <Network class="h-6 w-6" />
                  </div>
                  <p class="max-w-xs text-sm text-muted-foreground">
                    Chat with Ditto and your memory map will grow here.
                  </p>
                  <button
                    type="button"
                    onClick={surfaces.openMainAgent}
                    class="rounded-md bg-primary px-3 py-1.5 text-sm font-medium text-primary-foreground transition-colors hover:bg-primary/90 focus:outline-none focus:ring-2 focus:ring-primary/40"
                  >
                    Start a chat
                  </button>
                </div>
              </Match>
              <Match when={memoriesTab() === "map"}>
                <SidebarErrorBoundary context="memories_map">
                  <MemoryMapView v2 />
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
      }
    >
      <V2MemoriesDirectory
        totalSubjects={() => atlas.status()?.totalSubjects ?? 0}
      />
    </Show>
  )
}

export default MemoriesSurface
