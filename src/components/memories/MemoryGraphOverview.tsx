import { useSearchParams } from "@solidjs/router"
import {
  type Component,
  createEffect,
  createMemo,
  createSignal,
  For,
  lazy,
  onCleanup,
  refresh,
  Show,
} from "solid-js"
import { ArrowLeft, ArrowRight, List, Network, Search } from "lucide-solid"
import { getKGGraphOverview, type KGGraphOverview } from "@/api/kg"
import { useActiveGraphKgID } from "@/hooks/useActiveGraph"
import { msg, Plural, T, useT } from "@/i18n"
import { MEMORY_TOPIC_PARAM } from "@/lib/memoryTopicRoute"
import { holdFocusWhileDropped } from "@/lib/restoreFocusIfDropped"
import { DittoHTTPError, ResponseValidationError } from "@/types/errors"
import { clusterColor } from "./map/colors"
import { useMemoryViewMode } from "./useMemoryViewMode"

const MemoryMapView = lazy(() => import("./MemoryMapView"))

type OverviewResult =
  | { kind: "clusters"; graph: KGGraphOverview }
  | { kind: "legacy" }

type Selection = {
  kg: string
  cluster: KGGraphOverview["clusters"][number]
}

// Pseudo-topic for the subjects the clustering left out. Cluster ids are never
// negative, so this cannot collide with a real one.
const UNCLUSTERED_ID = -1

