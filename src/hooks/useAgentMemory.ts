import type { Accessor } from "solid-js"
import {
  agentMemoriesUrl,
  AgentMemoryListSchema,
  AgentMemoryOverviewSchema,
  agentMemoryUrl,
} from "@/api/agentMemory"
import { useDittoQuery } from "@/lib/useDittoQuery"

const STALE_MS = 30_000

/** The topics one agent's memories are about. */
export function useAgentMemory(
  agentId: Accessor<string>,
  kgId: Accessor<string | undefined>
) {
  return useDittoQuery({
    queryKey: () => ["agentMemory", agentId(), kgId()],
    url: () => agentMemoryUrl(agentId(), kgId()),
    schema: AgentMemoryOverviewSchema,
    // undefined is a graph that has not resolved yet; "" is Personal Main.
    enabled: () => !!agentId() && kgId() !== undefined,
    retry: false,
    staleTime: STALE_MS,
  })
}

/** One agent's memories about any of some topics, or matching a search. */
export function useAgentMemories(
  agentId: Accessor<string>,
  kgId: Accessor<string | undefined>,
  filter: Accessor<{ subjectIds?: readonly string[]; q?: string }>
) {
  return useDittoQuery({
    queryKey: () => [
      "agentMemories",
      agentId(),
      kgId(),
      filter().subjectIds?.join() ?? "",
      filter().q ?? "",
    ],
    url: () => agentMemoriesUrl(agentId(), kgId(), filter()),
    schema: AgentMemoryListSchema,
    enabled: () =>
      !!agentId() &&
      kgId() !== undefined &&
      !!(filter().subjectIds?.length || filter().q),
    retry: false,
    staleTime: STALE_MS,
  })
}
