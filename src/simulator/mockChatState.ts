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
    title: "Founder Ops",
    status: "active",
    metadata: null,
    createdAt: simulatorTimestamp,
    updatedAt: simulatorTimestamp,
  },
  {
    id: "sim-history-long",
    type: "chat",
    title: "Launch",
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
        "Can you turn the Drive access research into a decision memo for tomorrow?",
        "Yes. I would frame it as a staged rollout: start with Picker and drive.file, reserve restricted scopes for the workflows where users expect Ditto to search across their full workspace, and list the CASA/security review as a planned milestone instead of a launch blocker.",
        "2026-04-30T00:10:00.000Z"
      ),
      makeSimulatorMemory(
        "sim-main-2",
        "Pull the risks into a founder-friendly checklist.",
        "I found four buckets: scope justification, reviewer evidence, data-retention promises, and cost timing. The memo should show what we can ship now, what requires verification, and what we will not collect until the user explicitly connects a workspace.",
        "2026-04-30T00:20:00.000Z"
      ),
      makeSimulatorMemory(
        "sim-main-3",
        "What should I tell the team about full Drive access?",
        "Tell them the product story is credible only if the UI proves restraint. We need a narrow default path, a visible reason when broader access is requested, and a clean artifact trail that shows why each file was used.",
        "2026-04-30T00:25:00.000Z"
      ),
      makeSimulatorMemory(
        "sim-main-4",
        "I need the investor update to explain why full Drive access is a staged rollout, not a blocker.",
        "Use the current milestone language: Ditto already captures and reuses context from chats, files, and published artifacts. Workspace-wide Drive search is the next trust layer, gated behind verification, user intent, and a security budget we can schedule deliberately.",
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
        `Follow-up ${n}: what should go into the partner launch tracker?`,
        `For partner ${n}, keep the note practical: owner, current ask, next proof point, and the blocker that would delay launch. If the ask depends on compliance or workspace access, link it back to the Drive access memo instead of repeating the policy details. ${"Capture the decision, the owner, and the next check-in. ".repeat(4)}`,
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
