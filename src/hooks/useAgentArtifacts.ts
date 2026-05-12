import {
  createMutation,
  useInfiniteQuery,
  useQuery,
  useQueryClient,
} from "@tanstack/solid-query"
import type { Accessor } from "solid-js"
import { toast } from "sonner-solid"
import {
  createAgentArtifact,
  type CreateAgentArtifactInput,
  deleteAgentArtifact,
  type ListAgentArtifactsOptions,
  listAgentArtifactsPage,
  renameAgentArtifact,
  type RenameAgentArtifactInput,
  updateAgentArtifactContent,
  type UpdateAgentArtifactContentInput,
} from "@/api/agentArtifacts"
import { useAuth } from "@/hooks/useAuth"
import { useDittoQuery } from "@/lib/useDittoQuery"
import {
  type AgentArtifactListResult,
  type AgentArtifactReadResult,
  AgentArtifactReadResultSchema,
} from "@/api/agentArtifacts"

export const agentArtifactKeys = {
  list: (agentId: string) => ["agent-artifacts", agentId] as const,
  infiniteList: (
    agentId: string,
    userId: string | undefined,
    filters: AgentArtifactListFilters,
    pageSize: number
  ) =>
    [
      "agent-artifacts",
      agentId,
      "infinite",
      userId ?? "",
      filters.artifactType ?? "",
      filters.fileType ?? "",
      filters.contentType ?? "",
      filters.path ?? "",
      pageSize,
    ] as const,
  detail: (agentId: string, artifactId: string | null) =>
    ["agent-artifact", agentId, artifactId] as const,
}

const normalizedAgentId = (agentId: string) => agentId.trim() || "main"

export type AgentArtifactListFilters = Pick<
  ListAgentArtifactsOptions,
  "artifactType" | "fileType" | "contentType" | "path"
>

export function useAgentArtifacts(
  agentId: Accessor<string>,
  filters: Accessor<AgentArtifactListFilters> = () => ({}),
  pageSize: Accessor<number> = () => 10
) {
  const { user: authUser } = useAuth()

  return useQuery<AgentArtifactListResult, Error>(() => {
    const normalized = normalizedAgentId(agentId())
    const userId = authUser()?.uid
    const currentFilters = filters()
    const currentPageSize = pageSize()

    return {
      queryKey: [
        ...agentArtifactKeys.list(normalized),
        userId,
        currentFilters.artifactType ?? "",
        currentFilters.fileType ?? "",
        currentFilters.contentType ?? "",
        currentFilters.path ?? "",
        currentPageSize,
      ],
      queryFn: () =>
        listAgentArtifactsPage(normalized, {
          ...currentFilters,
          page: 1,
          pageSize: currentPageSize,
        }),
      enabled: !!userId,
      staleTime: 30 * 1000,
    }
  })
}

export function useAgentArtifactsInfinite(
  agentId: Accessor<string>,
  filters: Accessor<AgentArtifactListFilters> = () => ({}),
  pageSize: Accessor<number> = () => 10,
  options: { enabled?: Accessor<boolean> } = {}
) {
  const { user: authUser } = useAuth()

  return useInfiniteQuery<AgentArtifactListResult, Error>(() => {
    const normalized = normalizedAgentId(agentId())
    const userId = authUser()?.uid
    const currentFilters = filters()
    const currentPageSize = pageSize()

    return {
      queryKey: agentArtifactKeys.infiniteList(
        normalized,
        userId,
        currentFilters,
        currentPageSize
      ),
      queryFn: async ({ pageParam = 1 }) =>
        listAgentArtifactsPage(normalized, {
          ...currentFilters,
          page: Number(pageParam) || 1,
          pageSize: currentPageSize,
        }),
      initialPageParam: 1,
      getNextPageParam: (
        lastPage: AgentArtifactListResult,
        allPages: AgentArtifactListResult[]
      ) => {
        if (lastPage.nextPage && lastPage.nextPage > lastPage.page) {
          return lastPage.nextPage
        }

        const loadedCount = allPages.reduce(
          (count, page) => count + page.items.length,
          0
        )
        if (lastPage.items.length > 0 && loadedCount < lastPage.total) {
          return lastPage.page + 1
        }
        return undefined
      },
      enabled: !!userId && (options.enabled?.() ?? true),
      staleTime: 30 * 1000,
      refetchOnWindowFocus: false,
    }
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
      )}/artifacts/${encodeURIComponent(artifactId() ?? "")}`,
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
      if (input.silent) {
        queryClient.setQueryData<AgentArtifactReadResult>(
          agentArtifactKeys.detail(artifact.agentId, artifact.id),
          (current) =>
            current
              ? {
                  ...current,
                  artifact: { ...current.artifact, ...artifact },
                  content: input.content,
                  revision: artifact.revision,
                  totalBytes: artifact.sizeBytes,
                  totalLines: artifact.totalLines,
                }
              : current
        )
        return
      }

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
    onError: (error, input) => {
      console.error("Failed to save artifact:", error)
      if (!input.silent) {
        toast.error("Failed to save artifact")
      }
    },
  }))
}

export function useRenameAgentArtifact() {
  const queryClient = useQueryClient()

  return createMutation(() => ({
    mutationFn: (input: RenameAgentArtifactInput) => renameAgentArtifact(input),
    onSuccess: (artifact, input) => {
      if (input.silent) {
        queryClient.setQueryData<AgentArtifactReadResult>(
          agentArtifactKeys.detail(artifact.agentId, artifact.id),
          (current) =>
            current
              ? {
                  ...current,
                  artifact: { ...current.artifact, ...artifact },
                  revision: artifact.revision,
                  totalBytes: artifact.sizeBytes,
                  totalLines: artifact.totalLines,
                }
              : current
        )
        return
      }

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
    onError: (error, input) => {
      console.error("Failed to rename artifact:", error)
      if (!input.silent) {
        toast.error("Failed to rename artifact")
      }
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
