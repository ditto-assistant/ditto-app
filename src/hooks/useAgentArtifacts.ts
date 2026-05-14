import {
  createMutation,
  type InfiniteData,
  type QueryClient,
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
import {
  type AgentArtifactShareInput,
  type AgentArtifactShareState,
  getAgentArtifactShareState,
  publishAgentArtifactShare,
  unpublishAgentArtifactShare,
} from "@/api/artifactShares"
import { useAuth } from "@/hooks/useAuth"
import { useDittoQuery } from "@/lib/useDittoQuery"
import {
  type AgentArtifact,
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
  share: (agentId: string, artifactId: string | null, userId?: string) =>
    ["agent-artifact-share", agentId, artifactId, userId ?? ""] as const,
}

const normalizedAgentId = (agentId: string) => agentId.trim() || "main"

const agentArtifactDetailQueryKey = (
  agentId: string,
  artifactId: string,
  userId: string | undefined
) => [...agentArtifactKeys.detail(agentId, artifactId), userId] as const

const countMarkdownLines = (content: string) => {
  if (content.trim() === "") return 0
  return content.replace(/\r\n/g, "\n").split("\n").length
}

const countContentBytes = (content: string) =>
  new TextEncoder().encode(content).length

const artifactWithContentStats = (
  artifact: AgentArtifact,
  content: string
): AgentArtifact => ({
  ...artifact,
  totalLines: countMarkdownLines(content),
  sizeBytes: countContentBytes(content),
})

const readResultFromArtifact = (
  artifact: AgentArtifact,
  content = artifact.content
): AgentArtifactReadResult => ({
  artifact,
  startLine: content ? 1 : 0,
  endLine: artifact.totalLines,
  totalLines: artifact.totalLines,
  totalBytes: artifact.sizeBytes,
  revision: artifact.revision,
  truncated: false,
  logicalLineWrapping: false,
  maxDisplayLineBytes: 0,
  content,
  hint: "",
})

const replaceArtifactInPage = (
  page: AgentArtifactListResult,
  artifact: AgentArtifact
) => {
  let changed = false
  const items = page.items.map((item) => {
    if (item.id !== artifact.id) return item
    changed = true
    return { ...item, ...artifact }
  })
  return changed ? { ...page, items } : page
}

const updateArtifactListCaches = (
  queryClient: QueryClient,
  artifact: AgentArtifact
) => {
  queryClient.setQueriesData<
    AgentArtifactListResult | InfiniteData<AgentArtifactListResult>
  >(
    { queryKey: agentArtifactKeys.list(artifact.agentId), exact: false },
    (current) => {
      if (!current) return current
      if ("pages" in current) {
        return {
          ...current,
          pages: current.pages.map((page) =>
            replaceArtifactInPage(page, artifact)
          ),
        }
      }
      return replaceArtifactInPage(current, artifact)
    }
  )
}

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
    staleTime: 5 * 60 * 1000, // 5 min — content only changes via mutations which update cache directly
  })
}

export function useCreateAgentArtifact() {
  const queryClient = useQueryClient()
  const { user: authUser } = useAuth()

  return createMutation(() => ({
    mutationFn: (input: CreateAgentArtifactInput) => createAgentArtifact(input),
    onSuccess: (artifact) => {
      queryClient.setQueryData(
        agentArtifactDetailQueryKey(
          artifact.agentId,
          artifact.id,
          authUser()?.uid
        ),
        readResultFromArtifact(artifact)
      )
      queryClient.invalidateQueries({
        queryKey: agentArtifactKeys.list(artifact.agentId),
      })
    },
    onError: (error) => {
      console.error("Failed to create artifact:", error)
      toast.error("Failed to create artifact")
    },
  }))
}

