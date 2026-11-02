import { useQueryClient } from "@tanstack/solid-query"
import {
  fetchFreshWorkflowTemplates,
  WORKFLOW_TEMPLATES_QUERY_KEY,
  WorkflowTemplatesResponseSchema,
} from "@/api/workflowTemplates"
import { useAuth } from "@/hooks/useAuth"
import { useDittoQuery } from "@/lib/useDittoQuery"

/** The starter-workflow catalog as this person sees it (ready / needs an app). */
export function useWorkflowTemplates(enabled: () => boolean = () => true) {
  return useDittoQuery({
    queryKey: [WORKFLOW_TEMPLATES_QUERY_KEY],
    url: (userId) => `/api/v2/users/${userId}/workflow-templates`,
    schema: WorkflowTemplatesResponseSchema,
    enabled,
    staleTime: 60_000,
    refetchOnWindowFocus: true,
  })
}

/**
 * After a connection changes, the tool catalog and the template readiness
 * derived from it are both stale: bust the server's catalog cache, then
 * refetch both.
 */
export function useRefreshConnections() {
  const queryClient = useQueryClient()
  const { user } = useAuth()
  return async () => {
    const uid = user()?.uid
    if (uid) await fetchFreshWorkflowTemplates(uid).catch(() => undefined)
    await Promise.all([
      queryClient.invalidateQueries({ queryKey: ["automation-tools"] }),
      queryClient.invalidateQueries({
        queryKey: [WORKFLOW_TEMPLATES_QUERY_KEY],
      }),
    ])
  }
}
