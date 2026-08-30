import { AgentToolsResponseSchema } from "@/api/agentTools"
import { useActiveGraphState } from "@/hooks/useActiveGraph"
import { useDittoQuery } from "@/lib/useDittoQuery"

export function useAgentTools() {
  const graph = useActiveGraphState()
  return useDittoQuery({
    queryKey: () => ["agent-tools", graph().kgID],
    url: (userId) => {
      const kg = graph().kgID
      return `/api/v2/users/${userId}/agent-tools${kg ? `?kg=${encodeURIComponent(kg)}` : ""}`
    },
    schema: AgentToolsResponseSchema,
    enabled: () => graph().ready && graph().canWrite,
    staleTime: 30_000,
  })
}
