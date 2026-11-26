import { z } from "zod"
import { fetchDittoAPIOrThrow } from "@/lib/fetchDittoAPI"
import { resolveShareURL } from "@/lib/apiBase"
import { hasErrorStatus } from "@/types/errors"

/** Visibility of a published share. "" on legacy shares means public. */
export type ShareVisibility = "public" | "friends" | "shared"

export const AgentArtifactShareStateSchema = z.object({
  artifactId: z.string().optional().default(""),
  agentId: z.string().optional().default(""),
  shareId: z.string().optional().default(""),
  published: z.boolean(),
  visibility: z.string().optional().default(""),
  publicUrl: z.string().optional().default(""),
  username: z.string().optional().default(""),
  handle: z.string().optional().default(""),
  ownerType: z.enum(["user", "company", "ditto"]).optional().default("user"),
  ownerId: z.string().optional().default(""),
  ownerName: z.string().optional().default(""),
  kgId: z.string().optional().default(""),
  canonicalHandle: z.string().optional().default(""),
  customHandle: z.string().optional().default(""),
  canManagePublicHandle: z.boolean().optional().default(false),
  title: z.string().optional().default(""),
  contentType: z.string().optional().default(""),
  createdAt: z.string().optional().default(""),
  updatedAt: z.string().optional().default(""),
  publicCopyNotice: z.string().optional(),
})

export type AgentArtifactShareState = z.infer<
  typeof AgentArtifactShareStateSchema
>

export interface AgentArtifactShareInput {
  agentId: string
  artifactId: string
  kg?: string
}

const normalizeAgentId = (agentId: string) => agentId.trim() || "main"

const artifactSharePath = (input: AgentArtifactShareInput) => {
  const path = `/api/v5/agents/${encodeURIComponent(
    normalizeAgentId(input.agentId)
  )}/artifacts/${encodeURIComponent(input.artifactId)}/share`
  return input.kg ? `${path}?kg=${encodeURIComponent(input.kg)}` : path
}

const unpublishedArtifactShare = (
  input: AgentArtifactShareInput
): AgentArtifactShareState => ({
  artifactId: input.artifactId,
  agentId: normalizeAgentId(input.agentId),
  shareId: "",
  published: false,
  visibility: "",
  publicUrl: "",
  username: "",
  handle: "",
  ownerType: "user",
  ownerId: "",
  ownerName: "",
  kgId: input.kg ?? "",
  canonicalHandle: "",
  customHandle: "",
  canManagePublicHandle: false,
  title: "",
  contentType: "",
  createdAt: "",
  updatedAt: "",
})

const normalizeShareState = (
  state: AgentArtifactShareState
): AgentArtifactShareState => ({
  ...state,
  handle: state.handle?.trim() || state.username?.trim() || "",
  publicUrl: state.published
    ? resolveShareURL(state.publicUrl, state.shareId)
    : "",
})

export async function getAgentArtifactShareState(
  input: AgentArtifactShareInput
) {
  try {
    const state = await fetchDittoAPIOrThrow(
      artifactSharePath(input),
      AgentArtifactShareStateSchema
    )
    return normalizeShareState(state)
  } catch (error) {
    if (hasErrorStatus(error, 404)) return unpublishedArtifactShare(input)
    throw error
  }
}

export async function publishAgentArtifactShare(
  input: AgentArtifactShareInput,
  options: { visibility?: ShareVisibility; handle?: string } = {}
) {
  const state = await fetchDittoAPIOrThrow(
    artifactSharePath(input),
    AgentArtifactShareStateSchema,
    {
      method: "PUT",
      ...(options.visibility || options.handle ? { body: options } : {}),
    }
  )
  return normalizeShareState(state)
}

export function unpublishAgentArtifactShare(input: AgentArtifactShareInput) {
  return fetchDittoAPIOrThrow(artifactSharePath(input), z.void(), {
    method: "DELETE",
  })
}