export function useUpdateAgentArtifactContent() {
  const queryClient = useQueryClient()
  const { user: authUser } = useAuth()

  return createMutation(() => ({
    mutationFn: (input: UpdateAgentArtifactContentInput) =>
      updateAgentArtifactContent(input),
    onSuccess: (artifact, input) => {
      const artifactForContent = artifactWithContentStats(
        artifact,
        input.content
      )

      if (input.silent) {
        queryClient.setQueryData<AgentArtifactReadResult>(
          agentArtifactDetailQueryKey(
            artifactForContent.agentId,
            artifactForContent.id,
            authUser()?.uid
          ),
          (current) =>
            current
              ? {
                  ...current,
                  artifact: { ...current.artifact, ...artifactForContent },
                  content: input.content,
                  revision: artifactForContent.revision,
                  totalBytes: artifactForContent.sizeBytes,
                  totalLines: artifactForContent.totalLines,
                }
              : readResultFromArtifact(artifactForContent, input.content)
        )
        updateArtifactListCaches(queryClient, artifactForContent)
        return
      }

      queryClient.setQueryData<AgentArtifactReadResult>(
        agentArtifactDetailQueryKey(
          artifactForContent.agentId,
          artifactForContent.id,
          authUser()?.uid
        ),
        (current) =>
          current
            ? {
                ...current,
                artifact: { ...current.artifact, ...artifactForContent },
                content: input.content,
                revision: artifactForContent.revision,
                totalBytes: artifactForContent.sizeBytes,
                totalLines: artifactForContent.totalLines,
              }
            : readResultFromArtifact(artifactForContent, input.content)
      )
      updateArtifactListCaches(queryClient, artifactForContent)
      queryClient.invalidateQueries({
        queryKey: agentArtifactKeys.list(artifactForContent.agentId),
      })
      queryClient.invalidateQueries({
        queryKey: agentArtifactKeys.detail(
          artifactForContent.agentId,
          artifactForContent.id
        ),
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
  const { user: authUser } = useAuth()

  return createMutation(() => ({
    mutationFn: (input: RenameAgentArtifactInput) => renameAgentArtifact(input),
    onSuccess: (artifact, input) => {
      if (input.silent) {
        queryClient.setQueryData<AgentArtifactReadResult>(
          agentArtifactDetailQueryKey(
            artifact.agentId,
            artifact.id,
            authUser()?.uid
          ),
          (current) =>
            current
              ? {
                  ...current,
                  artifact: { ...current.artifact, ...artifact },
                  revision: artifact.revision,
                  totalBytes: artifact.sizeBytes,
                  totalLines: artifact.totalLines,
                }
              : readResultFromArtifact(artifact)
        )
        updateArtifactListCaches(queryClient, artifact)
        return
      }

      queryClient.setQueryData<AgentArtifactReadResult>(
        agentArtifactDetailQueryKey(
          artifact.agentId,
          artifact.id,
          authUser()?.uid
        ),
        (current) =>
          current
            ? {
                ...current,
                artifact: { ...current.artifact, ...artifact },
                revision: artifact.revision,
                totalBytes: artifact.sizeBytes,
                totalLines: artifact.totalLines,
              }
            : readResultFromArtifact(artifact)
      )
      updateArtifactListCaches(queryClient, artifact)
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

export function useAgentArtifactShare(
  agentId: Accessor<string>,
  artifactId: Accessor<string | null>,
  enabled: Accessor<boolean> = () => true
) {
  const { user: authUser } = useAuth()

  return useQuery<AgentArtifactShareState, Error>(() => {
    const normalized = normalizedAgentId(agentId())
    const currentArtifactId = artifactId()
    const userId = authUser()?.uid

    return {
      queryKey: agentArtifactKeys.share(normalized, currentArtifactId, userId),
      queryFn: () =>
        getAgentArtifactShareState({
          agentId: normalized,
          artifactId: currentArtifactId ?? "",
        }),
      enabled: !!userId && !!currentArtifactId && enabled(),
      staleTime: 10 * 1000,
      retry: false,
    }
  })
}

export function usePublishAgentArtifactShare() {
  const queryClient = useQueryClient()
  const { user: authUser } = useAuth()

  return createMutation(() => ({
    mutationFn: (input: AgentArtifactShareInput) =>
      publishAgentArtifactShare(input),
    onSuccess: (share, input) => {
      queryClient.setQueryData(
        agentArtifactKeys.share(
          normalizedAgentId(input.agentId),
          input.artifactId,
          authUser()?.uid
        ),
        share
      )
    },
  }))
}

export function useUnpublishAgentArtifactShare() {
  const queryClient = useQueryClient()
  const { user: authUser } = useAuth()

  return createMutation(() => ({
    mutationFn: (input: AgentArtifactShareInput) =>
      unpublishAgentArtifactShare(input),
    onSuccess: (_, input) => {
      queryClient.setQueryData<AgentArtifactShareState>(
        agentArtifactKeys.share(
          normalizedAgentId(input.agentId),
          input.artifactId,
          authUser()?.uid
        ),
        {
          artifactId: input.artifactId,
          agentId: normalizedAgentId(input.agentId),
          shareId: "",
          published: false,
          publicUrl: "",
          username: "",
          handle: "",
          title: "",
          contentType: "",
          createdAt: "",
          updatedAt: "",
        }
      )
    },
  }))
}
