import { createSignal } from "solid-js"
import { type ChatAgent, createChatAgentThread } from "@/api/chatAgents"
import type { Session } from "@/api/sessions"
import type { ActiveGraphState } from "@/hooks/useActiveGraph"
import type { Result } from "@/types/common"

const [activeStudentSpaceKgID, setActiveStudentSpaceKgID] = createSignal<
  string | null
>(null)

export function syncActiveStudentSpaceKgID(kgID: string | null): void {
  setActiveStudentSpaceKgID(kgID)
}

export function isActiveStudentSpaceKg(kgID: string | undefined): boolean {
  const studentKg = activeStudentSpaceKgID()
  return !!studentKg && kgID === studentKg
}

/**
 * True when the active Space is a student-role Space. Lives outside
 * `@/hooks/useActiveGraph` so tests that partially mock `useActiveGraphState`
 * continue to work without stubbing this helper.
 */
export function activeGraphIsStudent(
  graph: Pick<ActiveGraphState, "role" | "isStudent"> | undefined
): boolean {
  return graph?.isStudent === true || graph?.role === "student"
}

/**
 * Returns the student's existing active private thread for an agent, if loaded.
 */
export function findStudentPrivateSessionForAgent(
  agentId: string,
  sessions: readonly Session[]
): Session | undefined {
  return sessions.find(
    (session) =>
      session.agentId === agentId &&
      session.visibility === "private" &&
      session.status !== "deleted" &&
      session.status !== "archived"
  )
}

/**
 * True when `threadId` addresses a shared Space thread (or an unresolved Space
 * Main / null landing target) that a student must never view or post into.
 *
 * When a student reloads directly on their own private thread URL
 * (`/chat/<privateId>?graph=<org>/<space>`), `privateId` does not match any
 * agent's shared `mainThreadId` or `id`, so this returns `false` and the
 * private thread loads without extra redirects.
 */
export function isStudentSharedThreadId(
  threadId: string | null | undefined,
  agents: readonly ChatAgent[],
  sessions: readonly Session[]
): boolean {
  if (!threadId || threadId === "main" || threadId.startsWith("main:")) {
    return true
  }
  const known = sessions.find((session) => session.id === threadId)
  if (known?.visibility === "private") return false
  if (known?.visibility === "space") return true
  return agents.some(
    (agent) => agent.mainThreadId === threadId || agent.id === threadId
  )
}

function isCourseCoachAgent(agent: ChatAgent): boolean {
  const profile =
    agent.metadata?.agentProfile ?? agent.metadata?.agent_profile ?? ""
  return profile === "course_coach"
}

/**
 * Pick which Space agent a student should open a private thread with when
 * landing on a Space root or on an agent's shared main thread.
 */
export function pickStudentTargetAgent(
  threadId: string | null | undefined,
  agents: readonly ChatAgent[]
): ChatAgent | undefined {
  if (threadId) {
    const direct = agents.find(
      (agent) => agent.mainThreadId === threadId || agent.id === threadId
    )
    if (direct) return direct
  }
  return (
    agents.find(isCourseCoachAgent) ??
    agents.find((agent) => agent.kind !== "main") ??
    agents[0]
  )
}

const resolvedPrivateThreads = new Map<string, Session>()
const inFlightPrivateThreads = new Map<string, Promise<Result<Session>>>()

function cacheKey(kgID: string, agentId: string): string {
  return `${kgID}\0${agentId}`
}

/**
 * Resolve (create or reuse) the student's private per-member thread for a Space
 * agent. Deduplicates concurrent callers and caches the resolved session per
 * `(kgID, agentId)` until account switch or test reset.
 */
export function ensureStudentPrivateThread(
  kgID: string,
  agentId: string
): Promise<Result<Session>> {
  const key = cacheKey(kgID, agentId)
  const cached = resolvedPrivateThreads.get(key)
  if (cached) return Promise.resolve({ ok: cached })
  const pending = inFlightPrivateThreads.get(key)
  if (pending) return pending
  const request = createChatAgentThread(agentId, {}, kgID)
    .then((result) => {
      if (result.ok) {
        resolvedPrivateThreads.set(key, result.ok)
      }
      return result
    })
    .finally(() => {
      inFlightPrivateThreads.delete(key)
    })
  inFlightPrivateThreads.set(key, request)
  return request
}

export function clearStudentPrivateThreadCache(): void {
  resolvedPrivateThreads.clear()
  inFlightPrivateThreads.clear()
  setActiveStudentSpaceKgID(null)
}
