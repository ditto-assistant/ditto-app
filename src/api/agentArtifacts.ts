import { z } from "zod"
import { fetchDittoAPIOrThrow } from "@/lib/fetchDittoAPI"

export const AgentArtifactSchema = z.object({
  id: z.string(),
  userId: z.string().optional().default(""),
  agentId: z.string(),
  path: z.string(),
  title: z.string(),
  artifactType: z.string(),
  fileType: z.string(),
  contentType: z.string(),
  content: z.string().optional().default(""),
  downloadURL: z.string().optional().default(""),
  storageKey: z.string().optional().default(""),
  fileID: z.string().optional().default(""),
  originalFilename: z.string().optional().default(""),
  sourcePairID: z.string().optional().default(""),
  sourceUserContentID: z.number().optional(),
  messageRole: z.string().optional().default(""),
  contentIndex: z.number().optional().nullable(),
  metadata: z.record(z.string(), z.unknown()).optional(),
  revision: z.number(),
  editable: z.boolean(),
  sizeBytes: z.number(),
  totalLines: z.number(),
  createdAt: z.string().optional().default(""),
  updatedAt: z.string().optional().default(""),
})

export const AgentArtifactListResultSchema = z.object({
  artifacts: z.array(AgentArtifactSchema),
  limit: z.number(),
  total: z.number(),
  truncated: z.boolean(),
  hint: z.string().optional().default(""),
})

export const AgentArtifactReadResultSchema = z.object({
  artifact: AgentArtifactSchema,
  startLine: z.number(),
  endLine: z.number(),
  totalLines: z.number(),
  totalBytes: z.number(),
  revision: z.number(),
  truncated: z.boolean(),
  logicalLineWrapping: z.boolean(),
  maxDisplayLineBytes: z.number(),
  content: z.string(),
  hint: z.string().optional().default(""),
})

export type AgentArtifact = z.infer<typeof AgentArtifactSchema>
export type AgentArtifactListResult = z.infer<
  typeof AgentArtifactListResultSchema
>

export interface CreateAgentArtifactInput {
  agentId: string
  path: string
  title?: string
  content: string
  metadata?: Record<string, unknown>
}

export interface UpdateAgentArtifactContentInput {
  agentId: string
  artifactId: string
  content: string
  title?: string
  baseRevision: number
  silent?: boolean
}

export interface RenameAgentArtifactInput {
  agentId: string
  artifactId: string
  path: string
  title?: string
  baseRevision: number
  silent?: boolean
}

const normalizeAgentId = (agentId: string) => agentId.trim() || "main"

const artifactsPath = (agentId: string) =>
  `/api/v5/agents/${encodeURIComponent(normalizeAgentId(agentId))}/artifacts`

const artifactPath = (agentId: string, artifactId: string) =>
  `${artifactsPath(agentId)}/${encodeURIComponent(artifactId)}`

export function createAgentArtifact(input: CreateAgentArtifactInput) {
  return fetchDittoAPIOrThrow(
    () => artifactsPath(input.agentId),
    AgentArtifactSchema,
    {
      method: "POST",
      body: {
        path: input.path,
        title: input.title ?? "",
        content: input.content,
        metadata: input.metadata ?? {},
      },
    }
  )
}

export function updateAgentArtifactContent(
  input: UpdateAgentArtifactContentInput
) {
  return fetchDittoAPIOrThrow(
    () => artifactPath(input.agentId, input.artifactId),
    AgentArtifactSchema,
    {
      method: "PATCH",
      body: {
        title: input.title ?? "",
        content: input.content,
        baseRevision: input.baseRevision,
      },
    }
  )
}

export function renameAgentArtifact(input: RenameAgentArtifactInput) {
  return fetchDittoAPIOrThrow(
    () => artifactPath(input.agentId, input.artifactId),
    AgentArtifactSchema,
    {
      method: "PATCH",
      body: {
        path: input.path,
        title: input.title ?? "",
        baseRevision: input.baseRevision,
      },
    }
  )
}

export function deleteAgentArtifact(agentId: string, artifactId: string) {
  return fetchDittoAPIOrThrow(
    () => artifactPath(agentId, artifactId),
    z.void(),
    {
      method: "DELETE",
    }
  )
}
