import type { User } from "firebase/auth"
import { z } from "zod"
import { getAPIBaseURL } from "@/firebaseConfig"
import { fetchWithDittoHeadersForUser } from "@/lib/fetch"
import { parseDittoErrorResponse } from "@/lib/fetchDittoAPI"

/**
 * The Home conversation lives in the main agent's own thread as a "home chat"
 * session (DITTO-2915): each answered Home turn is a pair in that thread with
 * message origin `home_chat`, the way a Live call is recorded in the thread it
 * started from. These calls write and read that session.
 */

const idPattern = /^[A-Za-z0-9_-]{1,100}$/
export const HomeChatIdSchema = z.string().regex(idPattern)

/** A fresh id for a Home session or turn, in the shape the backend accepts. */
export function newHomeChatId(): string {
  return crypto.randomUUID()
}

const turnSchema = z.object({
  turnId: HomeChatIdSchema,
  pairId: z.string().optional(),
  question: z.string(),
  answer: z.string(),
  /** The saved card plan and evidence recipes; the app validates it again. */
  view: z.unknown(),
  at: z.string().optional(),
})
export const HomeChatSessionSchema = z.object({
  sessionId: z.string(),
  turns: z.array(turnSchema).max(20),
})
export type HomeChatSession = z.infer<typeof HomeChatSessionSchema>
export type HomeChatSessionTurn = z.infer<typeof turnSchema>

// The backend caps a whole PUT body at 96 KiB (the view itself at 12 KiB,
// which homeTurnView keeps to).
const MAX_BODY_BYTES = 96 * 1024

/** Record one answered Home turn in the main agent's Home session. */
export async function putHomeChatTurn(input: {
  user: User
  graphId: string
  sessionId: string
  turnId: string
  question: string
  answer: string
  view: unknown
  backendURL?: string
  signal?: AbortSignal
}): Promise<{ pairId?: string }> {
  if (!idPattern.test(input.sessionId) || !idPattern.test(input.turnId))
    throw new Error("Invalid Home session id")
  const backendURL = input.backendURL ?? getAPIBaseURL()
  const body = JSON.stringify({
    graph: input.graphId,
    question: input.question.trim().slice(0, 4_000),
    answer: input.answer.trim().slice(0, 8_000) || input.question.trim(),
    view: input.view,
  })
  if (new TextEncoder().encode(body).length > MAX_BODY_BYTES)
    throw new Error("Home turn is too large to save")
  const response = await fetchWithDittoHeadersForUser(
    input.user,
    `${backendURL}/api/v5/home/chat/sessions/${encodeURIComponent(input.sessionId)}/turns/${encodeURIComponent(input.turnId)}`,
    {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body,
      signal: input.signal,
    }
  )
  if (!response.ok)
    throw parseDittoErrorResponse(response, await response.text())
  const parsed = z
    .object({ pairId: z.string().optional() })
    .safeParse(await response.json().catch(() => ({})))
  return parsed.success ? parsed.data : {}
}

/**
 * The newest Home session in the graph's main thread (the last day, at most a
 * few turns), oldest turn first. Null when the backend has none or cannot say.
 */
export async function getHomeChatSession(input: {
  user: User
  graphId: string
  backendURL?: string
  signal?: AbortSignal
}): Promise<HomeChatSession | null> {
  const backendURL = input.backendURL ?? getAPIBaseURL()
  const params = new URLSearchParams({ graph: input.graphId })
  const response = await fetchWithDittoHeadersForUser(
    input.user,
    `${backendURL}/api/v5/home/chat/session?${params}`,
    {
      method: "GET",
      headers: { Accept: "application/json" },
      signal: input.signal,
    }
  )
  if (response.status === 404 || response.status === 501) {
    await response.body?.cancel()
    return null
  }
  if (!response.ok)
    throw parseDittoErrorResponse(response, await response.text())
  const parsed = HomeChatSessionSchema.safeParse(await response.json())
  if (!parsed.success || !parsed.data.sessionId || !parsed.data.turns.length)
    return null
  return parsed.data
}
