import { createMutation, useQueryClient } from "@tanstack/solid-query"
import type { Accessor } from "solid-js"
import { toast } from "sonner-solid"
import {
  createAgentArtifact,
  type CreateAgentArtifactInput,
  deleteAgentArtifact,
  renameAgentArtifact,
  type RenameAgentArtifactInput,
  updateAgentArtifactContent,
  type UpdateAgentArtifactContentInput,
} from "@/api/agentArtifacts"
import { useDittoQuery } from "@/lib/useDittoQuery"
import {
  type AgentArtifactListResult,
  AgentArtifactListResultSchema,
  AgentArtifactReadResultSchema,
} from "@/api/agentArtifacts"

export const agentArtifactKeys = {
  list: (agentId: string) => ["agent-artifacts", agentId] as const,
  detail: (agentId: string, artifactId: string | null) =>
    ["agent-artifact", agentId, artifactId] as const,
}

const normalizedAgentId = (agentId: string) => agentId.trim() || "main"

export function useAgentArtifacts(agentId: Accessor<string>) {
  return useDittoQuery({
    get queryKey() {
      return agentArtifactKeys.list(normalizedAgentId(agentId()))
    },
    url: () =>
      `/api/v5/agents/${encodeURIComponent(
        normalizedAgentId(agentId())
      )}/artifacts?maxItems=100`,
    schema: AgentArtifactListResultSchema,
    staleTime: 30 * 1000,
  })
}

export function useAgentArtifactRead(
  agentId: Accessor<string>,
  artifactId: Accessor<string | null>,
  enabled: Accessor<boolean>
) {
  return useDittoQuery({
    get queryKey() {
      return agentArtifactKeys.detail(
        normalizedAgentId(agentId()),
        artifactId()
      )
    },
    url: () =>
      `/api/v5/agents/${encodeURIComponent(
        normalizedAgentId(agentId())
      )}/artifacts/${encodeURIComponent(artifactId() ?? "")}?startLine=1&endLine=400`,
    schema: AgentArtifactReadResultSchema,
    enabled: () => enabled() && !!artifactId(),
    staleTime: 15 * 1000,
  })
}

export function useCreateAgentArtifact() {
  const queryClient = useQueryClient()

  return createMutation(() => ({
    mutationFn: (input: CreateAgentArtifactInput) => createAgentArtifact(input),
    onSuccess: (artifact) => {
      queryClient.setQueriesData<AgentArtifactListResult>(
        { queryKey: agentArtifactKeys.list(artifact.agentId) },
        (current) => {
          if (!current) return current
          const alreadyPresent = current.artifacts.some(
            (item) => item.id === artifact.id
          )
          const artifacts = current.artifacts.filter(
            (item) => item.id !== artifact.id
          )
          return {
            ...current,
            artifacts: [artifact, ...artifacts],
            total: alreadyPresent ? current.total : current.total + 1,
          }
        }
      )
      queryClient.invalidateQueries({
        queryKey: agentArtifactKeys.list(artifact.agentId),
      })
      toast.success("Artifact created")
    },
    onError: (error) => {
      console.error("Failed to create artifact:", error)
      toast.error("Failed to create artifact")
    },
  }))
}

export function useUpdateAgentArtifactContent() {
  const queryClient = useQueryClient()

  return createMutation(() => ({
    mutationFn: (input: UpdateAgentArtifactContentInput) =>
      updateAgentArtifactContent(input),
    onSuccess: (artifact, input) => {
      queryClient.invalidateQueries({
        queryKey: agentArtifactKeys.list(artifact.agentId),
      })
      queryClient.invalidateQueries({
        queryKey: agentArtifactKeys.detail(artifact.agentId, artifact.id),
      })
      if (!input.silent) {
        toast.success("Artifact saved")
      }
    },
    onError: (error) => {
      console.error("Failed to save artifact:", error)
      toast.error("Failed to save artifact")
    },
  }))
}

export function useRenameAgentArtifact() {
  const queryClient = useQueryClient()

  return createMutation(() => ({
    mutationFn: (input: RenameAgentArtifactInput) => renameAgentArtifact(input),
    onSuccess: (artifact, input) => {
      queryClient.invalidateQueries({
        queryKey: agentArtifactKeys.list(artifact.agentId),
      })
      queryClient.invalidateQueries({
        queryKey: agentArtifactKeys.detail(artifact.agentId, artifact.id),
      })
      if (!input.silent) {
        toast.success("Artifact renamed")
      }
    },
    onError: (error) => {
      console.error("Failed to rename artifact:", error)
      toast.error("Failed to rename artifact")
    },
  }))
}

export function useDeleteAgentArtifact() {
  const queryClient = useQueryClient()

  return createMutation(() => ({
    mutationFn: (input: { agentId: string; artifactId: string }) =>
      deleteAgentArtifact(input.agentId, input.artifactId),
    onSuccess: (_, input) => {
      queryClient.invalidateQueries({
        queryKey: agentArtifactKeys.list(normalizedAgentId(input.agentId)),
      })
      queryClient.invalidateQueries({
        queryKey: agentArtifactKeys.detail(
          normalizedAgentId(input.agentId),
          input.artifactId
        ),
      })
      toast.success("Artifact deleted")
    },
    onError: (error) => {
      console.error("Failed to delete artifact:", error)
      toast.error("Failed to delete artifact")
    },
  }))
}
