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
      if (!row.id.startsWith("sim-created-agent-")) continue
      if (!simulatorChatAgentRows.some((existing) => existing.id === row.id))
        simulatorChatAgentRows.push(row)
      createdAgents.add(row.id)
    }
    for (const session of saved.sessions ?? []) {
      if (!session.id.startsWith("sim-thread-")) continue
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
  const id = match[1] ? decodeURIComponent(match[1]) : ""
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
