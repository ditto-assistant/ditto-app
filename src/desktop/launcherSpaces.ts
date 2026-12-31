import { type InfiniteData, useQueryClient } from "@tanstack/solid-query"
import { createMemo, createSignal, untrack } from "solid-js"
import {
  type AccessibleKnowledgeGraph,
  AccessibleKnowledgeGraphsResponseSchema,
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
import { fetchDittoAPIOrThrow } from "@/lib/fetchDittoAPI"
import { type DittoAccountSession, listSignedInUsers } from "@/lib/firebase"
import { identityDisplayName } from "@/components/shell/displayIdentity"
import { EVERYWHERE, type LauncherScope } from "../../desktop/launcher/scopes"

/** Spaces read at the same time. Someone can be in dozens. */
const AT_ONCE = 4
/** Opening the bar again this soon shows what it already has. */
const FRESH_MS = 60_000
/** One that takes longer is given up, so it can't hold back the others. */
const READ_MS = 20_000
/** The first 50 agents, then up to 500 more. */
const PAGES = 2

/** Rejects when this takes too long. */
export function inTime<T>(read: Promise<T>, ms = READ_MS): Promise<T> {
  let timer: ReturnType<typeof setTimeout>
  const late = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error("Took too long")), ms)
  })
  return Promise.race([read, late]).finally(() => clearTimeout(timer))
}

interface ChatSpace {
  kgID: string
  alias: string
  label: string
}

/** A signed-in account, by a name that differs from the others'. */
export interface LauncherAccount {
  uid: string
  /** What `switchAccount` takes. */
  id: string
  name: string
}

export interface LauncherSpace extends ChatSpace {
  account: LauncherAccount
  /** The organization it belongs to, or null. */
  org: { id: string; name: string } | null
  /** Its organization's own Space, which goes by the organization's name. */
  orgMain: boolean
  /** The agent asked by default there, or empty when it has none. */
  main: string
  /** An account before this one reaches it too, so it is listed there. */
  repeated: boolean
}

/** An agent in a Space other than the one that is open. */
export interface AgentElsewhere {
  agent: ChatAgent
  space: LauncherSpace
}

/** What was read of one account. */
interface AccountRead {
  graphs: readonly AccessibleKnowledgeGraph[]
  /** By Space. */
  agents: ReadonlyMap<string, ChatAgent[]>
}

const EMPTY: AccountRead = { graphs: [], agents: new Map() }

/**
 * What the bar calls an agent. An agent's own id can be in more than one
 * Space, and "main" is in all of them, so the Space is part of it, and the
 * account once there is more than one. Otherwise an agent in the personal
 * Space keeps its bare id.
 */
export const launcherId = (agentId: string, kgID: string, uid = ""): string =>
  uid
    ? JSON.stringify([agentId, kgID, uid])
    : kgID
      ? JSON.stringify([agentId, kgID])
      : agentId

