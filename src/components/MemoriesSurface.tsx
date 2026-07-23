import {
  type Component,
  For,
  lazy,
  Match,
  Show,
  Suspense,
  Switch,
} from "solid-js"
import { ArrowLeft, Hash, Lightbulb, Network, Share2 } from "lucide-solid"
import { SidebarErrorBoundary } from "@/components/SidebarErrorBoundary"
import AtlasPipeline from "@/components/memories/AtlasPipeline"
import InsightsView from "@/components/memories/InsightsView"
import { SubjectBrowser } from "@/components/SubjectSurface"
import { V2Icon } from "@/components/v2/V2Brand"
import {
  V2FileCategoryTabs,
  V2StorageGroupSelector,
} from "@/components/v2/V2FileDirectoryControls"
import V2WorkspaceStrip from "@/components/v2/V2WorkspaceStrip"
import {
  type MemoriesTab,
  memoriesTab,
  setActiveSubject,
  setMemoriesTab,
} from "@/hooks/useHomeScreen"
import { useAtlasStatus } from "@/hooks/useAtlasStatus"
import { useAuth } from "@/hooks/useAuth"
import { useMediaQuery } from "@/hooks/useMediaQuery"
import { useSurfaceCoordinator } from "@/hooks/useSurfaceCoordinator"
import ErrorState from "@/components/ui/ErrorState"
import { msg, T, useT } from "@/i18n"
import { track } from "@/lib/analytics"
import { cn } from "@/lib/utils"
import { isV2AppShell } from "@/lib/v2Shell"

// The Sigma/graphology graph bundle is large; only load it when the Map tab is
// actually viewed.
const MemoryMapView = lazy(() => import("@/components/memories/MemoryMapView"))

const TABS: ReadonlyArray<{
  id: MemoriesTab
  label: string
  icon: typeof Network
}> = [
  { id: "map", label: msg("Atlas"), icon: Network },
  { id: "subjects", label: msg("Subjects"), icon: Hash },
  { id: "insights", label: msg("Insights"), icon: Lightbulb },
]

const V2MemoriesSubjects: Component<{
  edgeCount: () => number
  totalSubjects: () => number
}> = (props) => {
  const { user } = useAuth()
  const isDesktop = useMediaQuery("(min-width: 960px)")
  const surfaces = useSurfaceCoordinator()
  const initials = () =>
    (user()?.displayName || user()?.email || "D")
      .split(/\s+|@/)
      .filter(Boolean)
      .slice(0, 2)
      .map((part) => part[0]?.toUpperCase())
      .join("")

  return (
    <section
      class="v2-depth-surface v2-memories-surface"
      data-main-surface="memories"
    >
      <Show when={!isDesktop()}>
        <header class="v2-depth-header">
          <button
            type="button"
            class="v2-file-avatar"
            onClick={() => surfaces.openSettings("storage")}
            aria-label="Open storage settings"
          >
            {initials()}
          </button>
          <button
            type="button"
            class="v2-memory-graph-button"
            onClick={() => surfaces.openMemories("map")}
            aria-label="Open graph"
          >
            <V2Icon name="graph" size={20} />
            <span>Graph</span>
          </button>
        </header>
      </Show>

      <SubjectBrowser
        v2
        directoryOutsideDesktop
        desktopFallback={() => (
          <section
            class="v2-memory-overview"
            aria-label="Memory graph overview"
          >
            <header class="v2-memory-overview-header">
              <span>
                <strong>Memory graph</strong>
                <small>
                  {props.totalSubjects()}{" "}
                  {props.totalSubjects() === 1 ? "subject" : "subjects"} ·{" "}
                  {props.edgeCount()}{" "}
                  {props.edgeCount() === 1 ? "connection" : "connections"}
                </small>
              </span>
              <button
                type="button"
                onClick={() => surfaces.openMemories("map")}
                aria-label="Open full graph"
              >
                <V2Icon name="graph" />
                <span>Full graph</span>
              </button>
            </header>
            <div class="v2-memory-overview-map">
              <MemoryMapView v2 compactSmallGraph />
            </div>
          </section>
        )}
        onBack={() => setActiveSubject(null)}
        listChrome={
          <>
            <Suspense
              fallback={
                <div class="v2-workspace-skeleton" aria-hidden="true" />
              }
            >
              <V2WorkspaceStrip />
            </Suspense>
            <div class="v2-storage-navigation">
              <V2StorageGroupSelector />
              <V2FileCategoryTabs />
            </div>
            <AtlasPipeline v2 />
            <div class="v2-memory-directory-heading">
              <strong>Memories</strong>
              <small>
                {props.totalSubjects()}{" "}
                {props.totalSubjects() === 1 ? "subject" : "subjects"}
              </small>
            </div>
          </>
        }
      />
    </section>
  )
}

