import {
  type Component,
  createEffect,
  lazy,
  Match,
  Show,
  Suspense,
  Switch,
} from "solid-js"
import { UserRound } from "lucide-solid"
import { FLAG_MEMORY_FACTS } from "@/api/features"
import { Network, Share2 } from "@/components/v2/V2AppIcons"
import { SidebarErrorBoundary } from "@/components/SidebarErrorBoundary"
import AboutYouView from "@/components/memories/AboutYouView"
import AtlasPipeline from "@/components/memories/AtlasPipeline"
import InsightsView from "@/components/memories/InsightsView"
import { SubjectBrowser } from "@/components/SubjectSurface"
import V2SurfaceSkeleton from "@/components/v2/V2SurfaceSkeleton"
import { V2Icon } from "@/components/v2/V2Brand"
import { memoriesTab, setActiveSubject } from "@/hooks/useHomeScreen"
import { useAtlasStatus } from "@/hooks/useAtlasStatus"
import { featuresLoaded, useFeature, useFeatures } from "@/hooks/useFeatures"
import { useMemoryCount } from "@/hooks/useMemoryCount"
import { useSurfaceCoordinator } from "@/hooks/useSurfaceCoordinator"
import ErrorState from "@/components/ui/ErrorState"
import { msg, T, useT } from "@/i18n"
import { runAfterSurfaceLeave } from "@/lib/surfaceLeaveGuard"
import { track } from "@/lib/analytics"
import { cn } from "@/lib/utils"

// The Sigma/graphology graph bundle is large; only load it when the Map tab is
// actually viewed.
const MemoryMapView = lazy(
  () => import("@/components/memories/MemoryGraphOverview")
)

