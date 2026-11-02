import type { ActiveGraphState } from "@/hooks/useActiveGraph"

/** Undefined means the alias is unresolved and must never fall back to main. */
export function resolvedDocxWriteKgID(graph: ActiveGraphState) {
  return graph.ready ? graph.kgID : undefined
}

export function docxProposalMatchesActiveGraph(
  graph: ActiveGraphState,
  proposalKgID: string | undefined
) {
  const activeKgID = resolvedDocxWriteKgID(graph)
  return activeKgID !== undefined && proposalKgID === activeKgID
}
