import { useLocation, useNavigate } from "@solidjs/router"
import { BookOpen, Check } from "lucide-solid"
import {
  createSignal,
  Errored,
  lazy,
  Loading,
  Match,
  onCleanup,
  Show,
  Switch,
} from "solid-js"
import "@/components/shell/semantic.css"
import "@/components/space-graph/map.css"
import type { AccessibleKnowledgeGraph } from "@/api/accessibleKnowledgeGraphs"
import { Button } from "@/components/ui/button"
import { graphAliasMatches } from "@/hooks/activeGraphParam"
import { useAuth } from "@/hooks/useAuth"
import { useAccessibleKnowledgeGraphs } from "@/hooks/useAccessibleKnowledgeGraphs"
import { useSubscribeKnowledgeGraph } from "@/hooks/useKnowledgeGraphs"
import {
  usePublicSpaceSummary,
  usePublishedGraph,
} from "@/hooks/usePublicSpaceSummary"
import { T } from "@/i18n"
import { queryData } from "@/lib/queryData"
import {
  subscribedSpaceDestination,
  subscriptionDestination,
  subscriptionHandle,
} from "@/lib/spaceLink"

const SpaceGraph = lazy(() => import("@/components/space-graph/SpaceGraph"))

function findSpace(
  entries: readonly AccessibleKnowledgeGraph[] | undefined,
  handle: string | null,
  kgId?: string
) {
  if (kgId)
    return entries?.find((entry) => entry.canRead && entry.kgID === kgId)
  if (!handle) return undefined
  const requested = "@" + handle.toLowerCase()
  // Prefer the exact public alias over an unprefixed picker equivalent.
  return (
    entries?.find(
      (entry) => entry.canRead && entry.alias.toLowerCase() === requested
    ) ??
    entries?.find(
      (entry) =>
        entry.canRead &&
        !entry.isMain &&
        graphAliasMatches(entry.alias.toLowerCase(), requested)
    )
  )
}

