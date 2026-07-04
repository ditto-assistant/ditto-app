import {
  type Component,
  createMemo,
  For,
  lazy,
  Match,
  Show,
  Switch,
} from "solid-js"
import {
  ArrowLeft,
  ArrowUpRight,
  FileText,
  Hash,
  Lightbulb,
  Network,
  Newspaper,
  ShieldCheck,
  Sparkles,
} from "lucide-solid"
import { SidebarErrorBoundary } from "@/components/SidebarErrorBoundary"
import InsightsView from "@/components/memories/InsightsView"
import { SubjectBrowser } from "@/components/SubjectSurface"
import { scopeSummary } from "@/api/insights"
import { useInsightReport } from "@/hooks/useInsightReport"
import { useTopSubjects } from "@/hooks/useTopSubjects"
import {
  type MemoriesTab,
  memoriesTab,
  requestMainAgent,
  setActiveSubject,
  setMemoriesTab,
} from "@/hooks/useHomeScreen"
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
  { id: "today", label: "Today", icon: Newspaper },
  { id: "map", label: "Atlas", icon: Network },
  { id: "subjects", label: "Subjects", icon: Hash },
  { id: "insights", label: "Insights", icon: Lightbulb },
]

const MemoriesSurface: Component<{ embedded?: boolean }> = (props) => {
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
      <header class="memories-surface-header flex shrink-0 items-center gap-2 border-b border-border px-3 py-2">
        <Show when={!props.embedded}>
          <div class="memories-surface-title flex min-w-0 items-center gap-2">
            <button
              type="button"
              onClick={requestMainAgent}
              class="flex h-9 w-9 shrink-0 items-center justify-center rounded-md text-muted-foreground transition-colors hover:bg-muted hover:text-foreground focus:outline-none focus:ring-2 focus:ring-primary/35"
              aria-label="Back to chat"
              title="Back to chat"
            >
              <ArrowLeft class="h-4 w-4" />
            </button>
            <h1 class="mr-1 text-sm font-semibold text-foreground">For You</h1>
          </div>
        </Show>
        <div
          role="tablist"
          aria-label="Memories views"
          class="memories-surface-tabs flex items-center gap-1 rounded-lg bg-muted/60 p-1"
        >
          <For each={TABS}>
            {(tab) => (
              <button
                type="button"
                role="tab"
                aria-selected={memoriesTab() === tab.id}
                onClick={() => selectTab(tab.id)}
                class={cn(
                  "memories-surface-tab flex items-center gap-1.5 rounded-md px-3 py-1.5 text-sm font-medium transition-colors focus:outline-none focus:ring-2 focus:ring-primary/35",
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
      </header>

      <div class="min-h-0 flex-1" role="tabpanel">
        <Switch>
          <Match when={memoriesTab() === "today"}>
            <SidebarErrorBoundary context="memories_today">
              <ForYouToday onSelectTab={selectTab} />
            </SidebarErrorBoundary>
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

const ForYouToday: Component<{
  onSelectTab: (tab: MemoriesTab) => void
}> = (props) => {
  const topSubjects = useTopSubjects()
  const insight = useInsightReport()
  const report = insight.report

  const featuredSubjects = createMemo(() =>
    topSubjects.topSubjects().slice(0, 5)
  )
  const featuredTheme = createMemo(() => report()?.highlights.themes[0] ?? null)
  const featuredBridge = createMemo(
    () => report()?.highlights.bridges[0] ?? null
  )
  const sourceMix = createMemo(
    () => report()?.highlights.sourceMix.slice(0, 3) ?? []
  )
  const sourceTotal = createMemo(() =>
    Math.max(
      1,
      sourceMix().reduce((sum, source) => sum + source.pairs, 0)
    )
  )

  return (
    <div class="for-you-today h-full min-h-0 overflow-y-auto px-3 py-3">
      <section class="for-you-hero rounded-xl border border-border/70 bg-background/80 p-4 shadow-sm">
        <div class="flex items-start justify-between gap-4">
          <div class="min-w-0">
            <div class="flex flex-wrap items-center gap-2">
              <span class="for-you-status-pill">
                <Sparkles class="h-3.5 w-3.5" />
                For You
              </span>
              <span class="for-you-status-pill for-you-status-pill-muted">
                <ShieldCheck class="h-3.5 w-3.5" />
                Source-backed
              </span>
            </div>
            <h2 class="mt-3 text-lg font-semibold leading-tight text-foreground">
              Operational memory brief
            </h2>
            <p class="mt-2 max-w-[62ch] text-sm leading-6 text-muted-foreground">
              The work queue for what Ditto can prove, connect, and reopen from
              your memory graph.
            </p>
          </div>
          <button
            type="button"
            class="hidden h-8 shrink-0 items-center gap-1.5 rounded-md border border-border bg-card px-2.5 text-xs font-semibold text-foreground transition-colors hover:bg-muted/50 focus:outline-none focus:ring-2 focus:ring-primary/35 sm:flex"
            onClick={() => props.onSelectTab("insights")}
          >
            Inspect
            <ArrowUpRight class="h-3.5 w-3.5 text-muted-foreground" />
          </button>
        </div>
        <Show when={report()}>
          {(currentReport) => (
            <div class="for-you-command-brief mt-4">
              <span class="for-you-object-icon" aria-hidden="true">
                <FileText class="h-4 w-4" />
              </span>
              <div class="min-w-0 flex-1">
                <div class="flex flex-wrap items-center gap-x-2 gap-y-1">
                  <h3 class="text-sm font-semibold text-foreground">
                    {currentReport().title || "Latest memory digest"}
                  </h3>
                  <span class="for-you-meta-chip">
                    {scopeSummary(currentReport())}
                  </span>
                </div>
                <p class="mt-1 text-sm leading-6 text-muted-foreground">
                  {currentReport().summary ||
                    "Ditto is ready to generate a fresh digest when you need one."}
                </p>
              </div>
              <button
                type="button"
                class="for-you-row-action"
                onClick={() => props.onSelectTab("insights")}
                aria-label="Open insight report"
              >
                <ArrowUpRight class="h-4 w-4" />
              </button>
            </div>
          )}
        </Show>
      </section>

      <section class="mt-3 grid gap-2">
        <div class="flex items-center justify-between gap-3 px-1">
          <h3 class="text-xs font-semibold text-muted-foreground">
            Priority objects
          </h3>
          <span class="text-xs text-muted-foreground">
            {featuredSubjects().length + (featuredTheme() ? 1 : 0)} active
          </span>
        </div>
        <Show
          when={featuredTheme() || featuredBridge() || featuredSubjects()[0]}
          fallback={
            <EmptyForYouCard
              title="No active objects yet"
              body="Keep chatting and saving context. Ditto will turn that trail into source-backed work items."
              action="Open Insights"
              onClick={() => props.onSelectTab("insights")}
            />
          }
        >
          <Show when={featuredTheme()}>
            {(theme) => (
              <ForYouObjectCard
                eyebrow="Decision thread"
                title={theme().label}
                body={
                  theme().blurb ||
                  "A cluster Ditto sees across your recent memory."
                }
                metric={`${theme().pairCount} memories`}
                status="Fresh"
                route="Insights"
                onClick={() => props.onSelectTab("insights")}
              />
            )}
          </Show>

          <Show when={featuredBridge()}>
            {(bridge) => (
              <ForYouObjectCard
                eyebrow="Cross-source bridge"
                title={bridge().subject}
                body={
                  bridge().blurb ||
                  "This topic connects different parts of your memory graph."
                }
                metric={`${bridge().pairCount} memories`}
                status={bridge().sources.join(" + ") || "Connected"}
                route="Subjects"
                onClick={() => props.onSelectTab("subjects")}
              />
            )}
          </Show>

          <Show when={featuredSubjects()[0]}>
            {(subject) => (
              <ForYouObjectCard
                eyebrow="Reopen context"
                title={subject().subjectText}
                body={
                  subject().description ||
                  "A memory topic with enough signal to inspect."
                }
                metric={`${subject().pairCount ?? 0} memories`}
                status="Indexed"
                route="Subjects"
                onClick={() => {
                  setActiveSubject({
                    id: subject().id,
                    name: subject().subjectText,
                    description: subject().description,
                    pairCount: subject().pairCount,
                  })
                  props.onSelectTab("subjects")
                }}
              />
            )}
          </Show>
        </Show>
      </section>

      <section class="mt-4 rounded-xl border border-border/70 bg-card/70 p-3">
        <div class="flex items-center justify-between gap-3">
          <h3 class="text-sm font-semibold text-foreground">Evidence lanes</h3>
          <button
            type="button"
            class="text-xs font-semibold text-primary hover:text-primary/80 focus:outline-none focus:ring-2 focus:ring-primary/35"
            onClick={() => props.onSelectTab("subjects")}
          >
            Browse all
          </button>
        </div>
        <div class="mt-3 grid gap-1.5">
          <Show
            when={!topSubjects.isLoading()}
            fallback={
              <>
                <ForYouSkeletonRow />
                <ForYouSkeletonRow />
                <ForYouSkeletonRow />
              </>
            }
          >
            <Show
              when={featuredSubjects().length > 0}
              fallback={
                <div class="rounded-lg border border-dashed border-border bg-background/50 p-3 text-sm text-muted-foreground">
                  Evidence lanes appear after Ditto has enough memory to
                  organize.
                </div>
              }
            >
              <For each={featuredSubjects().slice(1)}>
                {(subject) => (
                  <button
                    type="button"
                    class="for-you-lane"
                    onClick={() => {
                      setActiveSubject({
                        id: subject.id,
                        name: subject.subjectText,
                        description: subject.description,
                        pairCount: subject.pairCount,
                      })
                      props.onSelectTab("subjects")
                    }}
                  >
                    <span class="for-you-lane-icon" aria-hidden="true">
                      <Hash class="h-3.5 w-3.5" />
                    </span>
                    <span class="min-w-0 flex-1">
                      <span class="block truncate text-sm font-semibold text-foreground">
                        {subject.subjectText}
                      </span>
                      <span class="block truncate text-xs text-muted-foreground">
                        {subject.description || "Memory topic"}
                      </span>
                    </span>
                    <Show when={subject.pairCount != null}>
                      <span class="for-you-meta-chip">{subject.pairCount}</span>
                    </Show>
                  </button>
                )}
              </For>
            </Show>
          </Show>
        </div>
      </section>

      <Show when={sourceMix().length > 0}>
        <section class="mt-3 rounded-xl border border-border/70 bg-card/70 p-3">
          <div class="flex items-center justify-between gap-3">
            <h3 class="text-sm font-semibold text-foreground">Source mix</h3>
            <span class="for-you-meta-chip">{sourceTotal()} memories</span>
          </div>
          <div class="mt-3 grid gap-2">
            <For each={sourceMix()}>
              {(source) => (
                <div class="for-you-source-row">
                  <span class="text-xs font-semibold text-foreground">
                    {source.source}
                  </span>
                  <span class="for-you-source-track" aria-hidden="true">
                    <span
                      class="for-you-source-fill"
                      style={{
                        width: `${Math.max(
                          8,
                          (source.pairs / sourceTotal()) * 100
                        )}%`,
                      }}
                    />
                  </span>
                  <span class="text-xs tabular-nums text-muted-foreground">
                    {source.pairs}
                  </span>
                </div>
              )}
            </For>
          </div>
        </section>
      </Show>
    </div>
  )
}

const ForYouObjectCard: Component<{
  eyebrow: string
  title: string
  body: string
  metric: string
  status: string
  route: string
  onClick: () => void
}> = (props) => (
  <button type="button" class="for-you-object-card" onClick={props.onClick}>
    <span class="for-you-object-icon" aria-hidden="true">
      <Sparkles class="h-4 w-4" />
    </span>
    <span class="min-w-0 flex-1">
      <span class="flex flex-wrap items-center gap-2">
        <span class="for-you-card-kicker">{props.eyebrow}</span>
        <span class="for-you-meta-chip">{props.status}</span>
      </span>
      <span class="mt-1 block text-sm font-semibold text-foreground">
        {props.title}
      </span>
      <span class="mt-1 line-clamp-2 text-xs leading-5 text-muted-foreground">
        {props.body}
      </span>
      <span class="mt-2 flex flex-wrap items-center gap-2">
        <span class="for-you-card-meta">{props.metric}</span>
        <span class="text-xs text-muted-foreground">Open in {props.route}</span>
      </span>
    </span>
    <span class="for-you-row-action" aria-hidden="true">
      <ArrowUpRight class="h-4 w-4" />
    </span>
  </button>
)

const EmptyForYouCard: Component<{
  title: string
  body: string
  action: string
  onClick: () => void
}> = (props) => (
  <div class="rounded-2xl border border-dashed border-border bg-card/60 p-4">
    <h3 class="text-sm font-semibold text-foreground">{props.title}</h3>
    <p class="mt-1 text-sm leading-6 text-muted-foreground">{props.body}</p>
    <button
      type="button"
      class="mt-3 rounded-full bg-primary px-3 py-1.5 text-xs font-semibold text-primary-foreground transition-transform hover:scale-[1.02] focus:outline-none focus:ring-2 focus:ring-primary/35"
      onClick={props.onClick}
    >
      {props.action}
    </button>
  </div>
)

const ForYouSkeletonRow: Component = () => (
  <div class="h-[58px] rounded-xl bg-muted/40 animate-pulse" />
)

export default MemoriesSurface
