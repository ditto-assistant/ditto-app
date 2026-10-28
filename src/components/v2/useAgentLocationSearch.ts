import type { User } from "firebase/auth"
import {
  type Accessor,
  createEffect,
  createMemo,
  createSignal,
  on,
  onCleanup,
} from "solid-js"
import type { AccessibleKnowledgeGraph } from "@/api/accessibleKnowledgeGraphs"
import type { ChatAgent } from "@/api/chatAgents"
import { ChatSidebarListSchema, chatSidebarListUrl } from "@/api/chatSidebar"
import { activeGraphAlias } from "@/hooks/activeGraphParam"
import { useAuth } from "@/hooks/useAuth"
import { fetchDittoAPIOrThrow } from "@/lib/fetchDittoAPI"
import {
  AGENT_LOCATION_CONCURRENCY,
  AGENT_LOCATION_PAGE_SIZE,
  AGENT_LOCATION_SPACE_BATCH,
  agentBelongsToSpace,
  agentSpaceKg,
  readableAgentSpaces,
} from "./v2AgentLocations"

export interface AgentLocationPage {
  agents: ChatAgent[]
  status: "pending" | "ready" | "error"
  nextCursor: string
  requestCursor: string
  incomplete: boolean
}

interface SearchRun {
  controller: AbortController
  user: User
  query: string
  spaces: AccessibleKnowledgeGraph[]
}

/** An explicit read-only search, bounded by page, Space batch and concurrency. */
export function useAgentLocationSearch(
  graphs: Accessor<readonly AccessibleKnowledgeGraph[]>
) {
  const auth = useAuth()
  const identity = createMemo(() =>
    JSON.stringify([auth.user()?.uid ?? "", activeGraphAlias()])
  )
  const accessScope = createMemo(() =>
    JSON.stringify(
      graphs()
        .map((graph) => [
          graph.kgID,
          graph.alias,
          graph.canRead,
          graph.canWrite,
          graph.role,
        ])
        .sort((a, b) => String(a[0]).localeCompare(String(b[0])))
    )
  )
  const [pages, setPages] = createSignal<Record<string, AgentLocationPage>>({})
  const [query, setQuery] = createSignal<string | null>(null)
  const [busy, setBusy] = createSignal(false)
  const [totalSpaces, setTotalSpaces] = createSignal(0)
  let run: SearchRun | undefined

  const cancel = () => {
    run?.controller.abort()
    run = undefined
    setBusy(false)
  }
  createEffect(
    on(
      [identity, accessScope],
      () => {
        cancel()
        setPages({})
        setQuery(null)
        setTotalSpaces(0)
      },
      { defer: true }
    )
  )
  onCleanup(cancel)

  const loadPage = async (
    request: SearchRun,
    graph: AccessibleKnowledgeGraph,
    cursor = ""
  ) => {
    const key = agentSpaceKg(graph)
    if (run !== request || request.controller.signal.aborted) return
    setPages((current) => ({
      ...current,
      [key]: {
        agents: current[key]?.agents ?? [],
        nextCursor: current[key]?.nextCursor ?? "",
        status: "pending",
        requestCursor: cursor,
        incomplete: current[key]?.incomplete ?? false,
      },
    }))
    try {
      const result = await fetchDittoAPIOrThrow(
        chatSidebarListUrl(request.user.uid, {
          kgID: key,
          view: "agents",
          q: request.query,
          agentLimit: AGENT_LOCATION_PAGE_SIZE,
          agentCursor: cursor || undefined,
        }),
        ChatSidebarListSchema,
        { signal: request.controller.signal, user: request.user }
      )
      if (run !== request || request.controller.signal.aborted) return
      const matched = result.agents.filter((agent) =>
        agentBelongsToSpace(agent, graph)
      )
      setPages((current) => {
        const previous = cursor ? (current[key]?.agents ?? []) : []
        const merged = new Map(previous.map((agent) => [agent.id, agent]))
        for (const agent of matched) merged.set(agent.id, agent)
        return {
          ...current,
          [key]: {
            agents: [...merged.values()],
            status: "ready",
            // A repeated cursor cannot make progress; don't offer an endless
            // Load more loop or describe that response as complete.
            nextCursor:
              result.agentNextCursor === cursor ? "" : result.agentNextCursor,
            requestCursor: cursor,
            incomplete:
              (cursor ? current[key]?.incomplete : false) ||
              matched.length !== result.agents.length ||
              result.warnings.length > 0 ||
              (!!cursor && result.agentNextCursor === cursor),
          },
        }
      })
    } catch {
      if (run !== request || request.controller.signal.aborted) return
      setPages((current) => ({
        ...current,
        [key]: { ...current[key]!, status: "error" },
      }))
    }
  }

  const nextSpaces = async (request = run) => {
    if (!request || busy() || run !== request) return
    const batch = request.spaces
      .filter((graph) => !pages()[agentSpaceKg(graph)])
      .slice(0, AGENT_LOCATION_SPACE_BATCH)
    if (!batch.length) return
    setBusy(true)
    let index = 0
    await Promise.all(
      Array.from(
        { length: Math.min(AGENT_LOCATION_CONCURRENCY, batch.length) },
        async () => {
          while (index < batch.length && run === request) {
            const graph = batch[index++]!
            await loadPage(request, graph)
          }
        }
      )
    )
    if (run === request) setBusy(false)
  }

  const search = (text: string) => {
    const principal = auth.user()
    const value = text.trim().slice(0, 128)
    const spaces = readableAgentSpaces(graphs())
    if (!principal || !value || !spaces.length) return
    cancel()
    const request: SearchRun = {
      controller: new AbortController(),
      user: principal,
      query: value,
      spaces,
    }
    run = request
    setPages({})
    setQuery(value)
    setTotalSpaces(spaces.length)
    void nextSpaces(request)
  }

  const loadMore = async (graph: AccessibleKnowledgeGraph, retry = false) => {
    const request = run
    const page = pages()[agentSpaceKg(graph)]
    if (!request || busy() || !page || page.status === "pending") return
    const cursor = retry
      ? page.incomplete
        ? ""
        : page.requestCursor
      : page.nextCursor
    if (!retry && !cursor) return
    setBusy(true)
    await loadPage(request, graph, cursor)
    if (run === request) setBusy(false)
  }

  return { pages, query, busy, totalSpaces, search, nextSpaces, loadMore }
}
