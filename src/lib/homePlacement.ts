import { placeChatMessage } from "@/api/chatPlacement"

/**
 * Where a message typed on Home goes: an existing chat it continues, or the
 * Main conversation.
 */
export type HomePlacement =
  | { kind: "thread"; threadId: string; title: string }
  | { kind: "main" }

/**
 * How long a send waits to hear where it belongs when no answer was asked for
 * while typing. Nothing is on screen during this wait — the bubble appears once
 * the target is known — so it is kept short. The backend usually answers in
 * 200-300ms; past this the message goes to Main rather than leave the user
 * looking at a send that seems to have done nothing.
 */
const HOME_PLACEMENT_TIMEOUT_MS = 1200

interface ResolveHomePlacementInput {
  agentId: string
  message: string
  kgID: string
  /** Cancels the question when its answer is no longer wanted. */
  signal?: AbortSignal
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
  if (input.signal?.aborted) return { kind: "main" }
  const place = input.place ?? placeChatMessage
  const timeoutMs = input.timeoutMs ?? HOME_PLACEMENT_TIMEOUT_MS
  // One controller for the request, aborted by the timeout or by the caller,
  // so a question nobody waits on stops costing the backend a model call.
  const request = new AbortController()
  const abortRequest = () => request.abort()
  input.signal?.addEventListener("abort", abortRequest, { once: true })
  let timer: ReturnType<typeof setTimeout> | undefined
  const gaveUp = new Promise<null>((resolve) => {
    timer = setTimeout(() => {
      request.abort()
      resolve(null)
    }, timeoutMs)
    request.signal.addEventListener("abort", () => resolve(null), {
      once: true,
    })
  })
  try {
    const result = await Promise.race([
      place(
        input.agentId,
        input.message,
        input.kgID || undefined,
        request.signal
      ),
      gaveUp,
    ])
    const answer = result?.ok
    if (!answer || !answer.placed || !answer.threadID) return { kind: "main" }
    return { kind: "thread", threadId: answer.threadID, title: answer.title }
  } catch {
    return { kind: "main" }
  } finally {
    clearTimeout(timer)
    input.signal?.removeEventListener("abort", abortRequest)
  }
}
