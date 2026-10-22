import type { AccessibleKnowledgeGraph } from "@/api/accessibleKnowledgeGraphs"
import type { ActiveGraphState } from "@/hooks/useActiveGraph"
import { isAutoModel } from "@/lib/autoModel"

export type SavedAutomationModelScope = Pick<
  AccessibleKnowledgeGraph,
  "mode" | "companyID"
> & { kgId: string }

/** A namespace match cannot turn an incomplete company payer into a personal one. */
export function automationModelScope(
  kgId: string,
  active: Pick<ActiveGraphState, "ready" | "kgID" | "companyID">,
  saved: SavedAutomationModelScope | undefined
): { ready: boolean; companyID?: string } {
  if (kgId === "") return { ready: true }
  if (active.ready && active.kgID === kgId && active.companyID)
    return { ready: true, companyID: active.companyID }
  if (saved?.kgId !== kgId) return { ready: false }
  return {
    ready: saved.mode !== "company" || !!saved.companyID,
    companyID: saved.companyID,
  }
}

/** Autosave must preserve draft intent until the actual payer is known. */
export function automationModelForSpec(
  model: string,
  scopeReady: boolean,
  autoOnly: boolean
): string {
  return scopeReady && autoOnly && model && !isAutoModel(model) ? "" : model
}
