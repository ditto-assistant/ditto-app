import { createMemo } from "solid-js"
import { useAccessibleKnowledgeGraphs } from "@/hooks/useAccessibleKnowledgeGraphs"
import { activeGraphAlias } from "@/hooks/activeGraphParam"

// The active knowledge graph is identified by an ALIAS ("main", or a graph/app id
// like "feedback-triager"). It lives in the URL as ?graph= (absent or "main" =
// main KG, for backward compat) — the URL is the single source of truth (see
// activeGraphParam.ts). The sidebar switcher writes ?graph=; every surface reads it.
//
// useActiveGraphKgID maps that alias to the concrete kg_id the chat/thread/save
// APIs use — "" for the main KG (the historical default).
export function useActiveGraphKgID() {
  const accessible = useAccessibleKnowledgeGraphs()
  return createMemo(() => {
    const alias = activeGraphAlias()
    if (!alias || alias === "main") return ""
    // Guard with isPending, not just isLoading: a persist-rehydrated or re-keyed
    // query is status:"pending"/fetchStatus:"idle" (isLoading false, data
    // undefined), and reading .data there still suspends. activeKgID() is read
    // app-wide (ChatFeed, resetKey, every kg-scoped query key), so an
    // isLoading-only guard let it suspend the app-wide boundary. (#1845)
    const list =
      accessible.isLoading || accessible.isPending
        ? []
        : (accessible.data?.knowledgeGraphs ?? [])
    return list.find((g) => g.alias === alias)?.kgID ?? ""
  })
}