const MemoriesSurface: Component = () => {
  const t = useT()
  const atlas = useAtlasStatus()
  const memoryCount = useMemoryCount()
  const surfaces = useSurfaceCoordinator()
  // About you (what Ditto knows about the person) is behind memory_facts.
  const factsEnabled = useFeature(FLAG_MEMORY_FACTS)
  // The last tab is remembered per device, so someone who lost the flag (or a
  // link to /files/about-you without it) lands on the memories list instead.
  // Only once the flags have really answered: useFeature is closed while they
  // load and when the request fails, and redirecting then would bounce every
  // reload of /files/about-you.
  const features = useFeatures()
  createEffect(() => {
    if (
      memoriesTab() === "facts" &&
      featuresLoaded(features) &&
      !factsEnabled()
    )
      surfaces.openMemories("subjects")
  })
  let subjectsHeading: HTMLHeadingElement | undefined
  const focusSubjectsHeading = () => {
    queueMicrotask(() => subjectsHeading?.focus())
  }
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

  // Memories is nested under Files in the shell, so "back" walks that nesting:
  // the graph returns to the subject list, and the subject list returns to Files.
  const leaveMemories = (): void =>
    runAfterSurfaceLeave(() => {
      if (memoriesTab() === "map" || memoriesTab() === "facts") {
        surfaces.openMemories("subjects")
        focusSubjectsHeading()
        return
      }
      surfaces.openFiles({ workspaceId: null })
    })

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
                memoriesTab() === "map" || memoriesTab() === "facts"
                  ? t(msg("Back to memories"))
                  : t(msg("Back to files"))
              }
              title={
                memoriesTab() === "map" || memoriesTab() === "facts"
                  ? t(msg("Back to memories"))
                  : t(msg("Back to files"))
              }
            >
              <V2Icon name="back" />
            </button>
            <h1 class="mr-1 text-sm font-semibold text-foreground">
              <Switch fallback={t(msg("Memories"))}>
                <Match when={memoriesTab() === "map"}>{t(msg("Graph"))}</Match>
                <Match when={memoriesTab() === "facts"}>
                  {t(msg("About you"))}
                </Match>
              </Switch>
            </h1>
            <Show when={memoriesTab() !== "map" && memoriesTab() !== "facts"}>
              <button
                type="button"
                onClick={() => surfaces.openMemories("map")}
                class="ml-auto flex items-center gap-1.5 rounded-md px-2.5 py-1.5 text-sm font-medium text-muted-foreground transition-colors hover:bg-muted hover:text-foreground focus:outline-none focus:ring-2 focus:ring-primary/35"
                aria-label="Open graph"
                title="Open graph"
              >
                <Network class="h-4 w-4" />
                <span>
                  <T>Graph</T>
                </span>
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
                memoriesTab() === "map" || memoriesTab() === "facts"
                  ? "ml-auto"
                  : ""
              )}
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
          <Show when={memoriesTab() === "map" && !isEmpty() && !isErrored()}>
            <p class="v2-memory-graph-copy shrink-0 border-b border-border/60 px-3 py-1.5 text-xs leading-snug text-muted-foreground">
              <T>
                Your memories are grouped by topic. Each bubble is something
                Ditto has learned about you.
              </T>
            </p>
          </Show>

          <Show when={memoriesTab() !== "facts"}>
            <AtlasPipeline v2 />
          </Show>

          <div class="v2-memory-graph-body min-h-0 flex-1" role="tabpanel">
            <Switch>
              {/* About you has its own data and states: it does not depend on
              the subject graph being built, so it sits above those gates. */}
              <Match when={memoriesTab() === "facts"}>
                <SidebarErrorBoundary context="memories_about_you">
                  <Suspense
                    fallback={
                      <div role="status" aria-label={t(msg("Loading"))}>
                        <V2SurfaceSkeleton />
                      </div>
                    }
                  >
                    <AboutYouView />
                  </Suspense>
                </SidebarErrorBoundary>
              </Match>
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
                        <T>
                          Chat with Ditto and your memory map will grow here.
                        </T>
                      }
                    >
                      <T>
                        Your memories are saved. Their topics will appear here
                        when they are ready.
                      </T>
                    </Show>
                  </p>
                  <Show when={memoryCount.count === 0}>
                    <button
                      type="button"
                      onClick={surfaces.openMainAgent}
                      class="rounded-md bg-primary px-3 py-1.5 text-sm font-medium text-primary-foreground transition-colors hover:bg-primary/90 focus:outline-none focus:ring-2 focus:ring-primary/40"
                    >
                      <T>Start a chat</T>
                    </button>
                  </Show>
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
      <section
        class="v2-depth-surface v2-memories-surface v2-memory-subject-surface"
        data-main-surface="memories"
      >
        <header class="v2-depth-header">
          <h1 ref={subjectsHeading} tabindex={-1}>
            <T>Memories</T>
          </h1>
          <Show when={factsEnabled()}>
            <button
              type="button"
              class="ml-auto mr-1 flex min-h-9 items-center gap-1.5 rounded-md px-2.5 py-1.5 text-sm font-medium text-muted-foreground transition-colors hover:bg-muted hover:text-foreground focus:outline-none focus:ring-2 focus:ring-primary/35"
              onClick={() => {
                surfaces.openMemories("facts")
                track("memories", { action: "open_about_you" })
              }}
            >
              <UserRound class="h-4 w-4" />
              <span>
                <T>About you</T>
              </span>
            </button>
          </Show>
          <button
            type="button"
            class="v2-icon-action"
            onClick={leaveMemories}
            aria-label={t(msg("Back to Files"))}
          >
            <V2Icon name="back" />
          </button>
        </header>
        <SidebarErrorBoundary context="memories_subjects">
          {/* A newly mounted mobile list refetches its subjects. Keep its loading
          boundary below the return-focus heading so the heading stays connected. */}
          <Suspense
            fallback={
              <div role="status" aria-label={t(msg("Loading memories"))}>
                <V2SurfaceSkeleton />
              </div>
            }
          >
            <SubjectBrowser
              v2
              onBack={() => {
                setActiveSubject(null)
                focusSubjectsHeading()
              }}
            />
          </Suspense>
        </SidebarErrorBoundary>
      </section>
    </Show>
  )
}

export default MemoriesSurface
