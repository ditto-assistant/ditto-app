import { useLocation, useNavigate } from "@solidjs/router"
import {
  createEffect,
  createMemo,
  createSignal,
  createUniqueId,
  For,
  on,
  onCleanup,
  Show,
  untrack,
} from "solid-js"
import {
  type AccessibleKnowledgeGraph,
  knowledgeGraphLabel,
} from "@/api/accessibleKnowledgeGraphs"
import { type ChatAgent, chatAgentDisplayName } from "@/api/chatAgents"
import { canMoveAgent } from "@/components/agents/agentMoveMerge"
import { MoveAgentDialog } from "@/components/agents/MoveAgentDialog"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog"
import { V2Icon } from "@/components/v2/V2Brand"
import { activeGraphAlias } from "@/hooks/activeGraphParam"
import {
  findKnowledgeGraphByAlias,
  useAccessibleKnowledgeGraphs,
} from "@/hooks/useAccessibleKnowledgeGraphs"
import { useAuth } from "@/hooks/useAuth"
import { msg, T, useT } from "@/i18n"
import { deferSurfaceLeave } from "@/lib/surfaceLeaveGuard"
import { useAgentLocationSearch } from "./useAgentLocationSearch"
import {
  agentLocationHref,
  agentSpaceKg,
  readableAgentSpaces,
} from "./v2AgentLocations"
import "./V2AgentLocationDialog.css"

export interface V2AgentLocationDialogProps {
  /** Omit for the global finder. Rows supply their current agent context. */
  agentId?: string
  agentName?: string
  onClose: () => void
  onNavigate?: () => void
}

function useAgentLocationSpaces() {
  const { user } = useAuth()
  const uid = createMemo(() => user()?.uid)
  const directory = useAccessibleKnowledgeGraphs()
  let retained: { uid: string; graphs: AccessibleKnowledgeGraph[] } | undefined
  const spaces = createMemo(() => {
    const account = uid()
    if (!account || retained?.uid !== account) retained = undefined
    if (!account) return []
    // A reset temporarily clears query data. Keep the same account's last
    // authoritative directory so an open move review survives that refresh.
    // The next settled response, including an empty/revoked list, replaces it.
    if (directory.isPending) return retained?.graphs ?? []
    void directory.dataUpdatedAt
    const graphs = readableAgentSpaces(
      untrack(() => directory.data?.knowledgeGraphs ?? [])
    )
    retained = { uid: account, graphs }
    return graphs
  })
  const spaceById = createMemo(
    () => new Map(spaces().map((graph) => [agentSpaceKg(graph), graph]))
  )
  const currentSpace = createMemo(() =>
    findKnowledgeGraphByAlias(spaces(), activeGraphAlias())
  )
  return { directory, spaces, spaceById, currentSpace }
}

/** Stable sidebar context; its directory read never registers shell Suspense. */
export function V2AgentSpaceContext(props: { onFind: () => void }) {
  const t = useT()
  const context = useAgentLocationSpaces()
  const descriptionId = createUniqueId()
  return (
    <div class="v2-agent-space-context">
      <span id={descriptionId} class="sr-only v2-agent-space-label">
        <Show
          when={context.currentSpace()}
          fallback={
            context.directory.isPending ? (
              <T>Loading Space…</T>
            ) : (
              <T>Space unavailable</T>
            )
          }
        >
          {(graph) => (
            <>
              {t(msg("Agents in {{space}}"), {
                space: graph().isMain
                  ? t(msg("Personal Space"))
                  : knowledgeGraphLabel(graph()),
              })}
            </>
          )}
        </Show>
      </span>
      <button
        type="button"
        aria-label={t(msg("Find an agent"))}
        aria-describedby={descriptionId}
        title={t(msg("Find agents across Spaces"))}
        onClick={props.onFind}
      >
        <V2Icon name="search" aria-hidden="true" />
        <T>Find</T>
      </button>
    </div>
  )
}

