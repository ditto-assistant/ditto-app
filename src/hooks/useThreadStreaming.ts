import { useComposeContext } from "@/contexts/ComposeContext"
import { useConversationHistory } from "@/hooks/useConversationHistory"

/**
 * Per-thread "a response is in flight" state for sidebar rows.
 *
 * A thread reads as streaming when its session has a live assistant stream
 * (this device's SSE turn OR a background / cross-device WS stream ingested by
 * the chat socket) or when the composer is still waiting on the send that will
 * open that stream. Same signal the V1 sidebar's streaming badge used, so a
 * chat lights up the moment you hit send and stays lit until the reply lands.
 */
export function useThreadStreaming() {
  const { isSessionStreaming, streamingSessionIds } = useConversationHistory()
  const { isThreadWaiting, waitingThreadIds, threadAgentId } =
    useComposeContext()

  /** Reactive: `id` is a session id ("main" for Main Ditto). */
  const isThreadStreaming = (id: string): boolean =>
    isSessionStreaming(id) || isThreadWaiting(id)

  /** Reactive: every thread id that reads as streaming right now. */
  const streamingThreadIds = (): string[] => [
    ...new Set([...streamingSessionIds(), ...waitingThreadIds()]),
  ]

  return { isThreadStreaming, streamingThreadIds, threadAgentId }
}
