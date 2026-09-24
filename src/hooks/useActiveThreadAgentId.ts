import { type Accessor, createMemo } from "solid-js"
import { MAIN_AGENT_ID } from "@/api/modelPolicy"
import { useThreads } from "@/hooks/useThreads"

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
    const agentId = threads
      .sessions()
      .find((session) => session.id === threadId)?.agentId
    return agentId?.trim() || MAIN_AGENT_ID
  })
}
