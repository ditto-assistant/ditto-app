import type { Accessor } from "solid-js"
import { AgentPublishResponseSchema, agentPublishUrl } from "@/api/agentPublish"
import { useDittoQuery } from "@/lib/useDittoQuery"

export const agentPublishKey = (agentId: string) => ["agentPublish", agentId]

export function useAgentPublish(agentId: Accessor<string>) {
  return useDittoQuery({
    queryKey: () => agentPublishKey(agentId()),
    url: () => agentPublishUrl(agentId()),
    schema: AgentPublishResponseSchema,
    enabled: () => !!agentId(),
    retry: false,
    staleTime: 0,
  })
}