/** An empty `uid` is the account that is open. */
export function parseLauncherId(id: string): {
  agentId: string
  kgID: string
  uid: string
} {
  if (!id.startsWith("[")) return { agentId: id, kgID: "", uid: "" }
  try {
    const [agentId, kgID, uid = ""] = JSON.parse(id) as unknown[]
    if ([agentId, kgID, uid].every((part) => typeof part === "string"))
      return { agentId, kgID, uid } as Record<
        "agentId" | "kgID" | "uid",
        string
      >
  } catch {
    // Kept in a file on this Mac, which can be damaged.
  }
  // No agent goes by this, so nothing is sent.
  return { agentId: id, kgID: "", uid: "" }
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
): ChatSpace[] {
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

/** The signed-in accounts, the open one first. */
export function launcherAccounts(
  sessions: readonly DittoAccountSession[],
  openUid: string
): LauncherAccount[] {
  const named = sessions
    .filter(({ uid }) => uid)
    .map((session) => ({
      session,
      name:
        session.profile?.name?.trim() ||
        identityDisplayName(
          { displayName: session.displayName, email: session.email },
          "Ditto"
        ),
    }))
  const accounts = named.map(({ session, name }) => {
    const { uid, id, profile, email } = session
    const shared = named.filter((other) => other.name === name).length > 1
    const handle = profile?.handle?.replace(/^@+/, "")
    const more = handle ? `@${handle}` : email && email !== name ? email : ""
    return { uid, id, name: (shared && more) || name }
  })
  return accounts.sort(
    (a, b) => Number(b.uid === openUid) - Number(a.uid === openUid)
  )
}

/** Every Space of every account. `accounts` has the open one first. */
export function launcherSpaces(
  accounts: readonly LauncherAccount[],
  read: ReadonlyMap<string, AccountRead>
): LauncherSpace[] {
  const several = accounts.length > 1
  const seen = new Set<string>()
  return accounts.flatMap((account, index) => {
    const { graphs, agents } = read.get(account.uid) ?? EMPTY
    const byId = new Map(graphs.map((graph) => [kgIDOf(graph), graph]))
    return chatSpaces(graphs).map((space): LauncherSpace => {
      const { kgID, label } = space
      const graph = byId.get(kgID)!
      const repeated = !!kgID && seen.has(kgID)
      seen.add(kgID)
      const company = graph.mode === "company" ? graph.companyID : undefined
      const org = company
        ? { id: company, name: graph.companyName?.trim() || label }
        : null
      const id = launcherId("main", kgID, several ? account.uid : "")
      const hasMain = agentsOfSpace(agents.get(kgID) ?? [], graph).some(
        ({ kind }) => kind === "main"
      )
      return {
        ...space,
        // One that names no account is the open account's.
        label: index > 0 ? `${label} (${account.name})` : label,
        account,
        org,
        orgMain: !!org && graph.isCompanyMain,
        main: hasMain ? id : "",
        repeated,
      }
    })
  })
}

const scopeId = {
  space: ({ kgID, account }: LauncherSpace) =>
    kgID ? `space:${kgID}` : `personal:${account.uid}`,
  org: (id: string) => `org:${id}`,
  account: (uid: string) => `account:${uid}`,
}

/** The scopes that list the agents of a Space. */
export const scopesOf = (space: LauncherSpace): string[] => [
  scopeId.account(space.account.uid),
  // One that two accounts reach is listed once, except in each account.
  ...(space.repeated
    ? []
    : [
        EVERYWHERE,
        scopeId.space(space),
        ...(space.org ? [scopeId.org(space.org.id)] : []),
      ]),
]

/** Where the bar can look. None when there is only one Space. */
export function launcherScopes(
  spaces: readonly LauncherSpace[],
  open: { uid: string; kgID: string }
): LauncherScope[] {
  if (spaces.length < 2) return []
  const isOpen = ({ kgID, account }: LauncherSpace) =>
    kgID === open.kgID && account.uid === open.uid
  const accounts = new Map(spaces.map(({ account }) => [account.uid, account]))
  const own = spaces.filter(({ repeated }) => !repeated)
  const orgs = new Map(
    own.flatMap(({ org }) => (org ? [[org.id, org] as const] : []))
  )
  const scope = (
    kind: LauncherScope["kind"],
    id: string,
    name: string,
    within: LauncherSpace[],
    main?: LauncherSpace
  ): LauncherScope => ({
    id,
    kind,
    name,
    main: main?.main ?? "",
    open: within.some(isOpen),
  })
  return [
    ...[...orgs.values()].map(({ id, name }) => {
      const within = own.filter(({ org }) => org?.id === id)
      const main = within.find(({ orgMain }) => orgMain) ?? within[0]
      return scope("org", scopeId.org(id), name, within, main)
    }),
    ...(accounts.size > 1
      ? [...accounts.values()].map(({ uid, name }) => {
          const within = spaces.filter(({ account }) => account.uid === uid)
          const main = within.find(({ kgID }) => !kgID)
          return scope("account", scopeId.account(uid), name, within, main)
        })
      : []),
    // An organization's own Space goes by the same name as all of it.
    ...own
      .filter(({ orgMain }) => !orgMain)
      .map((space) =>
        scope("space", scopeId.space(space), space.label, [space], space)
      ),
  ]
}

/** Every Space of every signed-in account, and the agents in them. */
export function useLauncherSpaces() {
  const auth = useAuth()
  const client = useQueryClient()
  const activeGraph = useActiveGraphState()
  const openGraphs = useCachedAccessibleKnowledgeGraphs()
  const uid = () => auth.user()?.uid ?? ""
  const [read, setRead] = createSignal<ReadonlyMap<string, AccountRead>>(
    new Map()
  )

  const accounts = createMemo(() => {
    const open = uid()
    if (!open) return []
    const listed = launcherAccounts(auth.accountSessions(), open)
    // The registry can be a moment behind a sign-in.
    return listed[0]?.uid === open
      ? listed
      : [{ uid: open, id: auth.activeAccountID(), name: "Ditto" }, ...listed]
  })
  const known = createMemo(() => {
    const all = new Map(read())
    all.set(uid(), { ...(all.get(uid()) ?? EMPTY), graphs: openGraphs() })
    return all
  })
  const spaces = createMemo(() => launcherSpaces(accounts(), known()))
  /** One of the open account's Spaces. */
  const spaceOf = (kgID: string) =>
    spaces().find((space) => space.kgID === kgID && space.account.uid === uid())
  const scopes = createMemo(() =>
    launcherScopes(spaces(), { uid: uid(), kgID: activeGraph().kgID })
  )

  const elsewhere = createMemo((): AgentElsewhere[] => {
    const { ready, kgID } = activeGraph()
    // Until it is known which Space is open, none can be called another one.
    if (!ready || !uid()) return []
    return spaces().flatMap((space) => {
      const { graphs, agents } = known().get(space.account.uid) ?? EMPTY
      const graph = graphs.find((one) => kgIDOf(one) === space.kgID)
      const listed = agents.get(space.kgID)
      if (!graph || !listed) return []
      if (space.kgID === kgID && space.account.uid === uid()) return []
      return agentsOfSpace(listed, graph).map((agent) => ({ agent, space }))
    })
  })

  const readAt = new Map<string, number>()
  const keep = (owner: string, more: (before: AccountRead) => AccountRead) =>
    setRead((before) => {
      // Those that signed out since are forgotten.
      const signedIn = new Set(untrack(accounts).map((account) => account.uid))
      const next = new Map([...before].filter(([id]) => signedIn.has(id)))
      for (const id of readAt.keys()) if (!signedIn.has(id)) readAt.delete(id)
      if (signedIn.has(owner)) next.set(owner, more(before.get(owner) ?? EMPTY))
      return next
    })
  const keepAgents = (owner: string, kgID: string, agents: ChatAgent[]) =>
    keep(owner, (before) => ({
      ...before,
      agents: new Map([...before.agents, [kgID, dedupeAgents(agents)]]),
    }))

  /** Runs these a few at a time. One that fails keeps what was read before. */
  const readAll = async (reads: (() => Promise<void>)[]): Promise<void> => {
    const next = async (): Promise<void> => {
      const start = reads.shift()
      if (!start) return
      await inTime(start()).catch(() => {})
      return next()
    }
    await Promise.all(Array.from({ length: AT_ONCE }, next))
  }

  const directoryKey = (kgID: string, owner: string) =>
    ["sessions", kgID, owner, "agent-directory", ""] as const

  /** The other Spaces of the open account. */
  const readOpen = async (owner: string): Promise<void> => {
    const graphs = untrack(openGraphs)
    // So they stay when another account is opened.
    keep(owner, (before) => ({ ...before, graphs }))
    const { kgID: open } = untrack(activeGraph)
    await readAll(
      chatSpaces(graphs)
        .filter(({ kgID }) => kgID !== open)
        .map(({ kgID }) => async () => {
          if (untrack(uid) !== owner) return
          // The sidebar's own key, so opening that Space finds its agents ready.
          const data: InfiniteData<ChatSidebarList> =
            await client.fetchInfiniteQuery({
              queryKey: directoryKey(kgID, owner),
              queryFn: ({ pageParam, queryKey }) =>
                fetchAgentDirectoryPage(queryKey, pageParam),
              initialPageParam: "",
              getNextPageParam: (page: ChatSidebarList) =>
                page.agentNextCursor || undefined,
              pages: PAGES,
              staleTime: FRESH_MS,
              retry: false,
            })
          keepAgents(
            owner,
            kgID,
            data.pages.flatMap((page) => page.agents)
          )
        })
    )
  }

  /** The accounts that are signed in here but not open, each as itself. */
  const readOthers = async (owner: string): Promise<void> => {
    if (untrack(accounts).length < 2) return
    for (const { user } of await inTime(listSignedInUsers()).catch(() => [])) {
      const other = user.uid
      const signedIn = untrack(accounts).some(
        (account) => account.uid === other
      )
      if (other === owner || !signedIn) continue
      if (Date.now() - (readAt.get(other) ?? 0) < FRESH_MS) continue
      const answer = await inTime(
        fetchDittoAPIOrThrow(
          "/api/v5/knowledge-graphs",
          AccessibleKnowledgeGraphsResponseSchema,
          { user, expectedUserID: other }
        )
      ).catch(() => null)
      if (!answer) continue
      readAt.set(other, Date.now())
      const graphs = answer.knowledgeGraphs
      keep(other, (before) => ({ ...before, graphs }))
      await readAll(
        chatSpaces(graphs).map(({ kgID }) => async () => {
          const agents: ChatAgent[] = []
          let cursor = ""
          for (let page = 0; page < PAGES; page++) {
            const listed = await fetchAgentDirectoryPage(
              directoryKey(kgID, other),
              cursor,
              user
            )
            agents.push(...listed.agents)
            cursor = listed.agentNextCursor ?? ""
            if (!cursor) break
          }
          keepAgents(other, kgID, agents)
        })
      )
    }
  }

  let reading = ""
  /** Reads the agents of every other Space. */
  const refresh = async (): Promise<void> => {
    const owner = untrack(uid)
    if (!owner || reading === owner) return
    reading = owner
    try {
      await Promise.all([readOpen(owner), readOthers(owner)])
    } finally {
      if (reading === owner) reading = ""
    }
  }

  return { accounts, spaces, spaceOf, scopes, elsewhere, refresh }
}
