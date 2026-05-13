import { z } from "zod"
import { fetchDittoAPIOrThrow } from "@/lib/fetchDittoAPI"
import { hasErrorStatus } from "@/types/errors"

export const AgentArtifactShareStateSchema = z.object({
  artifactId: z.string().optional().default(""),
  agentId: z.string().optional().default(""),
  shareId: z.string().optional().default(""),
  published: z.boolean(),
  publicUrl: z.string().optional().default(""),
  username: z.string().optional().default(""),
  title: z.string().optional().default(""),
  contentType: z.string().optional().default(""),
  createdAt: z.string().optional().default(""),
  updatedAt: z.string().optional().default(""),
})

export type AgentArtifactShareState = z.infer<
  typeof AgentArtifactShareStateSchema
>

export interface AgentArtifactShareInput {
  agentId: string
  artifactId: string
}

const normalizeAgentId = (agentId: string) => agentId.trim() || "main"

const artifactSharePath = (input: AgentArtifactShareInput) =>
  `/api/v5/agents/${encodeURIComponent(
    normalizeAgentId(input.agentId)
  )}/artifacts/${encodeURIComponent(input.artifactId)}/share`

const unpublishedArtifactShare = (
  input: AgentArtifactShareInput
): AgentArtifactShareState => ({
  artifactId: input.artifactId,
  agentId: normalizeAgentId(input.agentId),
  shareId: "",
  published: false,
  publicUrl: "",
  username: "",
  title: "",
  contentType: "",
  createdAt: "",
  updatedAt: "",
})

export async function getAgentArtifactShareState(
  input: AgentArtifactShareInput
) {
  try {
    return await fetchDittoAPIOrThrow(
      artifactSharePath(input),
      AgentArtifactShareStateSchema
    )
  } catch (error) {
    if (hasErrorStatus(error, 404)) return unpublishedArtifactShare(input)
    throw error
  }
}

export function publishAgentArtifactShare(input: AgentArtifactShareInput) {
  return fetchDittoAPIOrThrow(
    artifactSharePath(input),
    AgentArtifactShareStateSchema,
    { method: "PUT" }
  )
}

export function unpublishAgentArtifactShare(input: AgentArtifactShareInput) {
  return fetchDittoAPIOrThrow(artifactSharePath(input), z.void(), {
    method: "DELETE",
  })
}
