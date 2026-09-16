import type { ChatAgent } from "@/api/chatAgents"
import type { Session } from "@/api/sessions"
import { restoreSimulatorSessionTitles } from "./simulatorSessionTitles"
import { restoreSimulatorSessionMetadata } from "./simulatorSessionMetadata"
import {
  createSimulatorSession,
  type SimulatorChatAgentRow,
  simulatorChatAgentRows,
  simulatorConversationsBySession,
  simulatorSessionAgentId,
  simulatorSessions,
} from "./mockChatState"
import {
  type MockChatSidebarResult,
  simulatorChatAgentsForGraph,
  simulatorSessionsForGraph,
} from "./mockChatSidebar"

const STORAGE_KEY = "ditto-simulator-created-agents-and-chats"
const createdAgents = new Set<string>()
const createdThreads = new Set<string>()
let hydrated = false
let titlesHydrated = false

// Registered dedicated graphs owned by this simulator user. Never synthesize a
// Main for an arbitrary namespace, company graph, or shared/read-only graph.
export const simulatorPersonalSpaceKGs = ["app_sim_research", "app_sim_writing"]
const isCanonicalSpaceMain = (id: string, kg: string | undefined) =>
  !!kg && simulatorPersonalSpaceKGs.includes(kg) && id === `main:${kg}`

// Persist only records created by the user; shipped fixtures remain deterministic.
// This makes a real reload a useful creation check, rather than losing every
// new agent/chat simply because the in-page simulator was reinitialized.
function hydrateCreatedChats() {
  if (hydrated) return
  hydrated = true
  try {
    const raw = globalThis.localStorage?.getItem(STORAGE_KEY)
    if (!raw) return
    const saved = JSON.parse(raw) as {
      agents: SimulatorChatAgentRow[]
      sessions: Session[]
    }
    for (const row of saved.agents ?? []) {
      if (
        !row.id.startsWith("sim-created-agent-") &&
        !(isCanonicalSpaceMain(row.id, row.kgId) && row.mainThreadId === row.id)
      )
        continue
      if (!simulatorChatAgentRows.some((existing) => existing.id === row.id))
        simulatorChatAgentRows.push(row)
      createdAgents.add(row.id)
    }
    for (const session of saved.sessions ?? []) {
      if (
        !session.id.startsWith("sim-thread-") &&
        !(
          isCanonicalSpaceMain(session.id, session.kgID) &&
          session.agentId === session.id &&
          session.threadKind === "main"
        )
      )
        continue
      if (!simulatorSessions.some((existing) => existing.id === session.id)) {
        simulatorSessions.unshift(session)
        simulatorConversationsBySession.set(session.id, [])
      }
      createdThreads.add(session.id)
    }
  } catch {
    // Private-mode storage or an obsolete local fixture must not break boot.
  }
}

function persistCreatedChats() {
  try {
    globalThis.localStorage?.setItem(
      STORAGE_KEY,
      JSON.stringify({
        agents: simulatorChatAgentRows.filter((row) =>
          createdAgents.has(row.id)
        ),
        sessions: simulatorSessions.filter((row) => createdThreads.has(row.id)),
      })
    )
  } catch {
    // The current tab remains usable when persistent storage is unavailable.
  }
}

/** Resolve the same exact-KG Main alias used by canonical v3 metadata writes. */
export function resolveSimulatorMainSession(
  id: string,
  kg: string,
  materialize = false
): Session | undefined {
  const scope = kg === "user_memories_simulator" ? "" : kg
  if (id.startsWith("main:") && (!scope || id !== `main:${scope}`)) return
  const sessions = simulatorSessionsForGraph(scope)
  const legacy = sessions.find((session) => session.id === "main")
  if (legacy && (id === "main" || id === `main:${scope}`))
    return id === "main" ? legacy : undefined
  const actualId = scope && id === "main" ? `main:${scope}` : id
  const existing = sessions.find((session) => session.id === actualId)
  if (existing) return existing
  if (!isCanonicalSpaceMain(actualId, scope)) return
  const session: Session = {
    id: actualId,
    agentId: actualId,
    kgID: scope,
    type: "chat",
    threadKind: "main",
    title: "Main Ditto",
    status: "active",
    pinned: false,
    metadata: {},
    createdAt: "0001-01-01T00:00:00Z",
    updatedAt: "0001-01-01T00:00:00Z",
  }
  if (materialize) {
    session.createdAt = session.updatedAt = new Date().toISOString()
    simulatorSessions.unshift(session)
    simulatorConversationsBySession.set(actualId, [])
    simulatorChatAgentRows.push({
      id: actualId,
      mainThreadId: actualId,
      kgId: scope,
      kind: "chat",
      name: "Main Ditto",
      pinned: false,
    })
    createdAgents.add(actualId)
    createdThreads.add(actualId)
    persistCreatedChats()
  }
  return session
}

