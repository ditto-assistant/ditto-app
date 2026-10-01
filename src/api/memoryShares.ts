import { z } from "zod"
import {
  type AgentArtifactShareState,
  AgentArtifactShareStateSchema,
} from "@/api/artifactShares"
import { resolveShareURL } from "@/lib/apiBase"
import { fetchDittoAPIOrThrow } from "@/lib/fetchDittoAPI"

/**
 * Creates or reuses the memory link for one of the caller's chat turns.
 *
 * A turn with no live link gets an owner-only one (visibility "shared", no
 * grants): copying a link never publishes a turn. An existing link is returned
 * unchanged, so the URL and whatever access the owner already chose are kept.
 */
export async function ensureConversationMemoryShare(
  pairID: string
): Promise<AgentArtifactShareState> {
  const state = await fetchDittoAPIOrThrow(
    (userID) =>
      `/api/v5/users/${userID}/conversations/${encodeURIComponent(pairID)}/share`,
    AgentArtifactShareStateSchema,
    { method: "PUT" }
  )
  return {
    ...state,
    publicUrl: resolveShareURL(state.publicUrl, state.shareId),
  }
}

const PublicMemoryShareSchema = z.object({
  share_id: z.string(),
  title: z.string().optional().default(""),
  content_type: z.string().optional().default(""),
  artifact: z
    .object({
      artifact: z
        .object({
          title: z.string().optional().default(""),
          artifactType: z.string().optional().default(""),
        })
        .optional(),
    })
    .optional(),
})

export interface MemoryShareSummary {
  shareId: string
  title: string
}

/**
 * Reads a memory link as the signed-in user sees it. Throws (404/401) when the
 * link is unknown, revoked or not visible to them, and resolves to null when it
 * is visible but is not a memory (a shared document, say).
 */
export async function getMemoryShare(
  shareId: string
): Promise<MemoryShareSummary | null> {
  const share = await fetchDittoAPIOrThrow(
    `/api/v4/shares/${encodeURIComponent(shareId)}`,
    PublicMemoryShareSchema
  )
  const artifact = share.artifact?.artifact
  if (
    share.content_type !== "agent_artifact" ||
    artifact?.artifactType !== "memory"
  )
    return null
  return { shareId: share.share_id, title: artifact.title || share.title }
}
