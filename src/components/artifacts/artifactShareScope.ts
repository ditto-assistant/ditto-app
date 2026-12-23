import type { ActiveGraphState } from "@/hooks/useActiveGraph"

export function requiresPersonalShareHandle(
  graph: ActiveGraphState,
  personalHandle: string
): boolean {
  if (!graph.ready) return false
  if (graph.companyID) return false
  return !personalHandle.trim()
}

export function activeShareOwnerHandle(
  graph: ActiveGraphState,
  personalHandle: string
): string {
  if (graph.companyID) return graph.companySlug?.trim() ?? ""
  return personalHandle.trim()
}
