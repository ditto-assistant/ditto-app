import {
  AccessibleKnowledgeGraphsResponseSchema,
  MAIN_KG_ALIAS,
} from "@/api/accessibleKnowledgeGraphs"
import { useDittoQuery } from "@/lib/useDittoQuery"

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
        },
      ],
    },
  })
}
