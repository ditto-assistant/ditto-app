import { useMutation, useQueryClient } from "@tanstack/solid-query"
import type { Accessor } from "solid-js"
import {
  AgentConnectionAccessRequestSchema,
  AgentToolsResponseSchema,
} from "@/api/agentTools"
import { useActiveGraphState } from "@/hooks/useActiveGraph"
import { fetchDittoAPI } from "@/lib/fetchDittoAPI"
import { useDittoQuery } from "@/lib/useDittoQuery"

export function useAgentTools(enabled: Accessor<boolean> = () => true) {
  const graph = useActiveGraphState()
  return useDittoQuery({
    queryKey: () => ["agent-tools", graph().kgID],
    url: (userId) => {
      const kg = graph().kgID
      return `/api/v2/users/${userId}/agent-tools${kg ? `?kg=${encodeURIComponent(kg)}` : ""}`
    },
    schema: AgentToolsResponseSchema,
    enabled: () => enabled() && graph().ready && graph().canWrite,
    staleTime: 30_000,
    refetchInterval: 15_000,
  })
}

export function useRequestCompanyMCPConnectionAccess() {
  const graph = useActiveGraphState()
  const queryClient = useQueryClient()
  return useMutation(() => ({
    mutationFn: async (connectionId: string) => {
      const kg = graph().kgID
      const result = await fetchDittoAPI(
        (userId) =>
          `/api/v2/users/${userId}/agent-tools/connections/${encodeURIComponent(connectionId)}/request${kg ? `?kg=${encodeURIComponent(kg)}` : ""}`,
        AgentConnectionAccessRequestSchema,
        { method: "POST" }
      )
      if (result.err) throw result.err
      return result.ok
    },
    onSuccess: () =>
      queryClient.invalidateQueries({ queryKey: ["agent-tools"] }),
  }))
}
