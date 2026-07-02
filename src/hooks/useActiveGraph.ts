import { createMemo } from "solid-js"
import { useAccessibleKnowledgeGraphs } from "@/hooks/useAccessibleKnowledgeGraphs"
import { selectedKgAlias } from "@/hooks/useHomeScreen"

// The active knowledge graph is identified by an ALIAS ("main", or a graph/app id
// like "feedback-triager"). It lives in the URL as ?graph= (absent or "main" =
// main KG, for backward compat) and is mirrored to the `selectedKgAlias` signal
// that every surface already reads (Memories Atlas/Subjects/Insights). GraphUrlSync
// keeps the URL and the signal in lock-step; the sidebar switcher writes the alias.
//
// useActiveGraphKgID maps that alias to the concrete kg_id the chat/thread/save
// APIs use — "" for the main KG (the historical default).
export function useActiveGraphKgID() {
  const accessible = useAccessibleKnowledgeGraphs()
  return createMemo(() => {
    const alias = selectedKgAlias()
    if (!alias || alias === "main") return ""
    const list = accessible.isLoading
      ? []
      : (accessible.data?.knowledgeGraphs ?? [])
    return list.find((g) => g.alias === alias)?.kgID ?? ""
  })
}