/** Locate agents, then explicitly open them or review a move between Spaces. */
export default function V2AgentLocationDialog(
  props: V2AgentLocationDialogProps
) {
  const t = useT()
  const navigate = useNavigate()
  const location = useLocation()
  const { user } = useAuth()
  const identity = createMemo(() =>
    JSON.stringify([user()?.uid ?? "", activeGraphAlias()])
  )
  const { directory, spaces, spaceById, currentSpace } =
    useAgentLocationSpaces()
  const [text, setText] = createSignal(untrack(() => props.agentName ?? ""))
  let input: HTMLInputElement | undefined
  let disposed = false
  onCleanup(() => {
    disposed = true
  })

  const search = useAgentLocationSearch(spaces)
  const [moveSelection, setMoveSelection] = createSignal<{
    spaceId: string
    agentId: string
  }>()
  const [moved, setMoved] = createSignal<{
    agent: ChatAgent
    spaceId: string
  }>()
  createEffect(
    on(
      identity,
      () => {
        setMoveSelection(undefined)
        setMoved(undefined)
      },
      { defer: true }
    )
  )
  const moveCandidate = createMemo(() => {
    const selection = moveSelection()
    if (!selection) return undefined
    const graph = spaceById().get(selection.spaceId)
    const agent = search
      .pages()
      [selection.spaceId]?.agents.find((item) => item.id === selection.agentId)
    return agent && canMoveAgent(agent, graph)
      ? { agent, spaceId: selection.spaceId }
      : undefined
  })
  const searchedCount = createMemo(
    () =>
      Object.values(search.pages()).filter((page) => page.status !== "pending")
        .length
  )
  const remainingCount = createMemo(
    () => search.totalSpaces() - Object.keys(search.pages()).length
  )
  const visibleSpaceIds = createMemo(() =>
    spaces()
      .map(agentSpaceKg)
      .filter((id) => {
        const page = search.pages()[id]
        return (
          page &&
          (page.agents.length || page.status !== "ready" || page.incomplete)
        )
      })
  )
  const resultCount = createMemo(() =>
    Object.values(search.pages()).reduce(
      (sum, page) => sum + page.agents.length,
      0
    )
  )
  const incomplete = createMemo(() =>
    Object.values(search.pages()).some(
      (page) => page.status === "error" || page.incomplete || !!page.nextCursor
    )
  )

  const spaceLabel = (graph: AccessibleKnowledgeGraph) =>
    graph.isMain ? t(msg("Personal Space")) : knowledgeGraphLabel(graph)
  const spaceDetails = (graph: AccessibleKnowledgeGraph) => {
    const kind =
      graph.mode === "company"
        ? t(msg("Company Space"))
        : graph.mode === "shared"
          ? t(msg("Shared Space"))
          : t(msg("Personal Space"))
    const role = {
      owner: t(msg("Owner")),
      admin: t(msg("Admin")),
      editor: t(msg("Editor")),
      viewer: t(msg("Viewer")),
    }[graph.role]
    return [
      kind,
      graph.companyName,
      role,
      !graph.canWrite ? t(msg("Read only")) : "",
    ]
      .filter(Boolean)
      .join(" · ")
  }
  const agentName = (agent: ChatAgent) =>
    chatAgentDisplayName(agent, t(msg("Main agent")), t(msg("Untitled agent")))

  const openResult = (spaceId: string, agentId: string) => {
    if (disposed) return
    // Re-read current access and the exact result at click/retry time. A result
    // from a revoked Space or an earlier search must never navigate.
    const graph = spaceById().get(spaceId)
    const agent = search
      .pages()
      [spaceId]?.agents.find((item) => item.id === agentId)
    if (!graph || !agent) return
    const href = agentLocationHref(graph, agent, location.search)
    if (!href || deferSurfaceLeave(() => openResult(spaceId, agentId))) return
    navigate(href)
    props.onClose()
    props.onNavigate?.()
  }
  const openMoved = () => {
    const result = moved()
    const graph = result && spaceById().get(result.spaceId)
    if (disposed || !result || !graph) return
    const href = agentLocationHref(graph, result.agent, location.search)
    if (!href || deferSurfaceLeave(openMoved)) return
    navigate(href)
    props.onClose()
    props.onNavigate?.()
  }

  return (
    <Dialog open onOpenChange={(open) => !open && props.onClose()}>
      <DialogContent
        class="v2-agent-location-dialog v2-portal-scope"
        data-testid="agent-location-dialog"
        onOpenAutoFocus={(event) => {
          event.preventDefault()
          input?.focus()
        }}
      >
        <DialogHeader>
          <DialogTitle>
            <T>Find an agent</T>
          </DialogTitle>
          <DialogDescription>
            <T>Search the Spaces you can access to see where an agent lives.</T>
          </DialogDescription>
        </DialogHeader>

        <Show when={currentSpace()}>
          {(graph) => (
            <div class="v2-agent-location-current">
              <V2Icon name="graph" aria-hidden="true" />
              <div>
                <p>
                  <Show
                    when={props.agentId && props.agentName}
                    fallback={t(msg("Current Space: {{space}}"), {
                      space: spaceLabel(graph()),
                    })}
                  >
                    {t(msg("Viewing {{agent}} in {{space}}"), {
                      agent: props.agentName ?? "",
                      space: spaceLabel(graph()),
                    })}
                  </Show>
                </p>
                <p class="v2-agent-location-meta">{spaceDetails(graph())}</p>
              </div>
            </div>
          )}
        </Show>

        <form
          class="v2-agent-location-search"
          onSubmit={(event) => {
            event.preventDefault()
            setMoved(undefined)
            setMoveSelection(undefined)
            search.search(text())
          }}
        >
          <label for="v2-agent-location-query">
            <T>Agent name</T>
          </label>
          <div class="v2-agent-location-search-controls">
            <input
              ref={(element) => {
                input = element
              }}
              id="v2-agent-location-query"
              type="search"
              value={text()}
              maxLength={128}
              autocomplete="off"
              placeholder={t(msg("Search by agent name"))}
              onInput={(event) => setText(event.currentTarget.value)}
            />
            <button type="submit" disabled={!text().trim() || !spaces().length}>
              <V2Icon name="search" aria-hidden="true" />
              <T>Find</T>
            </button>
          </div>
        </form>

        <Show when={moved()}>
          {(result) => (
            <div class="v2-agent-location-note" role="status">
              <span>
                {t(msg("Agent moved to {{space}}."), {
                  space: spaceById().get(result().spaceId)
                    ? spaceLabel(spaceById().get(result().spaceId)!)
                    : t(msg("its new Space")),
                })}
              </span>
              <Show when={spaceById().get(result().spaceId)?.canRead}>
                <button type="button" onClick={openMoved}>
                  <T>Open agent</T>
                </button>
              </Show>
            </div>
          )}
        </Show>

        <Show when={directory.isPending}>
          <p class="v2-agent-location-meta" role="status">
            <T>Loading your Spaces…</T>
          </p>
        </Show>
        <Show when={directory.isError}>
          <div class="v2-agent-location-note" role="status">
            <T>Could not refresh your Spaces.</T>
            <button type="button" onClick={() => void directory.refetch()}>
              <T>Try again</T>
            </button>
          </div>
        </Show>
        <Show
          when={!directory.isPending && !directory.isError && !spaces().length}
        >
          <p class="v2-agent-location-meta" role="status">
            <T>No Spaces are available. Refresh to try again.</T>
          </p>
          <button
            type="button"
            class="v2-agent-location-text-action"
            onClick={() => void directory.refetch()}
          >
            <T>Refresh Spaces</T>
          </button>
        </Show>

        <Show when={search.query() !== null}>
          <p class="v2-agent-location-summary" role="status" aria-live="polite">
            <Show
              when={search.busy()}
              fallback={t(
                resultCount() === 1
                  ? msg(
                      "1 match for “{{query}}” · {{searched}} of {{total}} Spaces checked"
                    )
                  : msg(
                      "{{count}} matches for “{{query}}” · {{searched}} of {{total}} Spaces checked"
                    ),
                {
                  count: resultCount(),
                  query: search.query() ?? "",
                  searched: searchedCount(),
                  total: search.totalSpaces(),
                }
              )}
            >
              {t(msg("Searching Spaces… {{searched}} of {{total}} checked"), {
                searched: searchedCount(),
                total: search.totalSpaces(),
              })}
            </Show>
          </p>
          <div
            class="v2-agent-location-results"
            role="region"
            aria-label={t(msg("Agent locations"))}
          >
            <For each={visibleSpaceIds()}>
              {(spaceId) => {
                const graph = () => spaceById().get(spaceId)!
                const page = () => search.pages()[spaceId]!
                const agentIds = createMemo(() =>
                  page().agents.map((agent) => agent.id)
                )
                return (
                  <section class="v2-agent-location-space">
                    <h3>{spaceLabel(graph())}</h3>
                    <p class="v2-agent-location-meta">
                      {spaceDetails(graph())}
                    </p>
                    <For each={agentIds()}>
                      {(agentId) => {
                        const agent = () =>
                          page().agents.find((item) => item.id === agentId)!
                        return (
                          <div class="v2-agent-location-result-row">
                            <button
                              type="button"
                              class="v2-agent-location-result"
                              onClick={() => openResult(spaceId, agentId)}
                            >
                              <V2Icon name="bot" aria-hidden="true" />
                              <span class="v2-agent-location-result-text">
                                <span>{agentName(agent())}</span>
                                <span class="v2-agent-location-meta">
                                  <Show
                                    when={agent().mainThreadId}
                                    fallback={<T>Open Space</T>}
                                  >
                                    {t(
                                      agent().threadCount === 1
                                        ? msg("1 thread · Open in {{space}}")
                                        : msg(
                                            "{{count}} threads · Open in {{space}}"
                                          ),
                                      {
                                        count: agent().threadCount,
                                        space: spaceLabel(graph()),
                                      }
                                    )}
                                  </Show>
                                </span>
                              </span>
                              <V2Icon name="forward" aria-hidden="true" />
                            </button>
                            <Show when={canMoveAgent(agent(), graph())}>
                              <button
                                type="button"
                                class="v2-agent-location-move"
                                aria-label={t(
                                  msg("Move {{agent}} to another Space"),
                                  { agent: agentName(agent()) }
                                )}
                                onClick={() =>
                                  setMoveSelection({ spaceId, agentId })
                                }
                              >
                                <T>Move…</T>
                              </button>
                            </Show>
                          </div>
                        )
                      }}
                    </For>
                    <Show when={page().status === "pending"}>
                      <p class="v2-agent-location-meta">
                        <T>Searching…</T>
                      </p>
                    </Show>
                    <Show when={page().status === "error" || page().incomplete}>
                      <div class="v2-agent-location-note">
                        <span>
                          <T>Could not load every result in this Space.</T>
                        </span>
                        <button
                          type="button"
                          disabled={search.busy()}
                          onClick={() => void search.loadMore(graph(), true)}
                        >
                          <T>Retry</T>
                        </button>
                      </div>
                    </Show>
                    <Show when={page().nextCursor && page().status !== "error"}>
                      <button
                        type="button"
                        class="v2-agent-location-text-action"
                        disabled={search.busy()}
                        onClick={() => void search.loadMore(graph())}
                      >
                        <T>Load more agents in this Space</T>
                      </button>
                    </Show>
                  </section>
                )
              }}
            </For>
            <Show when={!search.busy() && resultCount() === 0 && !incomplete()}>
              <p class="v2-agent-location-empty">
                <T>
                  No matching agents in the Spaces searched. Try another name or
                  check another Space.
                </T>
              </p>
            </Show>
          </div>
          <Show when={remainingCount() > 0 && !search.busy()}>
            <button
              type="button"
              class="v2-agent-location-text-action"
              onClick={() => void search.nextSpaces()}
            >
              {t(msg("Search more Spaces ({{count}} remaining)"), {
                count: remainingCount(),
              })}
            </button>
          </Show>
        </Show>
        <p class="v2-agent-location-footnote">
          <T>
            Results include active agents in Spaces you can access. Archived
            agents and inaccessible Spaces are not searched.
          </T>
        </p>
      </DialogContent>
      <Show when={moveCandidate()}>
        {(candidate) => (
          <MoveAgentDialog
            agent={candidate().agent}
            currentKgID={candidate().spaceId}
            open
            onOpenChange={(open) => !open && setMoveSelection(undefined)}
            onMoved={(result, destination) => {
              setMoveSelection(undefined)
              setMoved({
                agent: result.agent,
                spaceId: agentSpaceKg(destination),
              })
              const query = search.query()
              if (query !== null) void search.search(query)
            }}
          />
        )}
      </Show>
    </Dialog>
  )
}