function createThread(
  agent: Pick<ChatAgent, "id" | "kgId">,
  title: string,
  main = false
) {
  const session = createSimulatorSession({
    title,
    agentId: agent.id,
    threadKind: main ? "main" : "normal",
    metadata: agent.kgId ? { kgId: agent.kgId } : undefined,
  })
  createdThreads.add(session.id)
  persistCreatedChats()
  return session
}

export function hydrateSimulatorChatEdits() {
  hydrateCreatedChats()
  if (!titlesHydrated) {
    titlesHydrated = true
    const restoredTitles = restoreSimulatorSessionTitles(simulatorSessions)
    for (const row of simulatorChatAgentRows) {
      if (!restoredTitles.includes(row.mainThreadId)) continue
      const title = simulatorSessions.find(
        (session) => session.id === row.mainThreadId
      )?.title
      if (title?.trim()) row.name = title
    }
    restoreSimulatorSessionMetadata(simulatorSessions)
  }
}

export function handleMockChatAgents(
  path: string,
  options: { method?: string; body?: unknown } = {}
): MockChatSidebarResult | null {
  hydrateSimulatorChatEdits()
  const url = new URL(path, "https://simulator.local")
  const match = url.pathname.match(
    /^\/api\/v5\/chat-agents(?:\/([^/]+)(?:\/(threads|connections|sessions))?)?$/
  )
  if (!match) return null
  const method = options.method ?? "GET"
  const body = (options.body ?? {}) as Record<string, unknown>
  const kg = url.searchParams.get("kg") ?? String(body.kg ?? "")
  let id = match[1] ? decodeURIComponent(match[1]) : ""
  const sub = match[2]
  if (!id) {
    if (method === "GET")
      return {
        handled: true,
        status: 200,
        body: { agents: simulatorChatAgentsForGraph(kg) },
      }
    if (method === "POST") {
      const name = String(body.name ?? "").trim()
      if (!name)
        return {
          handled: true,
          status: 400,
          body: { error: "name is required" },
        }
      const agent: SimulatorChatAgentRow = {
        id: `sim-created-agent-${crypto.randomUUID()}`,
        kind: "chat",
        name,
        mainThreadId: "",
        kgId: kg,
        pinned: false,
      }
      simulatorChatAgentRows.push(agent)
      createdAgents.add(agent.id)
      agent.mainThreadId = createThread(
        { id: agent.id, kgId: kg },
        "Main chat",
        true
      ).id
      persistCreatedChats()
      return {
        handled: true,
        status: 201,
        body: simulatorChatAgentsForGraph(kg).find(
          (row) => row.id === agent.id
        ),
      }
    }
    return { handled: true, status: 405, body: { error: "method not allowed" } }
  }

  if (
    sub === "threads" &&
    method === "POST" &&
    (id === "main" || id.startsWith("main:"))
  ) {
    const main = resolveSimulatorMainSession(id, kg, true)
    if (!main)
      return { handled: true, status: 404, body: { error: "agent not found" } }
    id = main.id
  }
  const agent = simulatorChatAgentsForGraph(kg).find((row) => row.id === id)
  if (!agent)
    return { handled: true, status: 404, body: { error: "agent not found" } }
  if (!sub && method === "GET")
    return { handled: true, status: 200, body: agent }
  if (!sub && method === "PATCH") {
    const row = simulatorChatAgentRows.find((candidate) => candidate.id === id)
    if (row) {
      if (typeof body.name === "string") row.name = body.name
      if (typeof body.pinned === "boolean") row.pinned = body.pinned
      persistCreatedChats()
    }
    return {
      handled: true,
      status: 200,
      body: simulatorChatAgentsForGraph(kg).find(
        (candidate) => candidate.id === id
      ),
    }
  }
  if (sub === "connections" && method === "GET")
    return {
      handled: true,
      status: 200,
      body: { connections: agent.connections },
    }
  if (sub === "sessions" && method === "GET")
    return { handled: true, status: 200, body: { sessions: [] } }
  if (sub === "threads") {
    if (method === "POST")
      return {
        handled: true,
        status: 201,
        body: createThread(agent, String(body.title ?? "New chat")),
      }
    if (method === "GET") {
      const sessions = simulatorSessionsForGraph(kg).filter(
        (session) =>
          session.status === "active" && simulatorSessionAgentId(session) === id
      )
      const limit = Math.min(
        100,
        Math.max(1, Number(url.searchParams.get("limit")) || 50)
      )
      const start = Math.max(0, Number(url.searchParams.get("cursor")) || 0)
      const items = sessions.slice(start, start + limit)
      return {
        handled: true,
        status: 200,
        body: {
          items,
          nextCursor:
            start + items.length < sessions.length
              ? String(start + items.length)
              : "",
        },
      }
    }
  }
  return { handled: true, status: 405, body: { error: "method not allowed" } }
}
