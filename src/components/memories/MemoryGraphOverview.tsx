import {
  type Component,
  createEffect,
  createMemo,
  createResource,
  createSignal,
  For,
  lazy,
  Show,
} from "solid-js"
import { ArrowLeft } from "lucide-solid"
import { getKGGraphOverview, type KGGraphOverview } from "@/api/kg"
import { useActiveGraphKgID } from "@/hooks/useActiveGraph"
import { msg, T, useT, Var } from "@/i18n"
import { DittoHTTPError, ResponseValidationError } from "@/types/errors"
import { clusterColor } from "./map/colors"

const MemoryMapView = lazy(() => import("./MemoryMapView"))

type OverviewResult =
  | { kind: "clusters"; graph: KGGraphOverview }
  | { kind: "legacy" }

type Selection = {
  kg: string
  cluster: KGGraphOverview["clusters"][number]
}

const MemoryGraphOverview: Component<{
  v2?: boolean
  compactSmallGraph?: boolean
}> = (props) => {
  const t = useT()
  const activeKgID = useActiveGraphKgID()
  const [selected, setSelected] = createSignal<Selection | null>(null)
  const [staleGraph, setStaleGraph] = createSignal<string | null>(null)
  const clusterButtons = new Map<number, HTMLButtonElement>()
  let backButton: HTMLButtonElement | undefined = undefined
  let topicsHeading: HTMLHeadingElement | undefined = undefined
  const [overview, { refetch }] = createResource(
    activeKgID,
    async (kg, info): Promise<OverviewResult> => {
      const result = await getKGGraphOverview(
        kg,
        info.refetching === "no-cache" ? "no-cache" : undefined
      )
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
    }
  )
  const currentSelection = createMemo(() => {
    const selection = selected()
    return selection?.kg === activeKgID() ? selection : null
  })
  // Using latest avoids suspending the entire Memories surface during a retry.
  const result = () =>
    overview.state === "ready" ? overview.latest : undefined
  const clusters = () =>
    result()?.kind === "clusters"
      ? (result() as Extract<OverviewResult, { kind: "clusters" }>).graph
          .clusters
      : []
  const largest = () =>
    Math.max(1, ...clusters().map((cluster) => cluster.size))
  const refreshOverview = () => {
    setSelected(null)
    void refetch("no-cache")
  }
  const refreshAfterStale = () => {
    setStaleGraph(activeKgID() ?? null)
    refreshOverview()
  }
  createEffect(() => {
    if (
      staleGraph() === activeKgID() &&
      overview.state === "ready" &&
      !currentSelection()
    ) {
      queueMicrotask(() => topicsHeading?.focus())
    }
  })
  const openCluster = (cluster: Selection["cluster"]) => {
    const kg = activeKgID()
    if (kg === undefined) return
    setStaleGraph(null)
    setSelected({ kg, cluster })
    queueMicrotask(() => backButton?.focus())
  }
  const closeCluster = () => {
    const id = selected()?.cluster.id
    setSelected(null)
    queueMicrotask(() => {
      if (id !== undefined) clusterButtons.get(id)?.focus()
    })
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
                <p class="text-xs text-muted-foreground">
                  <T>Choose a topic to explore its subjects.</T>
                </p>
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
                  <T>
                    <Var>{clusters().length}</Var> topics
                  </T>
                </span>
              </Show>
            </div>
            <Show
              when={
                overview.state === "pending" || overview.state === "refreshing"
              }
            >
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
                <MemoryMapView
                  v2={props.v2}
                  compactSmallGraph={props.compactSmallGraph}
                />
              </div>
            </Show>
            <Show when={result()?.kind === "clusters"}>
              <div class="min-h-0 flex-1 overflow-y-auto">
                <div class="mx-auto flex max-w-5xl flex-col items-center gap-5 px-4 py-8 sm:px-8">
                  <p class="max-w-md text-center text-sm text-muted-foreground">
                    <T>
                      A snapshot of your strongest topics. Open one to see its
                      leading subjects.
                    </T>
                  </p>
                  <ul
                    class="flex max-w-4xl flex-wrap items-center justify-center gap-3 sm:gap-5"
                    aria-label={t(msg("Memory topics"))}
                  >
                    <For each={clusters()}>
                      {(cluster, index) => {
                        const diameter = () =>
                          104 +
                          Math.round(48 * Math.sqrt(cluster.size / largest()))
                        const color = () => clusterColor(index())
                        return (
                          <li>
                            <button
                              ref={(element) =>
                                clusterButtons.set(cluster.id, element)
                              }
                              type="button"
                              onClick={() => openCluster(cluster)}
                              aria-label={t(
                                msg("Explore {{label}}, {{count}} subjects"),
                                {
                                  label:
                                    cluster.label || t(msg("Unnamed topic")),
                                  count: cluster.size,
                                }
                              )}
                              class="flex flex-col items-center justify-center gap-1 rounded-full border border-border bg-muted/50 p-3 text-center text-foreground transition-colors hover:bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary"
                              style={{
                                width: `${diameter()}px`,
                                height: `${diameter()}px`,
                                "border-color": color(),
                              }}
                            >
                              <span class="line-clamp-3 max-w-[13ch] break-words text-xs font-semibold leading-snug sm:text-sm">
                                {cluster.label || <T>Unnamed topic</T>}
                              </span>
                              <span class="text-[11px] tabular-nums text-muted-foreground">
                                <T>
                                  <Var>{cluster.size}</Var> subjects
                                </T>
                              </span>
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
                class="flex min-h-10 items-center gap-1.5 rounded-md px-2 text-sm text-foreground hover:bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary"
              >
                <ArrowLeft class="h-4 w-4" aria-hidden="true" />
                <T>All topics</T>
              </button>
              <span class="min-w-0 truncate text-sm font-semibold text-foreground">
                {selection.cluster.label || <T>Unnamed topic</T>}
              </span>
            </div>
            <div class="min-h-0 flex-1">
              <MemoryMapView
                v2={props.v2}
                compactSmallGraph={props.compactSmallGraph}
                cluster={{
                  id: selection.cluster.id,
                  fingerprint: selection.cluster.fingerprint,
                }}
                onStale={refreshAfterStale}
              />
            </div>
          </>
        )}
      </Show>
    </div>
  )
}

export default MemoryGraphOverview