const MemoryGraphOverview: Component<{
  compactSmallGraph?: boolean
}> = (props) => {
  const t = useT()
  const activeKgID = useActiveGraphKgID()
  const [selected, setSelected] = createSignal<Selection | null>(null)
  // The open topic is also in the address, so Back returns to all topics and a
  // reload or link opens the same one.
  const [params, setParams] = useSearchParams()
  const [topicView, setTopicView] = useMemoryViewMode("ditto:memory-topic-view")
  const [topicSearch, setTopicSearch] = createSignal("")
  createEffect(activeKgID, (_, previous) => {
    if (previous !== undefined) setTopicSearch("")
  })
  const [staleGraph, setStaleGraph] = createSignal<string | null>(null)
  const clusterButtons = new Map<number, HTMLButtonElement>()
  let backButton: HTMLButtonElement | undefined = undefined
  let topicsHeading: HTMLHeadingElement | undefined = undefined
  let topicSearchInput: HTMLInputElement | undefined = undefined
  let bypassCache = false
  const request = createMemo(async () => {
    const kg = activeKgID()
    if (kg === undefined) return { kg, value: undefined, error: undefined }
    const cacheMode = bypassCache ? "no-cache" : undefined
    bypassCache = false
    try {
      const value = await (async (): Promise<OverviewResult> => {
        const result = await getKGGraphOverview(kg, cacheMode)
        if (result.err) {
          // Older preview backends may not have this route yet. The legacy map
          // still requests at most 80 subjects and 300 edges.
          if (
            (result.err instanceof DittoHTTPError &&
              [400, 404, 405].includes(result.err.status)) ||
            result.err instanceof ResponseValidationError
          ) {
            return { kind: "legacy" }
          }
          throw result.err
        }
        if (!result.ok || result.ok.clusters.length === 0) {
          return { kind: "legacy" }
        }
        return { kind: "clusters", graph: result.ok }
      })()
      return { kg, value, error: undefined }
    } catch (error) {
      return { kg, value: undefined, error }
    }
  })
  const [settled, setSettled] = createSignal<ReturnType<typeof request>>()
  createEffect(request, (value) => {
    setSettled(value)
  })
  const overview = {
    get state() {
      if (!settled() || settled()?.kg !== activeKgID()) return "pending"
      return settled()?.error ? "errored" : "ready"
    },
    get error() {
      return settled()?.kg === activeKgID() ? settled()?.error : undefined
    },
  }
  const currentSelection = createMemo(() => {
    const selection = selected()
    return selection?.kg === activeKgID() ? selection : null
  })
  // Publish settled results without registering the whole surface as async.
  const result = () =>
    overview.state === "ready" ? settled()?.value : undefined
  const clusters = () =>
    result()?.kind === "clusters"
      ? (result() as Extract<OverviewResult, { kind: "clusters" }>).graph
          .clusters
      : []
  const clusterLabel = (cluster: Selection["cluster"]) =>
    cluster.id === UNCLUSTERED_ID
      ? t(msg("Other subjects"))
      : cluster.label || t(msg("Unnamed topic"))
  // Subjects in no cluster would otherwise be unreachable from the map, so the
  // overview lists them as one more entry after the real topics (DITTO-2013).
  const topicEntries = createMemo(() => {
    const value = result()
    const unclustered =
      value?.kind === "clusters" ? value.graph.unclusteredSubjects : 0
    if (unclustered <= 0) return clusters()
    return [
      ...clusters(),
      {
        id: UNCLUSTERED_ID,
        label: "",
        size: unclustered,
        fingerprint: "",
        coherence: 1,
      },
    ]
  })
  const visibleClusters = createMemo(() => {
    const search = topicSearch().trim().toLocaleLowerCase()
    return topicEntries().filter(
      (cluster) =>
        !search || clusterLabel(cluster).toLocaleLowerCase().includes(search)
    )
  })
  const visibleTopicCount = () =>
    visibleClusters().filter((cluster) => cluster.id !== UNCLUSTERED_ID).length
  const largest = createMemo(() =>
    Math.max(1, ...clusters().map((cluster) => cluster.size))
  )
  const clusterRanks = createMemo(() => {
    const ranks = new Map<number, number>()
    clusters().forEach((cluster, index) => {
      // Preserve the original first-match rank even if a response repeats an ID.
      if (!ranks.has(cluster.id)) ranks.set(cluster.id, index)
    })
    return ranks
  })
  createEffect(
    () => ({
      topic: params[MEMORY_TOPIC_PARAM],
      ready: overview.state === "ready",
    }),
    ({ topic, ready }, previous) => {
      if (topic === undefined) {
        if (previous?.topic !== undefined && selected()) showAllTopics()
        return
      }
      const kg = activeKgID()
      // Topics that changed under the reader wait for a new choice.
      if (!ready || kg === undefined || staleGraph() === kg) return
      const cluster = topicEntries().find((entry) => String(entry.id) === topic)
      if (cluster && selected()?.cluster.id !== cluster.id)
        setSelected({ kg, cluster })
    }
  )
  const refreshOverview = () => {
    setSelected(null)
    if (params[MEMORY_TOPIC_PARAM] !== undefined)
      setParams({ [MEMORY_TOPIC_PARAM]: undefined }, { replace: true })
    bypassCache = true
    void refresh(request)
  }
  const refreshAfterStale = () => {
    setStaleGraph(activeKgID() ?? null)
    refreshOverview()
  }
  createEffect(
    () =>
      staleGraph() === activeKgID() &&
      overview.state === "ready" &&
      !currentSelection(),
    (ready) => {
      if (ready) {
        queueMicrotask(() => topicsHeading?.focus())
      }
    }
  )
  // The first topic opened waits for the map's lazy chunk, so the back button
  // can mount well after the click. The window allows for a slow download.
  let releaseFocus: (() => void) | undefined
  onCleanup(() => releaseFocus?.())
  const openCluster = (cluster: Selection["cluster"]) => {
    const kg = activeKgID()
    if (kg === undefined) return
    setStaleGraph(null)
    setSelected({ kg, cluster })
    setParams({ [MEMORY_TOPIC_PARAM]: String(cluster.id) })
    releaseFocus?.()
    releaseFocus = holdFocusWhileDropped(() => backButton, {
      preventScroll: true,
      windowMs: 15_000,
    })
  }
  const showAllTopics = () => {
    releaseFocus?.()
    const id = selected()?.cluster.id
    setSelected(null)
    queueMicrotask(() => {
      const button = id !== undefined ? clusterButtons.get(id) : undefined
      if (button?.isConnected) button.focus()
      else topicsHeading?.focus()
    })
  }
  const closeCluster = () => {
    showAllTopics()
    setParams({ [MEMORY_TOPIC_PARAM]: undefined })
  }

  return (
    <div class="flex h-full min-h-0 flex-col">
      <Show
        when={currentSelection()}
        keyed
        fallback={
          <>
            <div class="flex shrink-0 items-center justify-between gap-3 border-b border-border px-4 py-3">
              <div>
                <h2
                  ref={(element) => {
                    topicsHeading = element
                  }}
                  tabindex={-1}
                  class="text-sm font-semibold text-foreground"
                >
                  <T>Memory topics</T>
                </h2>
                <Show
                  when={
                    staleGraph() === activeKgID() &&
                    overview.state !== "errored"
                  }
                >
                  <p role="status" class="text-xs text-muted-foreground">
                    <Show
                      when={overview.state === "ready"}
                      fallback={<T>Topics changed. Refreshing the list…</T>}
                    >
                      <T>Topics updated. Choose a topic again.</T>
                    </Show>
                  </p>
                </Show>
              </div>
              <Show when={result()?.kind === "clusters"}>
                <span class="text-xs text-muted-foreground">
                  <Plural
                    n={visibleTopicCount()}
                    one="1 topic"
                    other="{n} topics"
                  />
                </span>
              </Show>
            </div>
            <Show when={overview.state === "pending"}>
              <div
                class="flex flex-1 flex-wrap content-center justify-center gap-4 p-6"
                aria-label={t(msg("Loading memory topics"))}
              >
                <For each={[0, 1, 2, 3, 4, 5]}>
                  {(index) => (
                    <span
                      class="h-28 w-28 animate-pulse rounded-full bg-muted"
                      style={{ opacity: String(1 - index * 0.1) }}
                      aria-hidden="true"
                    />
                  )}
                </For>
              </div>
            </Show>
            <Show when={overview.error}>
              <div class="flex flex-1 flex-col items-center justify-center gap-3 p-6 text-center">
                <p class="text-sm text-muted-foreground">
                  <T>Couldn't load your memory topics.</T>
                </p>
                <button
                  type="button"
                  onClick={refreshOverview}
                  class="rounded-md border border-border px-3 py-2 text-sm text-foreground hover:bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary"
                >
                  <T>Try again</T>
                </button>
              </div>
            </Show>
            <Show when={result()?.kind === "legacy"}>
              <div class="min-h-0 flex-1">
                <MemoryMapView compactSmallGraph={props.compactSmallGraph} />
              </div>
            </Show>
            <Show when={result()?.kind === "clusters"}>
              <div class="min-h-0 flex-1 overflow-y-auto">
                <div class="mx-auto flex w-full max-w-5xl flex-col gap-4 px-4 py-4 sm:px-6">
                  <div class="flex flex-wrap items-center gap-2">
                    <label class="flex min-h-11 min-w-0 flex-1 items-center gap-2 rounded-lg border border-border bg-background px-3 focus-within:ring-2 focus-within:ring-ring">
                      <Search
                        class="h-4 w-4 shrink-0 text-muted-foreground"
                        aria-hidden="true"
                      />
                      <input
                        ref={(element) => {
                          topicSearchInput = element
                        }}
                        type="search"
                        value={topicSearch()}
                        onInput={(event) =>
                          setTopicSearch(event.currentTarget.value)
                        }
                        placeholder={t(msg("Find a topic"))}
                        aria-label={t(msg("Find a memory topic"))}
                        class="h-11 w-full min-w-0 bg-transparent text-base text-foreground outline-none sm:text-sm"
                      />
                    </label>
                    <div
                      class="flex shrink-0 rounded-lg border border-border p-0.5"
                      role="group"
                      aria-label={t(msg("Topic view"))}
                    >
                      <button
                        type="button"
                        aria-pressed={topicView() === "list" ? "true" : "false"}
                        aria-label={t(msg("List view"))}
                        onClick={() => setTopicView("list")}
                        class="flex h-11 w-11 items-center justify-center rounded-md text-muted-foreground hover:bg-muted aria-pressed:bg-muted aria-pressed:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                      >
                        <List class="h-4 w-4" />
                      </button>
                      <button
                        type="button"
                        aria-pressed={topicView() === "map" ? "true" : "false"}
                        aria-label={t(msg("Map view"))}
                        onClick={() => setTopicView("map")}
                        class="flex h-11 w-11 items-center justify-center rounded-md text-muted-foreground hover:bg-muted aria-pressed:bg-muted aria-pressed:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                      >
                        <Network class="h-4 w-4" />
                      </button>
                    </div>
                  </div>
                  <Show when={visibleClusters().length === 0}>
                    <div class="flex flex-col items-center gap-3 py-8 text-center">
                      <p class="text-sm text-muted-foreground">
                        {t(msg("No matching topics"))}
                      </p>
                      <button
                        type="button"
                        onClick={() => {
                          // The button unmounts with the empty state, so hand
                          // focus back to the search before clearing it.
                          topicSearchInput?.focus()
                          setTopicSearch("")
                        }}
                        class="min-h-11 rounded-lg border border-border px-4 text-sm text-foreground hover:bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                      >
                        {t(msg("Clear search"))}
                      </button>
                    </div>
                  </Show>
                  <ul
                    class={
                      topicView() === "list"
                        ? "m-0 flex w-full list-none flex-col p-0"
                        : "m-0 flex w-full list-none flex-wrap items-center justify-center gap-3 p-4 sm:gap-5"
                    }
                    aria-label={t(msg("Memory topics"))}
                  >
                    <For each={visibleClusters()}>
                      {(cluster) => {
                        const diameter = () =>
                          104 +
                          Math.round(
                            48 *
                              Math.sqrt(Math.min(1, cluster.size / largest()))
                          )
                        const color = () =>
                          cluster.id === UNCLUSTERED_ID
                            ? undefined
                            : clusterColor(clusterRanks().get(cluster.id) ?? 0)
                        return (
                          <li
                            class={
                              topicView() === "list"
                                ? "w-full border-b border-border/60 last:border-b-0"
                                : ""
                            }
                          >
                            <button
                              ref={(element) =>
                                clusterButtons.set(cluster.id, element)
                              }
                              type="button"
                              onClick={() => openCluster(cluster)}
                              aria-label={t(
                                cluster.size === 1
                                  ? msg("Explore {{label}}, {{count}} subject")
                                  : msg(
                                      "Explore {{label}}, {{count}} subjects"
                                    ),
                                {
                                  label: clusterLabel(cluster),
                                  count: cluster.size,
                                }
                              )}
                              class={
                                topicView() === "list"
                                  ? "flex min-h-16 w-full items-center gap-3 rounded-lg px-3 py-3 text-left text-foreground hover:bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary"
                                  : "flex flex-col items-center justify-center gap-1 rounded-full border border-border bg-muted/50 p-3 text-center text-foreground transition-colors hover:bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary"
                              }
                              style={
                                topicView() === "map"
                                  ? {
                                      width: `${diameter()}px`,
                                      height: `${diameter()}px`,
                                      ...(color()
                                        ? { "border-color": color() }
                                        : {}),
                                    }
                                  : undefined
                              }
                            >
                              <Show when={topicView() === "list"}>
                                <Network
                                  class="h-5 w-5 shrink-0 text-muted-foreground"
                                  aria-hidden="true"
                                />
                              </Show>
                              <span
                                class={
                                  topicView() === "list"
                                    ? "min-w-0 flex-1 break-words text-sm font-medium leading-snug"
                                    : "line-clamp-3 max-w-[13ch] break-words text-sm font-semibold leading-snug"
                                }
                              >
                                {clusterLabel(cluster)}
                              </span>
                              <span class="shrink-0 text-xs tabular-nums text-muted-foreground">
                                <Plural
                                  n={cluster.size}
                                  one="1 subject"
                                  other="{n} subjects"
                                />
                              </span>
                              <Show when={topicView() === "list"}>
                                <ArrowRight
                                  class="h-4 w-4 shrink-0 text-muted-foreground"
                                  aria-hidden="true"
                                />
                              </Show>
                            </button>
                          </li>
                        )
                      }}
                    </For>
                  </ul>
                  <Show
                    when={
                      (
                        result() as Extract<
                          OverviewResult,
                          { kind: "clusters" }
                        >
                      ).graph.hasMoreClusters
                    }
                  >
                    <p class="text-center text-xs text-muted-foreground">
                      <T>Showing the strongest topics in this memory.</T>
                    </p>
                  </Show>
                </div>
              </div>
            </Show>
          </>
        }
      >
        {(selection) => (
          <>
            <div class="flex shrink-0 items-center gap-3 border-b border-border px-3 py-2">
              <button
                ref={(element) => {
                  backButton = element
                }}
                type="button"
                onClick={closeCluster}
                class="flex min-h-11 items-center gap-1.5 rounded-md px-2 text-sm text-foreground hover:bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary"
              >
                <ArrowLeft class="h-4 w-4" aria-hidden="true" />
                <T>All topics</T>
              </button>
              <span class="min-w-0 break-words text-sm font-semibold text-foreground">
                {clusterLabel(selection.cluster)}
              </span>
            </div>
            <div class="min-h-0 flex-1">
              <Show
                when={selection.cluster.id !== UNCLUSTERED_ID}
                fallback={
                  <MemoryMapView
                    compactSmallGraph={props.compactSmallGraph}
                    unclustered
                  />
                }
              >
                <MemoryMapView
                  compactSmallGraph={props.compactSmallGraph}
                  cluster={{
                    id: selection.cluster.id,
                    fingerprint: selection.cluster.fingerprint,
                  }}
                  onStale={refreshAfterStale}
                />
              </Show>
            </div>
          </>
        )}
      </Show>
    </div>
  )
}

export default MemoryGraphOverview