const MemoriesSurface: Component = () => {
  const t = useT()
  const atlas = useAtlasStatus()
  const surfaces = useSurfaceCoordinator()
  const nestedInFiles = isV2AppShell()
  // Graph-scoped emptiness: a brand-new user (or an empty graph) has no subjects
  // yet. Short-circuit on isLoading so we never read atlas.status() while the
  // query is still pending (which would suspend the surface).
  const isEmpty = () =>
    !atlas.isLoading() && (atlas.status()?.totalSubjects ?? 0) === 0
  // Nothing-to-show gate: only surface the error state when the fetch failed
  // AND there is no retained data — a failed background poll with data still
  // cached keeps the rendered surface instead of blowing it away.
  const isErrored = () => atlas.isError() && atlas.status() === null

  const selectTab = (tab: MemoriesTab) => {
    if (memoriesTab() === tab) return
    setMemoriesTab(tab)
    track("memories", { action: "tab", tab })
  }

  const leaveMemories = (): void => {
    if (nestedInFiles) {
      if (memoriesTab() === "map") {
        surfaces.openMemories("subjects")
        return
      }
      surfaces.openFiles({ workspaceId: null })
      return
    }
    surfaces.openMainAgent()
  }

  return (
    <Show
      when={nestedInFiles && memoriesTab() === "subjects"}
      fallback={
        <div
          class={cn(
            "flex h-full min-h-0 flex-col bg-background",
            nestedInFiles && "v2-memory-graph-route"
          )}
        >
          <header
            class={cn(
              "flex shrink-0 items-center gap-2 border-b border-border px-3 py-2",
              nestedInFiles && "v2-memory-graph-header"
            )}
          >
            <button
              type="button"
              onClick={leaveMemories}
              class="flex h-9 w-9 shrink-0 items-center justify-center rounded-md text-muted-foreground transition-colors hover:bg-muted hover:text-foreground focus:outline-none focus:ring-2 focus:ring-primary/35"
              aria-label={
                nestedInFiles
                  ? memoriesTab() === "map"
                    ? "Back to memories"
                    : "Back to files"
                  : "Back to chat"
              }
              title={
                nestedInFiles
                  ? memoriesTab() === "map"
                    ? "Back to memories"
                    : "Back to files"
                  : "Back to chat"
              }
            >
              <Show
                when={nestedInFiles}
                fallback={<ArrowLeft class="h-4 w-4" />}
              >
                <V2Icon name="back" />
              </Show>
            </button>
            <h1 class="mr-1 text-sm font-semibold text-foreground">
              {nestedInFiles && memoriesTab() === "map" ? "Graph" : "Memories"}
            </h1>
            <Show when={!nestedInFiles}>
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
            </Show>
            <Show when={nestedInFiles && memoriesTab() !== "map"}>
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
                !nestedInFiles || memoriesTab() === "map" ? "ml-auto" : ""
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
            <p
              class={cn(
                "shrink-0 border-b border-border/60 px-3 py-1.5 text-xs leading-snug text-muted-foreground",
                nestedInFiles && "v2-memory-graph-copy"
              )}
            >
              Your memories are grouped by topic. Each bubble is something Ditto
              has learned about you.
            </p>
          </Show>

          <AtlasPipeline v2={nestedInFiles} />

          <div
            class={cn(
              "min-h-0 flex-1",
              nestedInFiles && "v2-memory-graph-body"
            )}
            role="tabpanel"
          >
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
                  <MemoryMapView v2={nestedInFiles} />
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
      <V2MemoriesSubjects
        edgeCount={() => atlas.status()?.edgeCount ?? 0}
        totalSubjects={() => atlas.status()?.totalSubjects ?? 0}
      />
    </Show>
  )
}

export default MemoriesSurface
