import { z } from "zod"
import { fetchWithDittoHeaders } from "@/lib/fetch"
import { parseDittoErrorResponse } from "@/lib/fetchDittoAPI"

// One knowledge graph the user can browse in the Memories tab. The UI labels and
// switches by `alias` ("main" for the user's main KG, or the app id for an app
// KG); the resolved `kgID` is what backend reads scope to via the `?kg=` param.
export const AccessibleKnowledgeGraphSchema = z.object({
  alias: z.string(),
  kgID: z.string(),
  // Authoritative chat_threads.user_id namespace. Company Spaces use a stable
  // graph_storage_* principal rather than the historical uid embedded in kgID.
  threadOwnerUID: z.string().optional(),
  isMain: z.boolean().optional().default(false),
  isCompanyMain: z.boolean().optional().default(false),
  appID: z.string().optional().default(""),
  graphSlug: z.string().optional().default(""),
  // Company-relative hierarchy path (for example, "ditto/subnet"). Older
  // backends omit it, so picker helpers retain an alias-based compatibility
  // fallback during rolling deploys.
  graphPath: z.string().optional(),
  mode: z.enum(["personal", "company", "shared"]),
  role: z.enum(["owner", "admin", "editor", "student", "viewer"]),
  canRead: z.boolean().optional().default(true),
  canChat: z.boolean().optional(),
  canWrite: z.boolean().optional().default(false),
  // A friendly label (the app/graph name) when known; the UI prefers it over
  // the bare alias.
  name: z.string().optional().default(""),
  // True for graphs the user created themselves (their own dedicated graphs);
  // false for app KGs another app provisioned for them.
  owned: z.boolean().optional().default(false),
  // A workflow of this Space receives the text of the caller's searches in it.
  // Never set for a Space the caller only subscribes to.
  searchWorkflows: z.boolean().optional(),
  // Product ownership for company graphs. This intentionally differs from the
  // immutable origin uid embedded in kgID after a graph transfer.
  companyID: z.string().optional(),
  companySlug: z.string().optional(),
  companyName: z.string().optional(),
})

export type AccessibleKnowledgeGraph = z.infer<
  typeof AccessibleKnowledgeGraphSchema
>

export const AccessibleKnowledgeGraphsResponseSchema = z.object({
  knowledgeGraphs: z.array(AccessibleKnowledgeGraphSchema),
})

// MAIN is the stable alias for the user's primary KG (matches kgauth.MainAlias).
export const MAIN_KG_ALIAS = "main"

// Human-readable label for a KG in the selector. Prefers the friendly name (an
// app/graph name, or a subscribed graph's title) over the bare alias.
export function knowledgeGraphLabel(kg: AccessibleKnowledgeGraph): string {
  if (kg.isMain || kg.alias === MAIN_KG_ALIAS) return "Personal Space"
  return kg.name?.trim() || kg.alias
}

// A subscribed graph (someone else's, read-only) is addressed by handle and the
// caller can't write to it. Drives the Memories tab's read-only affordances.
export function isSubscribedGraph(kg: AccessibleKnowledgeGraph): boolean {
  return !kg.isMain && !kg.owned && !kg.canWrite
}

// Permanently delete the caller's OWN knowledge graph for an app — purges that
// graph's memories/content + grants, leaving the app itself and every other
// user's KG intact. The backend derives the kg_id from the verified caller, so a
// user can only ever delete their own graph.
export async function deleteAccessibleKnowledgeGraph(
  appID: string
): Promise<{ ok: true } | Error> {
  try {
    const response = await fetchWithDittoHeaders(
      () => `/api/v5/knowledge-graphs/${encodeURIComponent(appID)}`,
      { method: "DELETE" }
    )
    if (!response.ok) {
      return parseDittoErrorResponse(response, await response.text())
    }
    return { ok: true }
  } catch (error) {
    console.error("Error deleting knowledge graph:", error)
    return error instanceof Error ? error : new Error("Unknown error occurred")
  }
}
