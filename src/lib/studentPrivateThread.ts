import { type QueryClient, useQueryClient } from "@tanstack/solid-query"
import { createSignal } from "solid-js"
import { type ChatAgent, createChatAgentThread } from "@/api/chatAgents"
import type { Session } from "@/api/sessions"
import type { ActiveGraphState } from "@/hooks/useActiveGraph"
import type { Result } from "@/types/common"

const [activeStudentSpaceKgID, setActiveStudentSpaceKgID] = createSignal<
  string | null
>(null)
const [privateCacheVersion, setPrivateCacheVersion] = createSignal(0)

// Pause only the automatic redirect from the route where the student chose
// an agent. Finishing an older request must not release a newer selection.
const [selection, setSelection] = createSignal<{
  kgID: string
  thread: string | null | undefined
} | null>(null)

export function beginStudentThreadSelection(
  kgID: string,
  thread: string | null | undefined
) {
  const pending = { kgID, thread }
  setSelection(pending)
  // The expanded sidebar stays mounted when the rail opens. Both layouts
  // must agree on the winning click even before either request completes.
  return {
    isCurrent: () => selection() === pending,
    finish: () =>
      setSelection((current) => (current === pending ? null : current)),
  }
}

export function studentThreadSelectionPending(
  kgID: string | undefined,
  thread: string | null | undefined
) {
  const current = selection()
  return !!current && current.kgID === kgID && current.thread === thread
}

export function syncActiveStudentSpaceKgID(kgID: string | null): void {
  setActiveStudentSpaceKgID(kgID)
}

export function getActiveStudentSpaceKgID(): string | null {
  return activeStudentSpaceKgID()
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
 * Returns the student's existing active private thread for an agent in the
 * active Space (`kgID`), if loaded. Never matches a private session from a
 * different Space.
 */
export function findStudentPrivateSessionForAgent(
  agentId: string,
  sessions: readonly Session[],
  kgID: string | undefined
): Session | undefined {
  if (!kgID) return undefined
  return sessions.find(
    (session) =>
      session.kgID === kgID &&
      session.agentId === agentId &&
      session.visibility === "private" &&
      session.status !== "deleted" &&
      session.status !== "archived"
  )
}

const resolvedPrivateThreads = new Map<string, Session>()
const inFlightPrivateThreads = new Map<string, Promise<Result<Session>>>()

function cacheKey(kgID: string, agentId: string): string {
  return `${kgID}\0${agentId}`
}

/**
 * Reactive lookup for a student's cached private thread ID for `(kgID, agentId)`
 * so sidebar/rail active indicators update immediately on creation before
 * background query invalidations settle.
 */
export function cachedStudentPrivateThreadId(
  kgID: string | undefined,
  agentId: string
): string | undefined {
  privateCacheVersion()
  if (!kgID) return undefined
  return resolvedPrivateThreads.get(cacheKey(kgID, agentId))?.id
}

function isKnownCachedStudentPrivateThread(
  kgID: string | undefined,
  threadId: string
): boolean {
  privateCacheVersion()
  if (!kgID) return false
  const prefix = `${kgID}\0`
  for (const [key, session] of resolvedPrivateThreads) {
    if (key.startsWith(prefix) && session.id === threadId) return true
  }
  return false
}

function classifyKnownStudentThread(
  threadId: string | null | undefined,
  agents: readonly ChatAgent[],
  sessions: readonly Session[],
  kgID?: string
): "shared" | "private" | "unknown" {
  if (!threadId || threadId === "main" || threadId.startsWith("main:")) {
    return "shared"
  }
  const known = kgID
    ? sessions.find(
        (session) => session.id === threadId && session.kgID === kgID
      )
    : undefined
  if (known?.visibility === "private") return "private"
  if (known?.visibility === "space") return "shared"
  if (isKnownCachedStudentPrivateThread(kgID, threadId)) return "private"
  if (
    agents.some(
      (agent) => agent.mainThreadId === threadId || agent.id === threadId
    )
  ) {
    return "shared"
  }
  return "unknown"
}

/**
 * True when `threadId` addresses a shared Space thread (or an unresolved Space
 * Main / null / unverified deep-link target while directory data is still
 * loading) that a student must never view or post into.
 *
 * When a student reloads directly on their own private thread URL
 * (`/chat/<privateId>?graph=<org>/<space>`), once the thread directory has
 * settled `privateId` either matches a loaded `visibility === "private"`
 * session (or cached private thread) or does not match any shared agent ID, so
 * this returns `false` and the private thread loads without extra redirects.
 */
export function isStudentSharedThreadId(
  threadId: string | null | undefined,
  agents: readonly ChatAgent[],
  sessions: readonly Session[],
  kgID?: string,
  directoryPending = false
): boolean {
  const state = classifyKnownStudentThread(threadId, agents, sessions, kgID)
  if (state === "private") return false
  if (state === "shared") return true
  // Fail closed while the Space directory is still loading (or before any
  // agents/sessions for this Space have populated) so a deep-linked shared
  // main thread cannot fire a 403 feed/draft request before classification.
  if (directoryPending || (agents.length === 0 && sessions.length === 0)) {
    return true
  }
  return false
}

/**
 * True when `useStudentSpaceThreadRedirect` should proactively navigate a
 * student away from `threadId` into their private thread.
 *
 * Unlike `isStudentSharedThreadId` (which fails closed for feed/draft/send
 * gating while the directory is pending), this only redirects root/main targets
 * and positively identified shared threads so a student deep-linking directly
 * to their own private thread URL is not redirected to a fallback agent before
 * sessions finish loading.
 */
export function shouldRedirectStudentThread(
  threadId: string | null | undefined,
  agents: readonly ChatAgent[],
  sessions: readonly Session[],
  kgID?: string
): boolean {
  return (
    classifyKnownStudentThread(threadId, agents, sessions, kgID) === "shared"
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
        setPrivateCacheVersion((v) => v + 1)
      }
      return result
    })
    .finally(() => {
      inFlightPrivateThreads.delete(key)
    })
  inFlightPrivateThreads.set(key, request)
  return request
}

export function tryUseQueryClient(): QueryClient | undefined {
  try {
    return useQueryClient()
  } catch {
    return undefined
  }
}

export function invalidateStudentPrivateThreadQueries(
  queryClient: Pick<QueryClient, "invalidateQueries"> | undefined,
  agentId: string
): void {
  if (!queryClient?.invalidateQueries) return
  void queryClient.invalidateQueries({ queryKey: ["sessions"] })
  void queryClient.invalidateQueries({ queryKey: ["chatAgents"] })
  void queryClient.invalidateQueries({
    queryKey: ["chatAgentThreads", agentId],
  })
}

/**
 * Clears cached private-thread promises/sessions on account switch. Does NOT
 * touch `activeStudentSpaceKgID`, whose lifecycle is owned exclusively by
 * `syncActiveStudentSpaceKgID` in `useActiveGraph` so re-authenticating into
 * the same student Space never disables the shared-thread guard.
 */
export function clearStudentPrivateThreadCache(): void {
  setSelection(null)
  resolvedPrivateThreads.clear()
  inFlightPrivateThreads.clear()
  setPrivateCacheVersion((v) => v + 1)
}