export default function PublicSpace(props: { handle: string }) {
  const { user, isLoading } = useAuth()
  const navigate = useNavigate()
  const location = useLocation()
  const handle = () => subscriptionHandle(props.handle)
  const info = usePublicSpaceSummary(handle)
  const graph = usePublishedGraph(() => (info.isSuccess ? handle() : null))
  const picker = useAccessibleKnowledgeGraphs()
  const subscribe = useSubscribeKnowledgeGraph()
  const [joined, setJoined] = createSignal<{ uid: string; kgId?: string }>()
  const [opening, setOpening] = createSignal(false)
  let disposed = false
  onCleanup(() => {
    disposed = true
  })
  const membership = () =>
    joined()?.uid === user()?.uid ? joined() : undefined
  const existing = () =>
    user()?.uid &&
    findSpace(queryData(picker)?.knowledgeGraphs, handle(), membership()?.kgId)
  const open = (alias: string) =>
    navigate(subscribedSpaceDestination(alias, location.search))

  async function submit() {
    const target = handle()
    if (!target || isLoading() || subscribe.isPending || opening()) return
    const uid = user()?.uid
    if (!uid) {
      navigate(
        "/login?redirect=" +
          encodeURIComponent(subscriptionDestination(target, location.search))
      )
      return
    }
    const accessible = existing()
    if (accessible) return open(accessible.alias)
    setOpening(true)
    try {
      const result = membership() ?? (await subscribe.mutate(target))
      if (disposed || uid !== user()?.uid) return
      setJoined({ uid, kgId: result.kgId })
      // A company child may be listed under the owner's picker alias.
      const refreshed = await picker.refetch()
      if (disposed || uid !== user()?.uid || refreshed.isError) return
      const match = findSpace(
        refreshed.data?.knowledgeGraphs,
        target,
        result.kgId
      )
      if (match) open(match.alias)
    } catch {
      // The mutation reports its error. A picker retry must never subscribe twice.
    } finally {
      if (!disposed) setOpening(false)
    }
  }
  return (
    <main class="h-dvh w-full overflow-y-auto bg-background text-foreground">
      <div class="mx-auto flex min-h-full w-full max-w-7xl flex-col justify-center px-4 py-6 sm:px-8 lg:py-12">
        <Switch>
          <Match when={!handle() || info.isError}>
            <div class="mx-auto max-w-sm space-y-4">
              <h1 class="text-2xl font-semibold">
                <T>This Space is unavailable</T>
              </h1>
              <p>
                <T>
                  Check the link or ask the owner if the Space is still public.
                </T>
              </p>
              <Show when={handle()}>
                <Button variant="outline" onClick={() => void info.refetch()}>
                  <T>Try again</T>
                </Button>
              </Show>
            </div>
          </Match>
          <Match when={info.isPending}>
            <p role="status">
              <T>Loading Space…</T>
            </p>
          </Match>
          <Match when={queryData(info)}>
            <div class="grid items-center gap-6 lg:grid-cols-[minmax(18rem,1fr)_2fr] lg:gap-12">
              <section class="min-w-0 space-y-4 break-words lg:space-y-6">
                <div class="flex items-center gap-2 text-sm font-medium text-muted-foreground">
                  <BookOpen class="size-4" /> <T>Ditto Space</T>
                </div>
                <header class="space-y-2">
                  <h1 class="text-3xl font-semibold tracking-tight lg:text-5xl">
                    {queryData(info)?.title || "@" + handle()}
                  </h1>
                  <Show when={queryData(info)?.title}>
                    <p class="text-sm text-muted-foreground">@{handle()}</p>
                  </Show>
                </header>
                <Show when={queryData(info)?.description}>
                  <p class="leading-relaxed whitespace-pre-line">
                    {queryData(info)?.description}
                  </p>
                </Show>
                <div class="space-y-3">
                  <p class="text-sm leading-relaxed text-muted-foreground">
                    <T>
                      Your agents can search this Space’s existing and future
                      notes. You can unsubscribe in Settings.
                    </T>
                  </p>
                  <Show when={existing() || membership()}>
                    <p role="status" class="flex items-center gap-2 text-sm">
                      <Check class="size-4" />
                      <T>Subscribed</T>
                    </p>
                  </Show>
                  <Show when={subscribe.isError && !membership()}>
                    <p role="alert">
                      <T>Could not subscribe. Please try again.</T>
                    </p>
                  </Show>
                  <Show when={membership() && !existing() && !opening()}>
                    <p role="alert">
                      <T>This Space isn’t ready to open yet. Try again.</T>
                    </p>
                  </Show>
                  <Button
                    class="h-12 w-full rounded-xl text-base"
                    disabled={
                      isLoading() ||
                      subscribe.isPending ||
                      opening() ||
                      (!!user()?.uid && picker.isPending)
                    }
                    onClick={() => void submit()}
                  >
                    <Switch fallback={<T>Subscribe</T>}>
                      <Match when={!user()?.uid}>
                        <T>Sign in to subscribe</T>
                      </Match>
                      <Match when={existing() || membership()}>
                        <T>Open Space</T>
                      </Match>
                    </Switch>
                  </Button>
                </div>
              </section>
              <div class="portal-scope grid h-[clamp(24rem,56dvh,36rem)] grid-cols-[minmax(0,1fr)] grid-rows-[minmax(0,1fr)] min-w-0 overflow-hidden rounded-3xl border bg-card lg:h-[clamp(28rem,75dvh,48rem)]">
                <Switch>
                  <Match when={graph.isError}>
                    <div class="m-auto space-y-3 text-center">
                      <p>
                        <T>Preview unavailable</T>
                      </p>
                      <Button
                        variant="outline"
                        onClick={() => void graph.refetch()}
                      >
                        <T>Retry preview</T>
                      </Button>
                    </div>
                  </Match>
                  <Match when={graph.isPending}>
                    <p class="m-auto" role="status">
                      <T>Loading preview…</T>
                    </p>
                  </Match>
                  <Match when={queryData(graph)} keyed>
                    {(data) => (
                      <Show
                        when={data.nodes.length}
                        fallback={
                          <p class="m-auto">
                            <T>No published notes yet.</T>
                          </p>
                        }
                      >
                        <Errored
                          fallback={
                            <p class="m-auto">
                              <T>Preview unavailable</T>
                            </p>
                          }
                        >
                          <Loading
                            fallback={
                              <p class="m-auto" role="status">
                                <T>Loading preview…</T>
                              </p>
                            }
                          >
                            <SpaceGraph data={data} />
                          </Loading>
                        </Errored>
                      </Show>
                    )}
                  </Match>
                </Switch>
              </div>
            </div>
          </Match>
        </Switch>
      </div>
    </main>
  )
}
