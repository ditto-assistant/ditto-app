import { placeChatMessage } from "@/api/chatPlacement"

/**
 * Where a message typed on Home goes: an existing chat it continues, or the
 * Main conversation.
 */
export type HomePlacement =
  | { kind: "thread"; threadId: string; title: string }
  | { kind: "main" }

/**
 * How long a send waits to hear where it belongs. The backend answers in about
 * a quarter of a second and gives up on its model after 1.5s; past this the
 * message goes to Main rather than hold the composer on a slow connection.
 */
const HOME_PLACEMENT_TIMEOUT_MS = 2500

interface ResolveHomePlacementInput {
  agentId: string
  message: string
  kgID: string
  /** Injected in tests. */
  place?: typeof placeChatMessage
  timeoutMs?: number
}

/**
 * Ask the backend which chat a Home message continues.
 *
 * Every way this can go wrong — a failed request, a slow one, an answer that
 * names no chat — resolves to Main. Placement decides where a message lands; it
 * must never decide whether it is sent.
 */
export async function resolveHomePlacement(
  input: ResolveHomePlacementInput
): Promise<HomePlacement> {
  if (!input.message.trim()) return { kind: "main" }
  const place = input.place ?? placeChatMessage
  const timeoutMs = input.timeoutMs ?? HOME_PLACEMENT_TIMEOUT_MS
  let timer: ReturnType<typeof setTimeout> | undefined
  const timedOut = new Promise<null>((resolve) => {
    timer = setTimeout(() => resolve(null), timeoutMs)
  })
  try {
    const result = await Promise.race([
      place(input.agentId, input.message, input.kgID || undefined),
      timedOut,
    ])
    const answer = result?.ok
    if (!answer || !answer.placed || !answer.threadID) return { kind: "main" }
    return { kind: "thread", threadId: answer.threadID, title: answer.title }
  } catch {
    return { kind: "main" }
  } finally {
    clearTimeout(timer)
  }
}
