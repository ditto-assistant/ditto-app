import { type InfiniteData, useQueryClient } from "@tanstack/solid-query"
import { createMemo, createSignal, untrack } from "solid-js"
import {
  type AccessibleKnowledgeGraph,
  knowledgeGraphLabel,
} from "@/api/accessibleKnowledgeGraphs"
import type { ChatAgent } from "@/api/chatAgents"
import { type ChatSidebarList, dedupeAgents } from "@/api/chatSidebar"
import {
  fallbackMainAgent,
  isCodingClient,
  isFirstPartySidebarApp,
  isMCPContainer,
  isPaneAgent,
  isSpaceMainAgent,
} from "@/components/shell/agentPane"
import {
  isDittoCodeAgent,
  isRouterEndpointAgent,
} from "@/components/shell/dittoCodeFilter"
import { useCachedAccessibleKnowledgeGraphs } from "@/hooks/useAccessibleKnowledgeGraphs"
import {
  type ActiveGraphState,
  useActiveGraphState,
} from "@/hooks/useActiveGraph"
import { useAuth } from "@/hooks/useAuth"
import { fetchAgentDirectoryPage } from "@/hooks/useChatAgentDirectory"

/** Spaces read at the same time. Someone can be in dozens. */
const AT_ONCE = 4
/** Opening the bar again this soon shows what it already has. */
const FRESH_MS = 60_000
/** The first 50 agents, then up to 500 more. */
const PAGES = 2

export interface LauncherSpace {
  kgID: string
  alias: string
  label: string
}

/** An agent in a Space other than the one that is open. */
export interface AgentElsewhere {
  agent: ChatAgent
  space: LauncherSpace
}

/** The app scopes the personal Space as "", whatever id the list gives it. */
const kgIDOf = (graph: AccessibleKnowledgeGraph) =>
  graph.isMain ? "" : graph.kgID

const nameOf = (graph: AccessibleKnowledgeGraph): string => {
  const name = knowledgeGraphLabel(graph)
  const org = graph.mode === "company" && graph.companyName?.trim()
  if (!org) return name
  return graph.isCompanyMain || name === org ? org : `${org} / ${name}`
}

/**
 * The Spaces whose agents can be written to. A student Space keeps private
 * threads that only the sidebar creates, so it is left out.
 */
export function chatSpaces(
  graphs: readonly AccessibleKnowledgeGraph[]
): LauncherSpace[] {
  const open = graphs.filter(
    (graph) => graph.role !== "student" && (graph.canChat ?? graph.canWrite)
  )
  const names = open.map(nameOf)
  return open.map((graph, index) => {
    const name = names[index]
    const shared = names.indexOf(name) !== names.lastIndexOf(name)
    return {
      kgID: kgIDOf(graph),
      alias: graph.isMain ? "main" : graph.alias,
      // Two Spaces can share a name, and a message must not go to the wrong one.
      label: shared && !graph.isMain ? `${name} (${graph.alias})` : name,
    }
  })
}

/** What the sidebar would list as agents if this Space were open. */
export function agentsOfSpace(
  listed: readonly ChatAgent[],
  graph: AccessibleKnowledgeGraph
): ChatAgent[] {
  const kgID = kgIDOf(graph)
  const agents = listed
    .filter(
      (agent) =>
        isPaneAgent(agent) &&
        !isCodingClient(agent) &&
        !isMCPContainer(agent) &&
        !isFirstPartySidebarApp(agent) &&
        !isDittoCodeAgent(agent, new Set()) &&
        !isRouterEndpointAgent(agent)
    )
    .map((agent) =>
      isSpaceMainAgent(agent, kgID) ? { ...agent, kind: "main" } : agent
    )
  if (agents.some((agent) => agent.kind === "main")) return agents
  // Main has no row until its first message.
  const main = fallbackMainAgent({
    status: graph.isMain ? "main" : "resolved",
    kgID,
    canWrite: graph.canWrite,
    owned: graph.owned,
    mode: graph.mode,
  } as ActiveGraphState)
  return main ? [main, ...agents] : agents
}

/** The person's other Spaces and the agents in them, for the launcher bar. */
export function useLauncherSpaces() {
  const auth = useAuth()
  const client = useQueryClient()
  const activeGraph = useActiveGraphState()
  const graphs = useCachedAccessibleKnowledgeGraphs()
  const uid = () => auth.user()?.uid ?? ""
  const [read, setRead] = createSignal<{
    uid: string
    agents: ReadonlyMap<string, ChatAgent[]>
  }>({ uid: "", agents: new Map() })

  const spaces = createMemo(() => chatSpaces(graphs()))
  const spaceOf = (kgID: string) =>
    spaces().find((space) => space.kgID === kgID)

  const elsewhere = createMemo((): AgentElsewhere[] => {
    const { ready, kgID } = activeGraph()
    const found = read()
    // Until it is known which Space is open, none can be called another one.
    if (!ready || !found.uid || found.uid !== uid()) return []
    return graphs().flatMap((graph) => {
      const id = kgIDOf(graph)
      const space = id === kgID ? undefined : spaceOf(id)
      const listed = found.agents.get(id)
      if (!space || !listed) return []
      return agentsOfSpace(listed, graph).map((agent) => ({ agent, space }))
    })
  })

  let reading = ""
  /** Reads the agents of every other Space, a few Spaces at a time. */
  const refresh = async (): Promise<void> => {
    const owner = untrack(uid)
    if (!owner || reading === owner) return
    reading = owner
    const open = untrack(activeGraph).kgID
    const waiting = untrack(spaces).filter(({ kgID }) => kgID !== open)
    const next = async (): Promise<void> => {
      const space = waiting.shift()
      if (!space || untrack(uid) !== owner) return
      // The sidebar's own key, so opening that Space finds its agents ready.
      const data = await client
        .fetchInfiniteQuery({
          queryKey: ["sessions", space.kgID, owner, "agent-directory", ""],
          queryFn: ({ pageParam, queryKey }) =>
            fetchAgentDirectoryPage(queryKey, pageParam),
          initialPageParam: "",
          getNextPageParam: (page: ChatSidebarList) =>
            page.agentNextCursor || undefined,
          pages: PAGES,
          staleTime: FRESH_MS,
          retry: false,
        })
        // One Space that can't be read keeps what was read before.
        .catch((): InfiniteData<ChatSidebarList> | undefined => undefined)
      if (data && untrack(uid) === owner)
        setRead((before) => ({
          uid: owner,
          agents: new Map([
            ...(before.uid === owner ? before.agents : []),
            [
              space.kgID,
              dedupeAgents(data.pages.flatMap((page) => page.agents)),
            ],
          ]),
        }))
      return next()
    }
    try {
      await Promise.all(Array.from({ length: AT_ONCE }, next))
    } finally {
      if (reading === owner) reading = ""
    }
  }

  return { spaces, spaceOf, elsewhere, refresh }
}
