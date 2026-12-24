import type { AgentModel } from "@/api/agentModel"
import {
  type MockChatSidebarResult,
  simulatorSessionsForGraph,
} from "./mockChatSidebar"
import { simulatorSessionAgentId } from "./mockChatState"

/** Each simulated agent's own model, keyed by `${kg}:${agentId}`. */
const agentModels = new Map<string, string>()

/**
 * The agent model routes (DITTO-2130): `GET /api/v5/chat-threads/{id}/model`
 * and `PUT`/`DELETE /api/v5/chat-agents/{id}/model`. Like the backend, a
 * thread resolves to its agent and the agent's own model wins over the
 * account's. The simulator has no plans, so every model is available.
 */
export function handleMockAgentModel(
  path: string,
  options: { method?: string; body?: unknown },
  accountModel: string
): MockChatSidebarResult | null {
  const url = new URL(path, "https://simulator.local")
  const threadMatch = url.pathname.match(
    /^\/api\/v5\/chat-threads\/([^/]+)\/model$/
  )
  const agentMatch = url.pathname.match(
    /^\/api\/v5\/chat-agents\/([^/]+)\/model$/
  )
  if (!threadMatch && !agentMatch) return null
  let requested: string
  try {
    requested = decodeURIComponent((threadMatch ?? agentMatch)![1])
  } catch {
    return { handled: true, status: 400, body: { message: "Invalid id" } }
  }
  const rawKg = url.searchParams.get("kg") ?? ""
  const kg = rawKg === "user_memories_simulator" ? "" : rawKg
  const method = options.method ?? "GET"
  // The scoped personal Main id names the session the simulator calls "main".
  if (rawKg === "user_memories_simulator" && requested === `main:${rawKg}`)
    requested = "main"
  const thread = simulatorSessionsForGraph(rawKg).find(
    (s) => s.id === requested
  )
  if (threadMatch && !thread)
    return { handled: true, status: 404, body: { message: "Thread not found" } }
  const agentId = thread ? simulatorSessionAgentId(thread) : requested
  const key = `${kg}:${agentId}`
  if (agentMatch && method === "PUT") {
    const model = String(
      (options.body as { model?: unknown } | undefined)?.model ?? ""
    ).trim()
    if (!model)
      return { handled: true, status: 400, body: { message: "Invalid model" } }
    agentModels.set(key, model)
  } else if (agentMatch && method === "DELETE") {
    agentModels.delete(key)
  } else if (method !== "GET" || !threadMatch) {
    return { handled: true, status: 405, body: { message: "Not allowed" } }
  }
  const agentModel = agentModels.get(key) ?? ""
  const view: AgentModel = {
    model: agentModel || accountModel,
    accountModel,
    agentModel,
    source: agentModel ? "agent" : "account",
    agentModelUnavailable: false,
    agentId,
    kgId: kg,
  }
  return { handled: true, status: 200, body: view }
}
