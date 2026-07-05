import { Database, Plus } from "lucide-solid"
import { type Component, createMemo, createSignal, For, Show } from "solid-js"
import type { AppResponse } from "@/api/appStore"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { usageFor, useEntitlements } from "@/hooks/useEntitlements"
import {
  atLimit,
  RESOURCE_DEDICATED_GRAPH,
  usageLabel,
} from "@/api/entitlements"
import { useCreateDedicatedGraph, useGraphs } from "@/hooks/useAppStore"
import GraphManagementCard from "./GraphManagementCard"
import IncomingGraphTransfers from "./IncomingGraphTransfers"

// DedicatedGraphsSection — create a single-purpose, user-owned knowledge graph
// and get a CI/agent key scoped to ONLY that graph. The graph shows up in the
// Memories tab; the key can never write to your main memory. "So easy an agent
// could do it" — the same flow is available via the CLI (`heyditto graphs ...`).
// The per-graph management card is shared with the Companies tab
// (GraphManagementCard).
const DedicatedGraphsSection: Component = () => {
  const graphsQuery = useGraphs()
  const createGraph = useCreateDedicatedGraph()

  const [name, setName] = createSignal("")

  const graphs = createMemo<AppResponse[]>(() =>
    graphsQuery.isLoading ? [] : (graphsQuery.data?.graphs ?? [])
  )
  // Apps own graphs. Order the flat list so standalone graphs come first, then
  // each app immediately followed by the graphs it owns — so the grouping reads
  // top-to-bottom without a nested component.
  const appNameById = createMemo(() => {
    const m = new Map<string, string>()
    for (const g of graphs())
      if (g.kind === "app") m.set(g.appID, g.name || g.appID)
    return m
  })
  const parentName = (g: AppResponse) =>
    g.parentAppID ? (appNameById().get(g.parentAppID) ?? g.parentAppID) : ""
  const sortedGraphs = createMemo<AppResponse[]>(() => {
    const all = graphs()
    const apps = all.filter((g) => g.kind === "app")
    const childrenOf = (id: string) => all.filter((g) => g.parentAppID === id)
    const standalone = all.filter(
      (g) => g.kind !== "app" && !appNameById().has(g.parentAppID)
    )
    const out: AppResponse[] = [...standalone]
    for (const a of apps) {
      out.push(a)
      out.push(...childrenOf(a.appID))
    }
    return out
  })

  // Personal dedicated-graph entitlement (DB-configured tier limit). Used to show
  // "X of Y" and pre-disable Create at the cap; the backend still enforces (402).
  const entitlements = useEntitlements()
  // Guard the .data read with isLoading||isPending: an unguarded read while the
  // query is pending suspends the nearest boundary (app-wide AppSkeleton) — the
  // documented #1 regression class. Returns undefined until resolved (badge hides).
  const graphUsage = createMemo(() =>
    entitlements.isLoading || entitlements.isPending
      ? undefined
      : usageFor(entitlements.data, RESOURCE_DEDICATED_GRAPH)
  )
  const graphsAtLimit = createMemo(() => atLimit(graphUsage()))
  const graphUsageLabel = createMemo(() => usageLabel(graphUsage()))

  const onCreate = (e: Event) => {
    e.preventDefault()
    const n = name().trim()
    if (!n) return
    createGraph.mutate(n, { onSuccess: () => setName("") })
  }

  return (
    <section class="space-y-3">
      <div class="space-y-1">
        <h3 class="flex items-center gap-2 text-sm font-semibold">
          <Database class="h-4 w-4" /> Dedicated graphs
        </h3>
        <p class="text-xs text-muted-foreground">
          A single-purpose knowledge graph you own — perfect for an agent in CI.
          Create one, drop its key into your pipeline, and the agent's memories
          land here (viewable in your Memories tab) without ever touching your
          main memory. Turn a graph into an <span class="font-medium">app</span>{" "}
          to publish it and let it own several graphs — each with its own keys.
        </p>
      </div>

      {/* Graphs other accounts are transferring TO you — approve/deny here. */}
      <IncomingGraphTransfers />

      <form class="flex gap-2" onSubmit={onCreate}>
        <Input
          placeholder="Graph name (e.g. feedback-triager)"
          value={name()}
          onInput={(e) => setName(e.currentTarget.value)}
          disabled={createGraph.isPending || graphsAtLimit()}
        />
        <Button
          type="submit"
          disabled={createGraph.isPending || !name().trim() || graphsAtLimit()}
          title={
            graphsAtLimit()
              ? "You've reached your graph limit for this plan"
              : undefined
          }
        >
          <Plus class="h-4 w-4" />
          Create
        </Button>
      </form>
      <Show when={graphUsageLabel()}>
        <p class="text-xs text-muted-foreground">
          {graphUsageLabel()} graphs used
          <Show when={graphsAtLimit()}>
            {" "}
            — upgrade your plan to create more.
          </Show>
        </p>
      </Show>

      <Show
        when={graphs().length > 0}
        fallback={
          <p class="text-xs text-muted-foreground">
            No dedicated graphs yet. Create one above.
          </p>
        }
      >
        <ul class="space-y-2">
          <For each={sortedGraphs()}>
            {(g) => (
              <GraphManagementCard
                appID={g.appID}
                name={g.name}
                kind={g.kind}
                archived={g.archived}
                parentName={parentName(g)}
                class={g.parentAppID ? "ml-4 border-l-primary/40" : undefined}
                canTransfer
                canArchive
                canDelete
                canPromote={g.kind !== "app" && !g.parentAppID}
                canCreateChildGraph={g.kind === "app"}
              />
            )}
          </For>
        </ul>
      </Show>
    </section>
  )
}

export default DedicatedGraphsSection
