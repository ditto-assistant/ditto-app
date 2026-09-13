import { Accessor, createMemo } from "solid-js"
import { MAIN_AGENT_ID } from "@/api/modelPolicy"
import { useThreads } from "@/hooks/useThreads"

/**
 * The chat agent that owns the open thread, for binding the quick model
 * picker to that agent's policy (CONTRACT §5). Resolution order:
 * `session.agentId` of the active thread → `"main"` (new chat, legacy payloads
 * without agents, or the thread list not loaded yet).
 *
 * Safe outside `ThreadProvider` (unit tests, isolated mounts): it simply
 * resolves to `"main"`.
 */
export function useActiveThreadAgentId(): Accessor<string> {
  let threads: ReturnType<typeof useThreads> | undefined
  try {
    threads = useThreads()
  } catch {
    threads = undefined
  }
  return createMemo(() => {
    if (!threads) return MAIN_AGENT_ID
    const threadId = threads.activeThreadId()
    if (!threadId) return MAIN_AGENT_ID
    const session = threads.sessions().find((entry) => entry.id === threadId)
    const agentId = session?.agentId?.trim()
    return agentId || MAIN_AGENT_ID
  })
}
