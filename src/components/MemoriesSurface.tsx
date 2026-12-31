import { PageHeading } from "@/components/shell/PageHeading"
import {
  type Component,
  createEffect,
  lazy,
  Loading,
  Match,
  Show,
  Switch,
} from "solid-js"
import { Scale, UserRound } from "lucide-solid"
import { FLAG_MEMORY_FACTS } from "@/api/features"
import { Network, Share2 } from "@/components/shell/AppIcons"
import { SidebarErrorBoundary } from "@/components/SidebarErrorBoundary"
import AboutYouView from "@/components/memories/AboutYouView"
import AtlasPipeline from "@/components/memories/AtlasPipeline"
import InsightsView from "@/components/memories/InsightsView"
import { SubjectBrowser } from "@/components/SubjectSurface"
import SurfaceSkeleton from "@/components/shell/SurfaceSkeleton"
import { BrandIcon } from "@/components/shell/Brand"
import { memoriesTab, setActiveSubject } from "@/hooks/useHomeScreen"
import { useActiveGraphKgID } from "@/hooks/useActiveGraph"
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

const DecisionsView = lazy(
  () => import("@/components/memories/decisions/DecisionsView")
)

const MemoriesSurface: Component = () => {
  const t = useT()
  const atlas = useAtlasStatus()
  const memoryCount = useMemoryCount()
  const surfaces = useSurfaceCoordinator()
  const activeKgId = useActiveGraphKgID()
  // Pages opened from the memories list, which Back returns to.
  const nestedTab = () =>
    memoriesTab() === "map" ||
    memoriesTab() === "facts" ||
    memoriesTab() === "decisions"
  // About you (what Ditto knows about the person) is behind memory_facts.
  const factsEnabled = useFeature(FLAG_MEMORY_FACTS)
  // The last tab is remembered per device, so someone who lost the flag (or a
  // link to /files/about-you without it) lands on the memories list instead.
  // Only once the flags have really answered: useFeature is closed while they
  // load and when the request fails, and redirecting then would bounce every
  // reload of /files/about-you.
  const features = useFeatures()
  createEffect(
    () =>
      memoriesTab() === "facts" && featuresLoaded(features) && !factsEnabled(),
    (redirect) => {
      if (redirect) surfaces.openMemories("subjects")
    }
  )
  // A link to a space's decisions, or the remembered tab, can be opened in
  // personal memories, which have none. undefined is a space still loading.
  createEffect(
    () => memoriesTab() === "decisions" && activeKgId() === "",
    (redirect) => {
      if (redirect) surfaces.openMemories("subjects")
    }
  )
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
      if (nestedTab()) {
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
        <div class="memory-graph-route flex h-full min-h-0 flex-col bg-background">
          <header class="memory-graph-header flex shrink-0 items-center gap-2 border-b border-border px-3 py-2">
            <button
              type="button"
              onClick={leaveMemories}
              class="flex h-11 w-11 shrink-0 items-center justify-center rounded-md text-muted-foreground transition-colors hover:bg-muted hover:text-foreground focus:outline-none focus:ring-2 focus:ring-primary/35"
              aria-label={
                nestedTab()
                  ? t(msg("Back to memories"))
                  : t(msg("Back to files"))
              }
              title={
                nestedTab()
                  ? t(msg("Back to memories"))
                  : t(msg("Back to files"))
              }
            >
              <BrandIcon name="back" />
            </button>
            <PageHeading class="mr-1 text-sm font-semibold text-foreground">
              <Switch fallback={t(msg("Memories"))}>
                <Match when={memoriesTab() === "map"}>{t(msg("Graph"))}</Match>
                <Match when={memoriesTab() === "facts"}>
                  {t(msg("About you"))}
                </Match>
                <Match when={memoriesTab() === "decisions"}>
                  {t(msg("Decisions"))}
                </Match>
              </Switch>
            </PageHeading>
            <Show when={!nestedTab()}>
              <button
                type="button"
                onClick={() => surfaces.openMemories("map")}
                class="ml-auto flex min-h-11 items-center gap-1.5 rounded-md px-2.5 py-1.5 text-sm font-medium text-muted-foreground transition-colors hover:bg-muted hover:text-foreground focus:outline-none focus:ring-2 focus:ring-primary/35"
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
            {/* Sharing for the active graph lives in Settings → Spaces & sharing; surface
            it here so a user browsing their memories can share that graph (with
            a company / friends / publicly) without hunting through Settings. */}
            <button
              type="button"
              onClick={() => {
                surfaces.openSettings("groups")
                track("memories", { action: "share" })
              }}
              class={cn(
                "flex min-h-11 items-center gap-1.5 rounded-md px-2.5 py-1.5 text-sm font-medium text-muted-foreground transition-colors hover:bg-muted hover:text-foreground focus:outline-none focus:ring-2 focus:ring-primary/35",
                nestedTab() ? "ml-auto" : ""
              )}
              title={t(msg("Open Spaces & sharing"))}
            >
              <Share2 class="h-4 w-4" />
              <span>
                <T>Spaces & sharing</T>
              </span>
            </button>
          </header>

          <Show
            when={memoriesTab() !== "facts" && memoriesTab() !== "decisions"}
          >
            <AtlasPipeline />
          </Show>

          <div class="memory-graph-body min-h-0 flex-1" role="tabpanel">
            <Switch>
              {/* About you has its own data and states: it does not depend on
              the subject graph being built, so it sits above those gates. */}
              <Match when={memoriesTab() === "facts"}>
                <SidebarErrorBoundary context="memories_about_you">
                  <Loading
                    fallback={
                      <div role="status" aria-label={t(msg("Loading"))}>
                        <SurfaceSkeleton />
                      </div>
                    }
                  >
                    <AboutYouView />
                  </Loading>
                </SidebarErrorBoundary>
              </Match>
              {/* Labeled memories do not wait for the subject graph either. */}
              <Match when={memoriesTab() === "decisions"}>
                <SidebarErrorBoundary context="memories_decisions">
                  <Loading
                    fallback={
                      <div role="status" aria-label={t(msg("Loading"))}>
                        <SurfaceSkeleton />
                      </div>
                    }
                  >
                    <DecisionsView />
                  </Loading>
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
                  <MemoryMapView />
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
        class="depth-surface memories-surface memory-subject-surface"
        data-main-surface="memories"
      >
        <header class="depth-header">
          <PageHeading
            ref={(element) => {
              subjectsHeading = element
            }}
            tabindex={-1}
          >
            <T>Memories</T>
          </PageHeading>
          {/* Only in a space: decisions are for the people who share it. */}
          <Show when={activeKgId()}>
            <button
              type="button"
              class="ml-auto mr-1 flex min-h-9 items-center gap-1.5 rounded-md px-2.5 py-1.5 text-sm font-medium text-muted-foreground transition-colors hover:bg-muted hover:text-foreground focus:outline-none focus:ring-2 focus:ring-primary/35"
              onClick={() => {
                surfaces.openMemories("decisions")
                track("memories", { action: "open_decisions" })
              }}
            >
              <Scale class="h-4 w-4" />
              <span>
                <T>Decisions</T>
              </span>
            </button>
          </Show>
          <Show when={factsEnabled()}>
            <button
              type="button"
              class={cn(
                activeKgId() ? "" : "ml-auto",
                "mr-1 flex min-h-9 items-center gap-1.5 rounded-md px-2.5 py-1.5 text-sm font-medium text-muted-foreground transition-colors hover:bg-muted hover:text-foreground focus:outline-none focus:ring-2 focus:ring-primary/35"
              )}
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
            class="icon-action"
            onClick={leaveMemories}
            aria-label={t(msg("Back to files"))}
          >
            <BrandIcon name="back" />
          </button>
        </header>
        <SidebarErrorBoundary context="memories_subjects">
          {/* A newly mounted mobile list refetches its subjects. Keep its loading
          boundary below the return-focus heading so the heading stays connected. */}
          <Loading
            fallback={
              <div role="status" aria-label={t(msg("Loading memories"))}>
                <SurfaceSkeleton />
              </div>
            }
          >
            <SubjectBrowser
              onBack={() => {
                setActiveSubject(null)
                focusSubjectsHeading()
              }}
            />
          </Loading>
        </SidebarErrorBoundary>
      </section>
    </Show>
  )
}

export default MemoriesSurface
