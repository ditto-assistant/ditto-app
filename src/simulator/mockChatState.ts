import type { PromptV2Content } from "@/api/LLM"
import type { Session } from "@/api/sessions"
import type { Memory } from "@/types/memory"
import { SIMULATOR_USER_ID } from "./simulatorConfig"

export const simulatorTimestamp = "2026-04-30T00:00:00.000Z"

const makeText = (content: string): PromptV2Content => ({
  type: "text",
  content,
})

export const makeSimulatorMemory = (
  id: string,
  prompt: string,
  response: string,
  timestamp = simulatorTimestamp
): Memory => ({
  id,
  score: 1,
  timestamp: new Date(timestamp),
  vector_distance: 0.82,
  depth: 0,
  input: [makeText(prompt)],
  output: [makeText(response)],
})

export const simulatorSessions: Session[] = [
  {
    id: "main",
    type: "chat",
    title: "Main Agent",
    status: "active",
    metadata: null,
    createdAt: simulatorTimestamp,
    updatedAt: simulatorTimestamp,
  },
  {
    id: "sim-history-long",
    type: "chat",
    title: "Long Scroll Fixture",
    status: "active",
    metadata: null,
    createdAt: "2026-04-29T18:00:00.000Z",
    updatedAt: "2026-04-30T01:00:00.000Z",
  },
]

export const simulatorConversationsBySession = new Map<string, Memory[]>([
  [
    "main",
    [
      makeSimulatorMemory(
        "sim-main-1",
        "What should the simulator cover for UI testing?",
        "The simulator should cover auth-free endpoints that unblock browser QA.",
        "2026-04-30T00:10:00.000Z"
      ),
      makeSimulatorMemory(
        "sim-main-2",
        "Can you help polish the artifact browser?",
        "Yes. The artifact browser should keep a simple recent list first.",
        "2026-04-30T00:20:00.000Z"
      ),
      makeSimulatorMemory(
        "sim-main-3",
        "Describe a stressful UI regression scenario for scroll.",
        "User scrolls up to read history while the assistant streams. They open the Files sidebar to inspect an artifact, then close it. The chat feed must not jump to the newest or oldest message unless they chose that action. Sidebar width changes reflow message text and must preserve scroll intent.",
        "2026-04-30T00:25:00.000Z"
      ),
      makeSimulatorMemory(
        "sim-main-4",
        "What is the difference between scroll ratio and stick-to-bottom?",
        "Stick-to-bottom keeps the viewport pinned when you were already at the bottom. Scroll ratio preserves how far you were between top and bottom when the layout height changes, which matters when the right sidebar opens and message bubbles reflow.",
        "2026-04-30T00:30:00.000Z"
      ),
    ],
  ],
  [
    "sim-history-long",
    Array.from({ length: 40 }, (_, index) => {
      const n = index + 1
      return makeSimulatorMemory(
        `sim-long-${n}`,
        `Long scroll fixture prompt ${n}`,
        `Long scroll fixture response ${n}. This message is intentionally verbose enough to create a real scrollable chat feed in simulator mode. It gives the browser run enough vertical height to catch regressions when switching into a new thread, streaming a long reply, and toggling the artifacts sidebar. Extra padding: ${"Lorem ipsum dolor ".repeat(6)}`,
        `2026-04-29T18:${String(n).padStart(2, "0")}:00.000Z`
      )
    }).reverse(),
  ],
])

export const listSimulatorSessions = () => ({
  items: simulatorSessions.filter((session) => session.status === "active"),
  nextCursor: "",
})

export const createSimulatorSession = (params: {
  title?: string
  thoughtTrainItems?: unknown[]
}) => {
  const now = new Date().toISOString()
  const session: Session = {
    id: `sim-thread-${Date.now()}`,
    type: "chat",
    title: params.title || "Untitled Agent",
    status: "active",
    metadata: null,
    createdAt: now,
    updatedAt: now,
  }
  simulatorSessions.unshift(session)
  simulatorConversationsBySession.set(session.id, [])
  return session
}

export const updateSimulatorSession = (
  sessionId: string,
  params: Partial<Session>
) => {
  const idx = simulatorSessions.findIndex((session) => session.id === sessionId)
  if (idx === -1) return null
  const updated = {
    ...simulatorSessions[idx]!,
    ...params,
    updatedAt: new Date().toISOString(),
  }
  simulatorSessions[idx] = updated
  return updated
}

export const deleteSimulatorSession = (sessionId: string) => {
  const idx = simulatorSessions.findIndex((session) => session.id === sessionId)
  if (idx === -1) return false
  simulatorSessions.splice(idx, 1)
  simulatorConversationsBySession.delete(sessionId)
  return true
}

export const listSimulatorConversations = (
  sessionId: string,
  params: URLSearchParams
) => {
  const limit = Math.max(Number(params.get("limit") ?? "5") || 5, 1)
  const cursor = Math.max(Number(params.get("cursor") ?? "0") || 0, 0)
  const items = simulatorConversationsBySession.get(sessionId) ?? []
  const pageItems = items.slice(cursor, cursor + limit)
  const nextCursor =
    cursor + pageItems.length < items.length
      ? String(cursor + pageItems.length)
      : ""
  return { items: pageItems, nextCursor }
}

export const addSimulatorConversation = (
  sessionId: string | null | undefined,
  input: PromptV2Content[],
  response: string,
  pairId = `sim-pair-${Date.now()}`
) => {
  const targetSessionId = sessionId || "main"
  const memory = makeSimulatorMemory(
    pairId,
    input
      .map((item) => item.content)
      .filter(Boolean)
      .join("\n"),
    response,
    new Date().toISOString()
  )
  memory.input = input
  const list = simulatorConversationsBySession.get(targetSessionId) ?? []
  simulatorConversationsBySession.set(targetSessionId, [memory, ...list])
  updateSimulatorSession(targetSessionId, {})
  return memory
}

export const simulatorRawResponse = (body: unknown, init: ResponseInit = {}) =>
  new Response(body === undefined ? null : JSON.stringify(body), {
    status: init.status ?? 200,
    headers: {
      "Content-Type": "application/json",
      ...(init.headers ?? {}),
    },
  })

export const simulatorUserPathPattern = (suffix: string) =>
  new RegExp(`^/api/v\\d+/users/${SIMULATOR_USER_ID}/${suffix}`)
