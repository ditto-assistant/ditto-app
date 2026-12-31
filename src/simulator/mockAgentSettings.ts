import { z } from "zod"
import { SIMULATOR_USER_ID } from "./simulatorConfig"
import {
  hydrateSimulatorChatEdits,
  resolveSimulatorMainSession,
} from "./mockChatAgents"
import {
  type MockChatSidebarResult,
  simulatorSessionsForGraph,
} from "./mockChatSidebar"
import { simulatorSessions, updateSimulatorSession } from "./mockChatState"
import { restoreSimulatorSessionMetadata } from "./simulatorSessionMetadata"

const ItemSchema = z.object({
  id: z.number().int(),
  item_type: z.enum(["subject", "memory", "note"]),
  reference_id: z.string(),
  label: z.string(),
  content: z.string().nullable().optional(),
})
const TrainSchema = z.object({
  id: z.number().int(),
  name: z.string(),
  items: z.array(ItemSchema),
})
const STORAGE_KEY = "ditto-simulator-thought-trains"
const seededTrains: z.infer<typeof TrainSchema>[] = [
  {
    id: 71001,
    name: "Research saved context",
    items: [
      {
        id: 71002,
        item_type: "subject",
        reference_id: "sim-subject-research",
        label: "Market research",
      },
      {
        id: 71003,
        item_type: "note",
        reference_id: "sim-research-note",
        label: "Prefer primary sources",
        content: "Prefer primary sources",
      },
    ],
  },
]

// Read persisted edits per request. Reloads and two wrappers share the same
// store, while fresh browser contexts retain deterministic seeded defaults.
let trains = structuredClone(seededTrains)
function readTrains() {
  try {
    const raw = globalThis.localStorage?.getItem(STORAGE_KEY)
    if (raw) {
      const parsed = z.array(TrainSchema).safeParse(JSON.parse(raw))
      if (parsed.success) trains = parsed.data
    }
  } catch {
    /* Storage can be unavailable; keep this tab's writes. */
  }
  return trains
}
function persistTrains() {
  try {
    globalThis.localStorage?.setItem(STORAGE_KEY, JSON.stringify(trains))
  } catch {
    /* Storage can be unavailable; keep this tab's writes. */
  }
}
function nextId() {
  return (
    Math.max(
      71003,
      ...trains.flatMap((train) => [
        train.id,
        ...train.items.map((item) => item.id),
      ])
    ) + 1
  )
}

/** Exact existing routes only: no catch-all success and no network fallback. */
export function isMockAgentSettingsPath(path: string): boolean {
  const pathname = new URL(path, "https://simulator.local").pathname
  return (
    /^\/api\/v3\/users\/[^/]+\/sessions\/[^/]+$/.test(pathname) ||
    /^\/api\/v4\/users\/[^/]+\/thought-trains(?:\/\d+\/items(?:\/\d+(?:\/content)?)?)?$/.test(
      pathname
    )
  )
}

export function handleMockAgentSettings(
  path: string,
  options: { method?: string; body?: unknown } = {}
): MockChatSidebarResult | null {
  if (!isMockAgentSettingsPath(path)) return null
  hydrateSimulatorChatEdits()
  const url = new URL(path, "https://simulator.local")
  const method = options.method ?? "GET"
  const body = (
    typeof options.body === "string"
      ? JSON.parse(options.body)
      : (options.body ?? {})
  ) as Record<string, unknown>
  const result = (
    status: number,
    payload?: unknown
  ): MockChatSidebarResult => ({ handled: true, status, body: payload })
  if (decodeURIComponent(url.pathname.split("/")[4]!) !== SIMULATOR_USER_ID)
    return result(404, { error: "User not found" })
  const sessionMatch = url.pathname.match(
    /^\/api\/v3\/users\/[^/]+\/sessions\/([^/]+)$/
  )
  if (sessionMatch) {
    // Collection creation/listing and DELETE retain their existing handlers.
    if (method !== "GET" && method !== "PATCH") return null
    // Tabs share one store, so another tab's saved settings count here too.
    restoreSimulatorSessionMetadata(simulatorSessions)
    const kg = url.searchParams.get("kg") ?? ""
    const id = decodeURIComponent(sessionMatch[1]!)
    const mainRequest = id === "main" || id.startsWith("main:")
    const session = mainRequest
      ? resolveSimulatorMainSession(id, kg, method === "PATCH")
      : simulatorSessionsForGraph(kg).find((row) => row.id === id)
    if (!session) return result(404, { error: "Session not found" })
    const canonicalMain = session.id === `main:${kg}`
    const updates =
      canonicalMain && body.metadata && typeof body.metadata === "object"
        ? { ...body, metadata: { ...session.metadata, ...body.metadata } }
        : body
    return result(
      200,
      method === "GET" ? session : updateSimulatorSession(session.id, updates)
    )
  }
  readTrains()
  const match = url.pathname.match(
    /\/thought-trains(?:\/(\d+)\/items(?:\/(\d+)(\/content)?)?)?$/
  )!
  if (!match[1]) {
    if (method === "GET") return result(200, { thought_trains: trains })
    if (method === "POST" && typeof body.name === "string") {
      const train = { id: nextId(), name: body.name, items: [] }
      trains.push(train)
      persistTrains()
      return result(201, train)
    }
  } else {
    const train = trains.find((row) => row.id === Number(match[1]))
    if (!train) return result(404, { error: "Thought train not found" })
    if (method === "POST" && !match[2]) {
      const parsed = ItemSchema.safeParse({ ...body, id: nextId() })
      if (!parsed.success) return result(400, { error: "Invalid context item" })
      train.items.push(parsed.data)
      persistTrains()
      return result(201, parsed.data)
    }
    if (method === "PATCH" && match[2] && match[3]) {
      const item = train.items.find((row) => row.id === Number(match[2]))
      if (item) {
        item.label = String(body.label ?? "")
        item.content = String(body.content ?? "")
        persistTrains()
      }
      // Like the backend, which doesn't report a missing item here.
      return result(204)
    }
    if (method === "DELETE" && match[2] && !match[3]) {
      const index = train.items.findIndex(
        (item) => item.id === Number(match[2])
      )
      if (index < 0) return result(404, { error: "Context item not found" })
      train.items.splice(index, 1)
      persistTrains()
      return result(204)
    }
  }
  return result(405, { error: "Method not allowed" })
}
