import { createMutation, useQueryClient } from "@tanstack/solid-query"
import { toast } from "sonner-solid"
import {
  AccessibleKnowledgeGraphsResponseSchema,
  deleteAccessibleKnowledgeGraph,
  MAIN_KG_ALIAS,
} from "@/api/accessibleKnowledgeGraphs"
import { useDittoQuery } from "@/lib/useDittoQuery"
import { getErrorMessage } from "@/types/errors"

// The knowledge graphs the user can browse in the Memories tab: their MAIN KG
// plus every app KG an app has provisioned for them. Always returns at least
// main via the fallback, so the selector renders immediately and never suspends
// the surface on a background poll.
export function useAccessibleKnowledgeGraphs() {
  return useDittoQuery({
    queryKey: "accessibleKnowledgeGraphs",
    url: "/api/v5/knowledge-graphs",
    schema: AccessibleKnowledgeGraphsResponseSchema,
    staleTime: 60 * 1000,
    fallback: {
      knowledgeGraphs: [
        {
          alias: MAIN_KG_ALIAS,
          kgID: "",
          isMain: true,
          appID: "",
          canRead: true,
          canWrite: true,
          name: "",
          owned: false,
        },
      ],
    },
  })
}

// Permanently delete the caller's own app graph (purges its memories + grants;
// the app and other users' graphs are untouched). On success the graph drops out
// of the accessible-graphs list, so the Memories selector stops offering it.
export function useDeleteAccessibleKnowledgeGraph() {
  const queryClient = useQueryClient()
  return createMutation(() => ({
    mutationFn: async (appID: string) => {
      const result = await deleteAccessibleKnowledgeGraph(appID)
      if (result instanceof Error) throw result
      return result
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["accessibleKnowledgeGraphs"] })
      queryClient.invalidateQueries({ queryKey: ["memory-count"] })
      toast.success("Graph deleted")
    },
    onError: (error) => {
      console.error("Failed to delete knowledge graph:", error)
      toast.error(getErrorMessage(error))
    },
  }))
}
