import { Database, Plus } from "@/components/v2/V2AppIcons"
import {
  type Component,
  createEffect,
  createMemo,
  createSignal,
  For,
  Match,
  Show,
  Switch,
} from "solid-js"
import { createStore, reconcile } from "solid-js/store"
import type { AppResponse } from "@/api/appStore"
import { Button } from "@/components/ui/button"
import ErrorState from "@/components/ui/ErrorState"
import { Input } from "@/components/ui/input"
import { usageFor, useEntitlements } from "@/hooks/useEntitlements"
import {
  atLimit,
  RESOURCE_DEDICATED_GRAPH,
  usageLabel,
} from "@/api/entitlements"
import { useCreateDedicatedGraph, useGraphs } from "@/hooks/useAppStore"
import { msg, T, useT, Var } from "@/i18n"
import GraphManagementCard from "./GraphManagementCard"
import IncomingGraphTransfers from "./IncomingGraphTransfers"
import { useAuth } from "@/hooks/useAuth"
import { hasErrorStatus } from "@/types/errors"

// DedicatedGraphsSection — create a single-purpose, user-owned knowledge graph
// and get a CI/agent key scoped to ONLY that graph. The graph shows up in the
// Memories tab; the key can never write to your main memory. "So easy an agent
// could do it" — the same flow is available via the CLI (`heyditto graphs ...`).
// The per-graph management card is shared with the Companies tab
// (GraphManagementCard).
const DedicatedGraphsSection: Component = () => {
  const t = useT()
  const graphsQuery = useGraphs()
  const { user } = useAuth()
  const createGraph = useCreateDedicatedGraph()

  const [name, setName] = createSignal("")

  // TanStack RETAINS .data when a background refetch fails (status flips to
  // "error" but data keeps the last value), so guard on isPending only — an
  // isSuccess guard would collapse to [] on a failed poll, unmounting every
  // graph card (losing un-copied one-time minted-key state). The error UI
  // below stays gated on `isError && graphs().length === 0`, so it only
  // renders when there is truly nothing to show.
  const [graphs, setGraphs] = createStore<AppResponse[]>([])
  let retainedUserID = user()?.uid
  createEffect(() => {
    const userID = user()?.uid
    if (retainedUserID !== userID || !userID) {
      retainedUserID = userID
      setGraphs(reconcile([], { key: "appID" }))
    }
  })
  createEffect(() => {
    if (
      hasErrorStatus(graphsQuery.error, 401) ||
      hasErrorStatus(graphsQuery.error, 403)
    ) {
      setGraphs(reconcile([], { key: "appID" }))
      return
    }
    if (graphsQuery.isSuccess && graphsQuery.data) {
      setGraphs(reconcile(graphsQuery.data.graphs, { key: "appID" }))
    }
  })
  // Apps own graphs. Order the flat list so standalone graphs come first, then
  // each app immediately followed by the graphs it owns — so the grouping reads
  // top-to-bottom without a nested component.
  const appNameById = createMemo(() => {
    const m = new Map<string, string>()
    for (const g of graphs)
      if (g.kind === "app") m.set(g.appID, g.name || g.appID)
    return m
  })
  const parentName = (g: AppResponse) =>
    g.parentAppID ? (appNameById().get(g.parentAppID) ?? g.parentAppID) : ""
  const sortedGraphs = createMemo<AppResponse[]>(() => {
    const all = graphs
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
  // Guard the .data read with isPending: an unguarded read while the
  // query is pending suspends the nearest boundary (app-wide AppSkeleton) — the
  // documented #1 regression class. Returns undefined until resolved (badge hides).
  const graphUsage = createMemo(() =>
    entitlements.isPending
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
          <Database class="h-4 w-4" /> <T>Your Spaces</T>
        </h3>
        <p class="text-xs text-muted-foreground">
          <T>
            Spaces organize agents, chats, and memories for a team or project.
            Each Space has its own access controls and can contain nested Spaces
            with separate keys.
          </T>
        </p>
      </div>

      {/* Graphs other accounts are transferring TO you — approve/deny here. */}
      <IncomingGraphTransfers />

      <form class="flex gap-2" onSubmit={onCreate}>
        <Input
          placeholder={t(msg("Space name (e.g. engineering)"))}
          aria-label={t(msg("New Space name"))}
          value={name()}
          onInput={(e) => setName(e.currentTarget.value)}
          disabled={createGraph.isPending || graphsAtLimit()}
        />
        <Button
          type="submit"
          disabled={createGraph.isPending || !name().trim() || graphsAtLimit()}
          title={
            graphsAtLimit()
              ? t(msg("You've reached your Space limit for this plan"))
              : undefined
          }
        >
          <Plus class="h-4 w-4" />
          <T>Create</T>
        </Button>
      </form>
      <Show when={graphUsageLabel()}>
        <p class="text-xs text-muted-foreground">
          <T>
            <Var>{graphUsageLabel()}</Var> Spaces used
          </T>
          <Show when={graphsAtLimit()}>
            <T>. Upgrade your plan to create more.</T>
          </Show>
        </p>
      </Show>

      {/* Ordered error → empty/content: a failed fetch surfaces a retry
          affordance instead of falling through to "No Spaces yet". Gated on
          "nothing to show" so a failed background refetch doesn't blow away
          an already-rendered list. */}
      <Switch
        fallback={
          <Show
            when={graphs.length > 0}
            fallback={
              <p class="text-xs text-muted-foreground">
                <T>No Spaces yet. Create one above.</T>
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
                    class={
                      g.parentAppID ? "ml-4 border-l-primary/40" : undefined
                    }
                    canTransfer
                    canArchive
                    canDelete
                    canPromote={g.kind !== "app" && !g.parentAppID}
                    canCreateChildGraph
                  />
                )}
              </For>
            </ul>
          </Show>
        }
      >
        <Match when={graphsQuery.isError && graphs.length === 0}>
          <ErrorState
            title={t(msg("Couldn't load your Spaces"))}
            message={t(
              msg(
                "Something went wrong fetching your Spaces. Check your connection and try again."
              )
            )}
            onRetry={() => void graphsQuery.refetch()}
          />
        </Match>
      </Switch>
    </section>
  )
}

export default DedicatedGraphsSection
