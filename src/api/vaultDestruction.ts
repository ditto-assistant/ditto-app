import type { User } from "firebase/auth"
import { AccessibleKnowledgeGraphsResponseSchema } from "./accessibleKnowledgeGraphs"
import { GraphEncryptionSchema } from "./memoryEncryption"
import { fetchDittoAPI } from "@/lib/fetchDittoAPI"
import type { Result } from "@/types/common"

/** Read-only UX check. The server still checks all dependencies under its keyring lock. */
export async function vaultHasEncryptedMemories(
  user: User,
  signal?: AbortSignal
): Promise<Result<boolean>> {
  const options = { user, signal, cache: "no-store" as const }
  const list = await fetchDittoAPI(
    "/api/v5/knowledge-graphs",
    AccessibleKnowledgeGraphsResponseSchema,
    options
  )
  if (list.err) return { err: list.err }
  const owned = list.ok.knowledgeGraphs.filter(
    (graph) => graph.mode === "personal" && graph.role === "owner"
  )
  if (!owned.some((graph) => graph.isMain || graph.alias === "main")) {
    return {
      err: new Error("Cannot verify the vault's personal Space dependency"),
    }
  }
  // Main first: the usual restriction needs only one graph read. Also check other
  // owned Memories; switching the active Memory must never bypass this explanation.
  owned.sort(
    (a, b) =>
      Number(b.isMain || b.alias === "main") -
      Number(a.isMain || a.alias === "main")
  )
  for (const graph of owned) {
    const result = await fetchDittoAPI(
      `/api/v5/graphs/${encodeURIComponent(graph.kgID)}/encryption`,
      GraphEncryptionSchema,
      options
    )
    if (result.err) return { err: result.err }
    if (result.ok.enrolled) return { ok: true }
  }
  return { ok: false }
}
