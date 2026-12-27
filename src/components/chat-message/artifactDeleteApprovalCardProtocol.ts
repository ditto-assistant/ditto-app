import { z } from "zod"

/**
 * ArtifactDeleteProposalSchema mirrors the backend artifactDeleteProposal
 * emitted by the in-chat `artifacts` tool for operation=delete
 * (pkg/api/v2/chatv2-artifacts-delete.go). The tool only RESOLVES the artifact;
 * this card removes it when the user clicks Delete
 * (DELETE /api/v5/agents/{agentId}/artifacts/{artifactId}). That is the
 * user-approval gate: nothing is removed without that click.
 */
const ArtifactDeleteSpecSchema = z.object({
  agentId: z.string(),
  artifactId: z.string(),
  // The backend always emits kg (""=the user's main workspace), but tolerate
  // its absence so an older backend still renders a working card.
  kg: z.string().nullable().optional(),
  path: z.string(),
  title: z.string().optional(),
  fileType: z.string().optional(),
  artifactType: z.string().optional(),
  sourceToolCallId: z.string().optional(),
  revision: z.number().nullable().optional(),
  sizeBytes: z.number().nullable().optional(),
})

export const ArtifactDeleteProposalSchema = z.object({
  kind: z.literal("artifact_delete_proposal"),
  status: z.string(),
  message: z.string().default(""),
  spec: ArtifactDeleteSpecSchema,
})

export type ArtifactDeleteProposal = z.infer<
  typeof ArtifactDeleteProposalSchema
>

export function parseArtifactDeleteProposal(
  value: unknown
): ArtifactDeleteProposal | null {
  const result = ArtifactDeleteProposalSchema.safeParse(value)
  return result.success ? result.data : null
}
