import { changeRetainedFile } from "@/api/spaceRetention"
import { countLines } from "@/lib/countLines"
import { FILE_GONE, isFileGone } from "@/lib/goneFile"
import { onceShown } from "@/lib/onceShown"
import { optimisticMutate } from "@/lib/optimisticMutate"
import {
  type InfiniteData,
  type QueryClient,
  useInfiniteQuery,
  useMutation,
  useQuery,
  useQueryClient,
} from "@tanstack/solid-query"
import type { Accessor } from "solid-js"
import { isConnectionError, notifyError } from "@/lib/errors"
import { forgetStoredWorkbook } from "@/components/workbook/workbookDrafts"
import { forgetRecentFile } from "@/lib/recentFiles"
import { toast } from "@/lib/toast"
import {
  type AgentProject,
  createAgentArtifact,
  type CreateAgentArtifactInput,
  deleteAgentArtifact,
  type ListAgentArtifactsOptions,
  listAgentArtifactsPage,
  listAgentProjectsPage,
  readAgentArtifact,
  readAgentArtifactDetail,
  renameAgentArtifact,
  type RenameAgentArtifactInput,
  smartNameAgentArtifact,
  updateAgentArtifactContent,
  type UpdateAgentArtifactContentInput,
} from "@/api/agentArtifacts"
import {
  parseSpaceAppIdFromKg,
  uploadSpaceAudioArtifact,
} from "@/api/spaceMediaIngest"
import {
  type AgentArtifactShareInput,
  type AgentArtifactShareState,
  getAgentArtifactShareState,
  publishAgentArtifactShare,
  type ShareVisibility,
  unpublishAgentArtifactShare,
} from "@/api/artifactShares"
import {
  grantShareAccess,
  listShareAccess,
  revokeShareAccess,
  type ShareAccessGrant,
} from "@/api/shareAccess"
import { useAuth } from "@/hooks/useAuth"
import { useActiveGraphKgID } from "@/hooks/useActiveGraph"
import { msg, useT } from "@/i18n"
import { getErrorCode, hasErrorStatus } from "@/types/errors"
import {
  type AgentArtifact,
  type AgentArtifactListResult,
  type AgentArtifactReadResult,
  AgentArtifactReadResultSchema,
  listAgentArtifactMentions,
  listRecentArtifactsPage,
  listRecentProjectsPage,
  type MentionArtifact,
  type RecentArtifact,
} from "@/api/agentArtifacts"

export const ALL_AGENT_ARTIFACTS_ID = "__all_agent_artifacts__"

function resolvedArtifactMutationKG(
  explicitKG: string | undefined,
  activeKG: string | undefined
): string {
  const kg = explicitKG ?? activeKG
  if (kg === undefined) throw new Error("Workspace scope is not resolved")
  return kg
}

export const agentArtifactKeys = {
  list: (agentId: string) => ["agent-artifacts", agentId] as const,
  infiniteList: (
    agentId: string,
    userId: string | undefined,
    filters: AgentArtifactListFilters,
    pageSize: number,
    scopeKey = ""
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
      filters.surface ?? "",
      filters.project ? "project" : "",
      filters.compact ? "compact" : "",
      filters.kind ?? "",
      filters.q ?? "",
      pageSize,
      scopeKey,
    ] as const,
  detail: (agentId: string, artifactId: string | null) =>
    ["agent-artifact", agentId, artifactId] as const,
  share: (
    agentId: string,
    artifactId: string | null,
    userId?: string,
    scopeKey = ""
  ) =>
    [
      "agent-artifact-share",
      agentId,
      artifactId,
      userId ?? "",
      scopeKey,
    ] as const,
  shareAccess: (shareId: string, userId?: string) =>
    ["share-access", shareId, userId ?? ""] as const,
}

const normalizedAgentId = (agentId: string) => agentId.trim() || "main"

const normalizeAllAgentIds = (agentIds: readonly string[]) => {
  const ids = new Set<string>()
  ids.add("main")
  for (const agentId of agentIds) ids.add(normalizedAgentId(agentId))
  return [...ids].sort((a, b) => a.localeCompare(b))
}

const artifactTimestamp = (artifact: AgentArtifact) =>
  Date.parse(artifact.updatedAt || artifact.createdAt || "") || 0

export const mergeAgentArtifactListPages = (
  pages: AgentArtifactListResult[],
  page: number,
  pageSize: number
): AgentArtifactListResult => {
  const itemsByKey = new Map<string, AgentArtifact>()

  for (const listPage of pages) {
    for (const artifact of listPage.items) {
      itemsByKey.set(`${artifact.agentId}:${artifact.id}`, artifact)
    }
  }

  const items = [...itemsByKey.values()].sort((a, b) => {
    const timeDiff = artifactTimestamp(b) - artifactTimestamp(a)
    if (timeDiff !== 0) return timeDiff
    return `${a.agentId}:${a.id}`.localeCompare(`${b.agentId}:${b.id}`)
  })

  const nextPage = pages.some(
    (listPage) => listPage.nextPage && listPage.nextPage > listPage.page
  )
    ? page + 1
    : undefined

  return {
    items,
    page,
    ...(nextPage ? { nextPage } : {}),
    pageSize,
    total: pages.reduce((total, listPage) => total + listPage.total, 0),
  }
}

const artifactPageItemKey = (item: AgentArtifact) =>
  `${normalizedAgentId(item.agentId)}:${item.id}`

/**
 * Next-page resolver for the infinite artifacts query, with a hard termination
 * guarantee: paging continues ONLY while the most recent page introduced at
 * least one new `agentId:id` artifact. Because the set of artifact ids is
 * finite, this can never loop — even when the backend reports a stale
 * `nextPage`/`total` or returns an empty/repeated page (e.g. an over-counted
 * total in all-agents mode, where one agent's count exceeds the rows actually
 * returnable at a given offset). Returns the 1-based next page, or `undefined`
 * to stop.
 */
export const getAgentArtifactsNextPageParam = (
  lastPage: AgentArtifactListResult,
  allPages: AgentArtifactListResult[]
): number | undefined => {
  // Forward-progress guard. If the last fetched page added no artifact we
  // hadn't already loaded (empty page, or every row a duplicate), there is
  // nothing more to fetch — stop regardless of what nextPage/total claim.
  const seen = new Set<string>()
  for (let i = 0; i < allPages.length - 1; i++) {
    for (const item of allPages[i].items) seen.add(artifactPageItemKey(item))
  }
  const addedNew = lastPage.items.some(
    (item) => !seen.has(artifactPageItemKey(item))
  )
  if (!addedNew) return undefined

  // The page made progress: honor an explicit backend nextPage, otherwise keep
  // paging while fewer rows are loaded than the reported total.
  if (lastPage.nextPage && lastPage.nextPage > lastPage.page) {
    return lastPage.nextPage
  }
  const loadedCount = allPages.reduce(
    (count, page) => count + page.items.length,
    0
  )
  if (loadedCount < lastPage.total) {
    return lastPage.page + 1
  }
  return undefined
}

export const agentArtifactDetailQueryKey = (
  agentId: string,
  artifactId: string,
  userId: string | undefined,
  scopeKey: string
) =>
  [...agentArtifactKeys.detail(agentId, artifactId), userId, scopeKey] as const

const countContentBytes = (content: string) =>
  new TextEncoder().encode(content).length

const artifactWithContentStats = (
  artifact: AgentArtifact,
  content: string
): AgentArtifact => ({
  ...artifact,
  totalLines: countLines(content),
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

const hydrateArtifactFromReadResult = (
  result: AgentArtifactReadResult
): AgentArtifactReadResult => {
  const artifact = {
    ...result.artifact,
    totalLines: result.totalLines,
    sizeBytes: result.totalBytes,
    revision: result.revision,
  }
  return { ...result, artifact }
}

export const newestArtifactReadResult = (
  previous: AgentArtifactReadResult | undefined,
  next: AgentArtifactReadResult
): AgentArtifactReadResult =>
  previous && previous.revision > next.revision ? previous : next

const replaceArtifactInPage = (
  page: AgentArtifactListResult,
  artifact: AgentArtifact
) => {
  let changed = false
  const items = page.items.map((item) => {
    if (
      item.id !== artifact.id ||
      normalizedAgentId(item.agentId) !== normalizedAgentId(artifact.agentId)
    ) {
      return item
    }
    if (item.revision > artifact.revision) return item
    changed = true
    return { ...item, ...artifact }
  })
  return changed ? { ...page, items } : page
}

const removeArtifactFromPage = (
  page: AgentArtifactListResult,
  artifactId: string,
  agentId?: string
) => {
  const normalized = agentId ? normalizedAgentId(agentId) : ""
  const items = page.items.filter((item) => {
    if (item.id !== artifactId) return true
    if (!normalized) return false
    return normalizedAgentId(item.agentId) !== normalized
  })
  const removedCount = page.items.length - items.length
  if (removedCount === 0) return page
  return { ...page, items, total: Math.max(0, page.total - removedCount) }
}

interface ArtifactListScope {
  uid: string
  kg: string
}

const artifactListMatchesScope = (
  key: readonly unknown[],
  scope: ArtifactListScope
): boolean => {
  if (key[0] !== "agent-artifacts") return false
  if (key[1] === "recent") return key[2] === scope.uid && key[3] === scope.kg
  if (key[1] === "mentions") return key[3] === scope.uid && key[4] === scope.kg
  if (key[2] === "infinite") {
    const encodedScope = key.at(-1)
    return (
      key[3] === scope.uid &&
      typeof encodedScope === "string" &&
      (encodedScope === scope.kg || encodedScope.endsWith(`::${scope.kg}`))
    )
  }
  return key.length > 3 && key[2] === scope.uid && key.at(-1) === scope.kg
}

const updateArtifactListCaches = (
  queryClient: QueryClient,
  artifact: AgentArtifact,
  scope?: ArtifactListScope
) => {
  const updated = (current: unknown) => {
    // Not every cache entry under this prefix is a list page — the @mention
    // catalog is a bare array — and dereferencing a non-page as one throws
    // here. That surfaced as a file open or a save FAILING after the server
    // write had already succeeded.
    if (!current || typeof current !== "object" || Array.isArray(current))
      return current
    if ("pages" in current) {
      const list = current as InfiniteData<AgentArtifactListResult>
      const pages = list.pages.map((page) =>
        replaceArtifactInPage(page, artifact)
      )
      return pages.some((page, index) => page !== list.pages[index])
        ? { ...list, pages }
        : current
    }
    if (!("items" in current)) return current
    return replaceArtifactInPage(current as AgentArtifactListResult, artifact)
  }
  const lists = queryClient.getQueryCache().findAll({
    queryKey: ["agent-artifacts"],
    ...(scope
      ? {
          predicate: (query) => artifactListMatchesScope(query.queryKey, scope),
        }
      : {}),
  })
  for (const list of lists) {
    const { data, dataUpdatedAt, isInvalidated } = list.state
    const next = updated(data)
    if (next === data) continue
    // One row was refreshed, not the list. Writing data marks the whole list
    // as just loaded, and a list that still lacks a new file would then not be
    // fetched again when it is next shown.
    queryClient.setQueryData(list.queryKey, next, { updatedAt: dataUpdatedAt })
    if (isInvalidated) list.invalidate()
  }
}

export const acknowledgeAgentArtifactSave = (
  queryClient: QueryClient,
  artifact: AgentArtifact,
  userId: string | undefined,
  kg: string,
  content?: string,
  listScope?: ArtifactListScope
): AgentArtifact => {
  const acknowledged =
    content === undefined
      ? artifact
      : artifactWithContentStats(artifact, content)
  queryClient.setQueryData<AgentArtifactReadResult>(
    agentArtifactDetailQueryKey(
      acknowledged.agentId,
      acknowledged.id,
      userId,
      kg
    ),
    (current) => {
      if (current && current.revision > acknowledged.revision) return current
      return current
        ? {
            ...current,
            artifact: { ...current.artifact, ...acknowledged },
            ...(content === undefined ? {} : { content }),
            revision: acknowledged.revision,
            totalBytes: acknowledged.sizeBytes,
            totalLines: acknowledged.totalLines,
          }
        : readResultFromArtifact(acknowledged, content)
    }
  )
  updateArtifactListCaches(queryClient, acknowledged, listScope)
  return acknowledged
}

const removeArtifactFromListCaches = (
  queryClient: QueryClient,
  agentId: string,
  artifactId: string
) => {
  queryClient.setQueriesData<
    AgentArtifactListResult | InfiniteData<AgentArtifactListResult>
  >({ queryKey: ["agent-artifacts"], exact: false }, (current) => {
    if (!current) return current
    // Same shape guard as updateArtifactListCaches above.
    if (Array.isArray(current)) return current
    if (!("pages" in current)) {
      if (!("items" in current)) return current
      return removeArtifactFromPage(current, artifactId, agentId)
    }

    let removedCount = 0
    const pages = current.pages.map((page) => {
      const items = page.items.filter((item) => {
        if (item.id !== artifactId) return true
        return normalizedAgentId(item.agentId) !== normalizedAgentId(agentId)
      })
      removedCount += page.items.length - items.length
      return items.length === page.items.length ? page : { ...page, items }
    })

    if (removedCount === 0) return current

    return {
      ...current,
      pages: pages.map((page) => ({
        ...page,
        total: Math.max(0, page.total - removedCount),
      })),
    }
  })
}

/** Loads the lists again after one offered a file that is gone. */
export const rereadArtifactLists = (queryClient: QueryClient): void =>
  onceShown(() => {
    void queryClient.invalidateQueries({ queryKey: ["agent-artifacts"] })
  })

export type AgentArtifactListFilters = Pick<
  ListAgentArtifactsOptions,
  | "artifactType"
  | "fileType"
  | "contentType"
  | "path"
  | "surface"
  | "project"
  | "compact"
  | "kind"
  | "q"
>

export function useAgentArtifacts(
  agentId: Accessor<string>,
  filters: Accessor<AgentArtifactListFilters> = () => ({}),
  pageSize: Accessor<number> = () => 10
) {
  const { user: authUser } = useAuth()
  const activeKgID = useActiveGraphKgID()

  return useQuery<AgentArtifactListResult, Error>(() => {
    const normalized = normalizedAgentId(agentId())
    const userId = authUser()?.uid
    const currentFilters = filters()
    const currentPageSize = pageSize()
    const kg = activeKgID()

    return {
      queryKey: [
        ...agentArtifactKeys.list(normalized),
        userId,
        currentFilters.artifactType ?? "",
        currentFilters.fileType ?? "",
        currentFilters.contentType ?? "",
        currentFilters.path ?? "",
        currentFilters.surface ?? "",
        currentFilters.project ? "project" : "",
        currentPageSize,
        kg,
      ],
      queryFn: () =>
        listAgentArtifactsPage(normalized, {
          ...currentFilters,
          page: 1,
          pageSize: currentPageSize,
          kg,
        }),
      enabled: !!userId && kg !== undefined,
      staleTime: 30 * 1000,
    }
  })
}

export function useAgentArtifactsInfinite(
  agentId: Accessor<string>,
  filters: Accessor<AgentArtifactListFilters> = () => ({}),
  pageSize: Accessor<number> = () => 10,
  options: {
    enabled?: Accessor<boolean>
    allAgentIds?: Accessor<readonly string[]>
    staleTime?: number
  } = {}
) {
  const { user: authUser } = useAuth()
  const activeKgID = useActiveGraphKgID()

  return useInfiniteQuery<AgentArtifactListResult, Error>(() => {
    const normalized = normalizedAgentId(agentId())
    const userId = authUser()?.uid
    const currentFilters = filters()
    const currentPageSize = pageSize()
    const kg = activeKgID()
    const isAllAgents = normalized === ALL_AGENT_ARTIFACTS_ID
    const currentAllAgentIds = normalizeAllAgentIds(
      options.allAgentIds?.() ?? []
    )

    return {
      queryKey: agentArtifactKeys.infiniteList(
        normalized,
        userId,
        currentFilters,
        currentPageSize,
        `${isAllAgents ? currentAllAgentIds.join("|") : ""}::${kg}`
      ),
      queryFn: async ({ pageParam = 1 }) => {
        const page = Number(pageParam) || 1
        if (isAllAgents) {
          const pages = await Promise.all(
            currentAllAgentIds.map((currentAgentId) =>
              listAgentArtifactsPage(currentAgentId, {
                ...currentFilters,
                page,
                pageSize: currentPageSize,
                kg,
              })
            )
          )
          return mergeAgentArtifactListPages(pages, page, currentPageSize)
        }

        return listAgentArtifactsPage(normalized, {
          ...currentFilters,
          page,
          pageSize: currentPageSize,
          kg,
        })
      },
      initialPageParam: 1,
      getNextPageParam: getAgentArtifactsNextPageParam,
      enabled:
        !!userId &&
        kg !== undefined &&
        (options.enabled?.() ?? true) &&
        (!isAllAgents || currentAllAgentIds.length > 0),
      staleTime: options.staleTime ?? 30 * 1000,
      refetchOnWindowFocus: false,
    }
  })
}

/**
 * The composer's @mention catalog for one agent.
 *
 * Replaces draining that agent's ENTIRE artifact corpus page by page to
 * fuzzy-match four fields in the browser. One request, narrow rows, and the
 * fuzzy match still runs client-side over what it holds — which is what keeps
 * typing responsive.
 */
export function useAgentMentionArtifacts(
  agentId: Accessor<string>,
  options: {
    enabled?: Accessor<boolean>
    limit?: Accessor<number>
    /**
     * The term the user is typing. Sent to the server so a file older than the
     * newest `limit` rows is still mentionable — without it the catalog is a
     * hard window over the most recently updated files and anything behind it
     * simply cannot be found.
     */
    query?: Accessor<string>
  } = {}
) {
  const { user: authUser } = useAuth()
  const activeKgID = useActiveGraphKgID()

  return useQuery<MentionArtifact[], Error>(() => {
    const normalized = normalizedAgentId(agentId())
    const userId = authUser()?.uid
    const kg = activeKgID()
    const limit = options.limit?.() ?? 200
    const query = options.query?.().trim() ?? ""
    return {
      // Under the "agent-artifacts" prefix so a create/rename/delete
      // refreshes the mention catalog too.
      queryKey: [
        "agent-artifacts",
        "mentions",
        normalized,
        userId ?? "",
        kg,
        limit,
        query,
      ],
      queryFn: async () => {
        const result = await listAgentArtifactMentions(normalized, {
          limit,
          q: query || undefined,
          kg: kg || undefined,
          expectedUserID: userId,
        })
        return result.items
      },
      enabled: !!userId && kg !== undefined && (options.enabled?.() ?? true),
      staleTime: 30 * 1000,
    }
  })
}

export type AgentProjectWithAgent = AgentProject & { agentId: string }

/**
 * One cross-agent page, adapted to the shape every existing consumer reads.
 *
 * The recents endpoint returns a narrow projection — no content, and no
 * metadata, because a materialized artifact embeds its whole parsed document
 * there. `projectDir` is the one metadata key consumers need, so it is lifted
 * back in.
 *
 * CRITICAL: only fields the server actually sent may be set. Filling a
 * "neutral" value for an absent field is not neutral — `artifactMatchesSource`
 * classifies a row as shared-with-Ditto on
 * `typeof artifact.sourceUserContentID === "number"`, so an invented `0` made
 * EVERY row match, emptying the Generated filter and flooding Shared. The
 * server omits that field (`omitempty`), and so must this adapter.
 */
export function recentArtifactToAgentArtifact(
  row: RecentArtifact
): AgentArtifact {
  const artifact: Partial<AgentArtifact> = {
    id: row.id,
    agentId: row.agentId,
    path: row.path,
    title: row.title,
    artifactType: row.artifactType,
    fileType: row.fileType,
    contentType: row.contentType,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
    revision: row.revision,
    sizeBytes: row.sizeBytes,
    totalLines: row.totalLines,
    editable: row.editable,
    metadata: row.projectDir ? { projectDir: row.projectDir } : {},
  }
  // Each of these is meaningful by its ABSENCE somewhere in the UI, so set it
  // only when the server sent it.
  if (row.userId) artifact.userId = row.userId
  if (row.kgId) artifact.kgId = row.kgId
  if (row.originalFilename) artifact.originalFilename = row.originalFilename
  if (row.downloadURL) artifact.downloadURL = row.downloadURL
  if (row.previewURL) artifact.previewURL = row.previewURL
  if (row.fileURL) artifact.fileURL = row.fileURL
  if (row.storageKey) artifact.storageKey = row.storageKey
  if (row.fileId) artifact.fileID = row.fileId
  if (row.jobID) artifact.jobID = row.jobID
  if (row.bookmark) {
    artifact.sourcePairID = row.bookmark.sourcePairID
    artifact.metadata = {
      conversationId: row.bookmark.conversationID,
      bookmarkReply: row.bookmark.reply,
    }
  }
  return artifact as AgentArtifact
}

/**
 * The agent-agnostic Files feed: ONE keyset-paginated request whose cost does
 * not grow with the number of agents.
 *
 * Replaces `useAgentArtifactsInfinite(ALL_AGENT_ARTIFACTS_ID, …)`, which issued
 * one request per agent PER PAGE across ~1000 agents and merged them here.
 * Production saw bursts of ~730 requests inside 3-4 seconds, saturating the
 * browser's per-host connection pool and delaying everything else in flight.
 *
 * `q` is sent to the server. The old path downloaded the corpus and filtered in
 * the browser, which is why search felt like it needed every file first.
 */
export function useRecentArtifactsInfinite(
  options: {
    enabled?: Accessor<boolean>
    pageSize?: Accessor<number>
    query?: Accessor<string>
    /**
     * "image" | "audio" | "doc" | "bookmark" — applied in SQL, never after
     * the page is cut. "doc" mirrors artifactMatchesCategory's default branch.
     */
    kind?: Accessor<"image" | "audio" | "doc" | "bookmark" | undefined>
    /** true = project files only, false = loose files only, undefined = both. */
    project?: Accessor<boolean | undefined>
    includeConnectorThreads?: Accessor<boolean>
  } = {}
) {
  const { user: authUser } = useAuth()
  const activeKgID = useActiveGraphKgID()

  return useInfiniteQuery<AgentArtifactListResult, Error>(() => {
    const userId = authUser()?.uid
    const kg = activeKgID()
    const limit = options.pageSize?.() ?? 100
    const query = options.query?.() ?? ""
    const kind = options.kind?.()
    const project = options.project?.()
    const includeConnectors = options.includeConnectorThreads?.() ?? true

    return {
      // Nested under the "agent-artifacts" prefix ON PURPOSE: every mutation
      // in this file invalidates that prefix, so a create/rename/save/delete
      // refreshes the Files grid. A sibling top-level key was invalidated by
      // nothing and left the grid stale behind a 30s staleTime with
      // refetchOnWindowFocus disabled.
      queryKey: [
        "agent-artifacts",
        "recent",
        userId ?? "",
        kg,
        limit,
        query,
        kind ?? "",
        project === undefined ? "" : String(project),
        includeConnectors,
      ],
      queryFn: async ({ pageParam }) => {
        const cursor = typeof pageParam === "string" ? pageParam : ""
        const page = await listRecentArtifactsPage({
          cursor: cursor || undefined,
          limit,
          q: query || undefined,
          kind,
          project,
          kg: kg || undefined,
          includeConnectorThreads: includeConnectors,
        })
        // Adapted into the page shape consumers already destructure. `total` is
        // deliberately absent server-side (a cross-agent COUNT costs more than
        // the page), so report what we have rather than inventing a number.
        return {
          items: page.items.map(recentArtifactToAgentArtifact),
          page: 1,
          pageSize: limit,
          total: page.items.length,
          nextCursor: page.nextCursor,
          hasMore: page.hasMore,
        } as AgentArtifactListResult & {
          nextCursor: string
          hasMore: boolean
        }
      },
      initialPageParam: "",
      getNextPageParam: (lastPage: unknown) => {
        const page = lastPage as { nextCursor?: string; hasMore?: boolean }
        return page?.hasMore && page.nextCursor ? page.nextCursor : undefined
      },
      enabled: !!userId && kg !== undefined && (options.enabled?.() ?? true),
      staleTime: 30 * 1000,
      refetchOnWindowFocus: false,
    }
  })
}

/**
 * The bookmarked messages of every chat, newest first. With `enabled` off it
 * still reads what another screen has loaded.
 */
export function useBookmarkedMessages(enabled?: Accessor<boolean>) {
  return useRecentArtifactsInfinite({ kind: () => "bookmark", enabled })
}

/**
 * Every project across every agent, in one request.
 *
 * The per-agent projects endpoint exists precisely so the Projects grid does
 * not page through file artifacts — but the grid is agent-agnostic, so it was
 * still calling that endpoint once per agent.
 */
export function useRecentProjects(
  options: { enabled?: Accessor<boolean> } = {}
) {
  const { user: authUser } = useAuth()
  const activeKgID = useActiveGraphKgID()

  return useQuery<AgentProjectWithAgent[], Error>(() => {
    const userId = authUser()?.uid
    const kg = activeKgID()
    return {
      // Under the "agent-projects" prefix for the same reason.
      queryKey: ["agent-projects", "recent", userId ?? "", kg],
      queryFn: async () => {
        const result = await listRecentProjectsPage(kg || undefined)
        return result.projects as AgentProjectWithAgent[]
      },
      enabled: !!userId && kg !== undefined && (options.enabled?.() ?? true),
      // Same stale-empty seed rationale as useAgentProjects: the V2 Files
      // provider stays mounted above surface routing, so a re-keying observer
      // must never expose `data: undefined` and suspend the shell.
      initialData: EMPTY_AGENT_PROJECTS,
      initialDataUpdatedAt: 0,
      staleTime: 30 * 1000,
    }
  })
}

const EMPTY_AGENT_PROJECTS: AgentProjectWithAgent[] = []

/**
 * Lists aggregated DittoCode projects (one row per project) for an agent, or
 * across all agents. Unlike the artifacts infinite query, this issues at most
 * one request per agent (projects are returned un-paginated and few in number),
 * so the Projects view no longer pages through hundreds of file artifacts.
 */
export function useAgentProjects(
  agentId: Accessor<string>,
  options: {
    enabled?: Accessor<boolean>
    allAgentIds?: Accessor<readonly string[]>
  } = {}
) {
  const { user: authUser } = useAuth()
  const activeKgID = useActiveGraphKgID()

  return useQuery<AgentProjectWithAgent[], Error>(() => {
    const normalized = normalizedAgentId(agentId())
    const userId = authUser()?.uid
    const kg = activeKgID()
    const isAllAgents = normalized === ALL_AGENT_ARTIFACTS_ID
    const allAgentIds = normalizeAllAgentIds(options.allAgentIds?.() ?? [])

    return {
      queryKey: [
        "agent-projects",
        normalized,
        userId ?? "",
        isAllAgents ? allAgentIds.join("|") : "",
        kg,
      ],
      queryFn: async () => {
        const withAgent = (agent: string) =>
          listAgentProjectsPage(agent, kg).then((result) =>
            result.projects.map((project) => ({ ...project, agentId: agent }))
          )
        if (isAllAgents) {
          const pages = await Promise.all(allAgentIds.map(withAgent))
          return pages.flat()
        }
        return withAgent(normalized)
      },
      enabled:
        !!userId &&
        kg !== undefined &&
        (options.enabled?.() ?? true) &&
        (!isAllAgents || allAgentIds.length > 0),
      // The V2 Files provider stays mounted above surface routing. Seed every
      // key with stale empty data so a disabled or re-keying observer can never
      // expose `data: undefined` and suspend the app-wide shell. Marking the
      // seed as old still lets an enabled Projects surface fetch immediately.
      initialData: EMPTY_AGENT_PROJECTS,
      initialDataUpdatedAt: 0,
      staleTime: 30 * 1000,
    }
  })
}

/**
 * Cheap existence probe for an artifact: reads a single line and maps a
 * not-found response to `false` instead of an error. Used by
 * ArtifactDeleteApprovalCard to self-heal to its terminal state on chat reload
 * — the card can't tell "already deleted" from "not yet deleted" without it.
 * Any other failure (offline, 5xx) surfaces as a query error so the caller can
 * keep showing the pending state rather than claiming the artifact is gone.
 */
export function useAgentArtifactExists(
  agentId: Accessor<string>,
  artifactId: Accessor<string | null>,
  enabled: Accessor<boolean>,
  kg: Accessor<string | undefined> = () => undefined
) {
  const { user: authUser } = useAuth()
  const activeKgID = useActiveGraphKgID()

  return useQuery<boolean, Error>(() => {
    const normalized = normalizedAgentId(agentId())
    const currentArtifactId = artifactId()
    const userId = authUser()?.uid
    const scopedKg = kg() ?? activeKgID()

    return {
      queryKey: [
        ...agentArtifactKeys.detail(normalized, currentArtifactId),
        userId ?? "",
        scopedKg ?? "",
        "exists",
      ],
      queryFn: async () => {
        if (!currentArtifactId) throw new Error("Missing artifact id")
        try {
          await readAgentArtifact(normalized, currentArtifactId, {
            kg: scopedKg,
            startLine: 1,
            endLine: 1,
            maxLines: 1,
          })
          return true
        } catch (error) {
          if (hasErrorStatus(error, 404)) return false
          throw error
        }
      },
      enabled:
        !!userId && scopedKg !== undefined && enabled() && !!currentArtifactId,
      staleTime: 0,
      retry: false,
    }
  })
}

/** Bounded metadata/attachment read for inline file mentions. Never fetch a full document. */
export function useAgentArtifactPreview(
  agentId: Accessor<string>,
  artifactId: Accessor<string>
) {
  const { user: authUser } = useAuth()
  const activeKgID = useActiveGraphKgID()
  return useQuery<AgentArtifactReadResult, Error>(() => ({
    queryKey: [
      ...agentArtifactDetailQueryKey(
        normalizedAgentId(agentId()),
        artifactId(),
        authUser()?.uid,
        activeKgID() ?? ""
      ),
      "mention-preview",
    ],
    queryFn: () =>
      readAgentArtifact(normalizedAgentId(agentId()), artifactId(), {
        kg: activeKgID(),
        startLine: 1,
        endLine: 1,
        maxLines: 1,
      }),
    enabled: !!authUser()?.uid && activeKgID() !== undefined && !!artifactId(),
    staleTime: 60_000,
    retry: false,
  }))
}

export function useAgentArtifactRead(
  agentId: Accessor<string>,
  artifactId: Accessor<string | null>,
  enabled: Accessor<boolean>,
  options: {
    allAgentIds?: Accessor<readonly string[]>
  } = {}
) {
  const { user: authUser } = useAuth()
  const queryClient = useQueryClient()
  const activeKgID = useActiveGraphKgID()

  return useQuery<AgentArtifactReadResult, Error>(() => {
    const normalized = normalizedAgentId(agentId())
    const currentArtifactId = artifactId()
    const userId = authUser()?.uid
    const kg = activeKgID()
    const isAllAgents = normalized === ALL_AGENT_ARTIFACTS_ID
    const candidateAgentIds = isAllAgents
      ? normalizeAllAgentIds(options.allAgentIds?.() ?? [])
      : [normalized]

    return {
      queryKey: isAllAgents
        ? [
            ...agentArtifactKeys.detail(normalized, currentArtifactId),
            userId,
            candidateAgentIds.join("|"),
            kg,
          ]
        : agentArtifactDetailQueryKey(
            normalized,
            currentArtifactId ?? "",
            userId,
            kg ?? ""
          ),
      queryFn: async () => {
        if (!currentArtifactId) {
          throw new Error("Missing artifact id")
        }

        const rememberRead = (result: AgentArtifactReadResult) => {
          const hydrated = hydrateArtifactFromReadResult(result)
          updateArtifactListCaches(queryClient, hydrated.artifact)
          queryClient.setQueryData(
            agentArtifactDetailQueryKey(
              hydrated.artifact.agentId,
              hydrated.artifact.id,
              userId,
              kg ?? ""
            ),
            hydrated
          )
          return hydrated
        }

        if (!isAllAgents) {
          return rememberRead(
            await readAgentArtifactDetail(normalized, currentArtifactId, kg)
          )
        }

        let lastError: unknown
        for (const candidateAgentId of candidateAgentIds) {
          try {
            return rememberRead(
              await readAgentArtifactDetail(
                candidateAgentId,
                currentArtifactId,
                kg
              )
            )
          } catch (error) {
            lastError = error
          }
        }
        throw lastError instanceof Error
          ? lastError
          : new Error("Artifact not found")
      },
      enabled:
        !!userId &&
        kg !== undefined &&
        enabled() &&
        !!currentArtifactId &&
        (!isAllAgents || candidateAgentIds.length > 0),
      staleTime: 0,
      refetchOnMount: "always" as const,
      structuralSharing: (previous: unknown, next: unknown) =>
        newestArtifactReadResult(
          previous === undefined
            ? undefined
            : AgentArtifactReadResultSchema.parse(previous),
          AgentArtifactReadResultSchema.parse(next)
        ),
    }
  })
}

/** `failOffline` works as it does for saving the content. */
export function useCreateAgentArtifact(
  options: { failOffline?: boolean } = {}
) {
  const t = useT()
  const queryClient = useQueryClient()
  const { user: authUser } = useAuth()
  const activeKgID = useActiveGraphKgID()
  const principals = new WeakMap<
    object,
    {
      user: NonNullable<ReturnType<typeof authUser>>
      kg: string
    }
  >()

  return useMutation(() => ({
    networkMode: options.failOffline ? "always" : "online",
    mutationFn: (
      input: CreateAgentArtifactInput & { suppressErrorToast?: boolean }
    ) => {
      const principal = principals.get(input)
      if (!principal || authUser()?.uid !== principal.user.uid)
        throw new Error("The account changed before the file could be created")
      const { suppressErrorToast: _suppressErrorToast, ...data } = input
      return createAgentArtifact(
        { ...data, kg: principal.kg },
        { user: principal.user }
      )
    },
    onMutate: (input) => {
      const user = authUser()
      if (!user) throw new Error("Sign in to create a file")
      const context = {
        user,
        kg: resolvedArtifactMutationKG(input.kg, activeKgID()),
      }
      principals.set(input, context)
      return context
    },
    onSuccess: (artifact, input) => {
      const context = principals.get(input)
      if (!context || authUser()?.uid !== context.user.uid) return
      const kg = context.kg
      queryClient.setQueryData(
        agentArtifactDetailQueryKey(
          artifact.agentId,
          artifact.id,
          context.user.uid,
          kg
        ),
        readResultFromArtifact(artifact)
      )
      queryClient.invalidateQueries({
        queryKey: ["agent-artifacts"],
        predicate: (query) =>
          artifactListMatchesScope(query.queryKey, {
            uid: context.user.uid,
            kg,
          }),
      })
    },
    onError: (
      error,
      input: CreateAgentArtifactInput & { suppressErrorToast?: boolean }
    ) => {
      const context = principals.get(input)
      console.error("Failed to create artifact:", error)
      if (context && authUser()?.uid !== context.user.uid) return
      if (!input.suppressErrorToast)
        toast.error(t(msg("Failed to create file")))
    },
  }))
}

export function useUploadSpaceAudioArtifact() {
  const t = useT()
  const queryClient = useQueryClient()
  const { user: authUser } = useAuth()
  const activeKgID = useActiveGraphKgID()
  const principals = new WeakMap<
    object,
    {
      user: NonNullable<ReturnType<typeof authUser>>
      kg: string
    }
  >()

  return useMutation(() => ({
    mutationFn: (input: {
      agentId?: string
      kg?: string
      file: File
      title?: string
      path?: string
      ingestToGraph?: boolean
      keepBoth?: boolean
      signal?: AbortSignal
      suppressErrorToast?: boolean
    }) => {
      const principal = principals.get(input)
      if (!principal || authUser()?.uid !== principal.user.uid)
        throw new Error(
          "The account changed before the audio file could be uploaded"
        )
      return uploadSpaceAudioArtifact(
        {
          agentId: input.agentId,
          kg: principal.kg,
          file: input.file,
          title: input.title,
          path: input.path,
          ingestToGraph: input.ingestToGraph,
          keepBoth: input.keepBoth,
        },
        { user: principal.user, signal: input.signal }
      )
    },
    onMutate: (input) => {
      const user = authUser()
      if (!user) throw new Error("Sign in to upload an audio file")
      const context = {
        user,
        kg: resolvedArtifactMutationKG(input.kg, activeKgID()),
      }
      principals.set(input, context)
      return context
    },
    onSuccess: (result, input) => {
      const context = principals.get(input)
      if (!context || authUser()?.uid !== context.user.uid) return
      const kg = context.kg
      const artifact = result.artifact
      queryClient.setQueryData(
        agentArtifactDetailQueryKey(
          artifact.agentId,
          artifact.id,
          context.user.uid,
          kg
        ),
        readResultFromArtifact(artifact)
      )
      queryClient.invalidateQueries({
        queryKey: ["agent-artifacts"],
        predicate: (query) =>
          artifactListMatchesScope(query.queryKey, {
            uid: context.user.uid,
            kg,
          }),
      })
      const appId = parseSpaceAppIdFromKg(kg)
      if (appId) {
        queryClient.invalidateQueries({
          queryKey: ["space-media-ingest-jobs", appId],
        })
      }
    },
    onError: (error, input: { suppressErrorToast?: boolean }) => {
      const context = principals.get(input)
      console.error("Failed to upload audio artifact:", error)
      if (context && authUser()?.uid !== context.user.uid) return
      if (!input.suppressErrorToast)
        toast.error(t(msg("Failed to upload audio file")))
    },
  }))
}

/**
 * Without a connection a save waits and is sent once it is back, also after the file was
 * left. A caller that shows its own failures passes `failOffline` to hear of it at once.
 */
export function useUpdateAgentArtifactContent(
  options: { failOffline?: boolean } = {}
) {
  const t = useT()
  const queryClient = useQueryClient()
  const { user: authUser } = useAuth()
  const activeKgID = useActiveGraphKgID()
  const principals = new WeakMap<
    object,
    {
      user: NonNullable<ReturnType<typeof authUser>>
      kg: string
    }
  >()

  return useMutation(() => ({
    networkMode: options.failOffline ? "always" : "online",
    // Scope writes to the active graph like reads, so saves in a
    // shared/subscribed graph resolve to the owner's artifact rows.
    mutationFn: (input: UpdateAgentArtifactContentInput) => {
      const principal = principals.get(input)
      if (!principal || authUser()?.uid !== principal.user.uid)
        throw new Error("The account changed before the file could be saved")
      return updateAgentArtifactContent(
        { ...input, kg: principal.kg },
        { user: principal.user }
      )
    },
    onMutate: (input) => {
      const user = authUser()
      if (!user) throw new Error("Sign in to save a file")
      const context = {
        user,
        kg: resolvedArtifactMutationKG(input.kg, activeKgID()),
      }
      principals.set(input, context)
      return context
    },
    onSuccess: (artifact, input) => {
      const context = principals.get(input)
      if (!context || authUser()?.uid !== context.user.uid) return
      const kg = context.kg
      const artifactForContent = acknowledgeAgentArtifactSave(
        queryClient,
        artifact,
        context.user.uid,
        kg,
        input.content,
        { uid: context.user.uid, kg }
      )

      if (input.silent || activeKgID() !== kg) {
        return
      }

      queryClient.invalidateQueries({
        queryKey: ["agent-artifacts"],
        predicate: (query) =>
          artifactListMatchesScope(query.queryKey, {
            uid: context.user.uid,
            kg,
          }),
      })
      queryClient.invalidateQueries({
        queryKey: agentArtifactDetailQueryKey(
          artifactForContent.agentId,
          artifactForContent.id,
          context.user.uid,
          kg
        ),
      })
      if (!input.silent) {
        toast.success(t(msg("File saved")))
      }
    },
    onError: (error, input) => {
      const context = principals.get(input)
      console.error("Failed to save artifact:", error)
      if (
        context &&
        (authUser()?.uid !== context.user.uid || activeKgID() !== context.kg)
      )
        return
      if (hasErrorStatus(error, 409)) {
        // Revision conflict: someone else saved a newer version. Silent
        // (autosave) callers surface their own conflict UI; manual saves get
        // a toast plus a detail refetch so the next save uses the fresh
        // revision. The editor keeps the local draft in both cases.
        if (!input.silent) {
          toast.error(t(msg("This file changed after your edit started")))
          queryClient.invalidateQueries({
            queryKey: ["agent-artifact"],
            predicate: (query) => query.queryKey[2] === input.artifactId,
          })
        }
        return
      }
      if (!input.silent) {
        toast.error(t(msg("Failed to save file")))
      }
    },
  }))
}

/**
 * A caller with its own dialog up passes `onFailure`; see the delete below.
 * `failOffline` works as it does for saving the content.
 * A file that is gone is always a toast: its row is about to leave the list,
 * so the caller closes its dialog.
 */
export function useRenameAgentArtifact(
  options: {
    onFailure?: (message: string) => void
    failOffline?: boolean
  } = {}
) {
  const t = useT()
  const queryClient = useQueryClient()
  const { user: authUser } = useAuth()
  const activeKgID = useActiveGraphKgID()

  const principals = new WeakMap<
    object,
    { kg: string; userId: string | undefined }
  >()
  return useMutation(() => ({
    networkMode: options.failOffline ? "always" : "online",
    mutationFn: (input: RenameAgentArtifactInput) =>
      renameAgentArtifact({
        ...input,
        kg:
          principals.get(input)?.kg ??
          resolvedArtifactMutationKG(input.kg, activeKgID()),
      }),
    onMutate: (input) => {
      principals.set(input, {
        kg: resolvedArtifactMutationKG(input.kg, activeKgID()),
        userId: authUser()?.uid,
      })
    },
    onSuccess: (artifact, input) => {
      const context = principals.get(input)
      if (!context || authUser()?.uid !== context.userId) return
      const kg =
        context?.kg ?? resolvedArtifactMutationKG(input.kg, activeKgID())
      acknowledgeAgentArtifactSave(queryClient, artifact, context.userId, kg)
      if (input.silent) {
        return
      }

      onceShown(() => {
        queryClient.invalidateQueries({ queryKey: ["agent-artifacts"] })
        queryClient.invalidateQueries({
          queryKey: agentArtifactKeys.detail(artifact.agentId, artifact.id),
        })
      })
      toast.success(t(msg("File renamed")))
    },
    onError: (error, input) => {
      console.error("Failed to rename artifact:", error)
      if (input.silent) return
      if (isFileGone(error)) {
        rereadArtifactLists(queryClient)
        toast.error(t(FILE_GONE))
        return
      }
      const failure = isConnectionError(error)
        ? t(
            msg(
              "Couldn't rename the file. Check your connection and try again."
            )
          )
        : t(msg("Failed to rename file"))
      if (!options.onFailure) {
        toast.error(failure)
        return
      }
      if (getErrorCode(error) === "artifact_path_taken") {
        options.onFailure(
          t(
            msg(
              "A file with this name already exists. Choose another name and try again."
            )
          )
        )
        return
      }
      options.onFailure(
        hasErrorStatus(error, 409)
          ? t(
              msg(
                "The file changed or that path is already taken. Refresh the Library or choose a different name."
              )
            )
          : failure
      )
    },
  }))
}

export function useSmartNameAgentArtifact() {
  const t = useT()
  const queryClient = useQueryClient()
  const { user: authUser } = useAuth()
  const activeKgID = useActiveGraphKgID()
  const principals = new WeakMap<
    object,
    { kg: string; userId: string | undefined }
  >()
  return useMutation(() => ({
    mutationFn: (input: { agentId: string; artifactId: string; kg?: string }) =>
      smartNameAgentArtifact({
        ...input,
        kg:
          principals.get(input)?.kg ??
          resolvedArtifactMutationKG(input.kg, activeKgID()),
      }),
    onMutate: (input) => {
      principals.set(input, {
        kg: resolvedArtifactMutationKG(input.kg, activeKgID()),
        userId: authUser()?.uid,
      })
    },
    onSuccess: (artifact, input) => {
      const context = principals.get(input)
      if (!context || authUser()?.uid !== context.userId) return
      acknowledgeAgentArtifactSave(
        queryClient,
        artifact,
        context?.userId,
        context?.kg ?? ""
      )
      onceShown(() => {
        queryClient.invalidateQueries({ queryKey: ["agent-artifacts"] })
        queryClient.invalidateQueries({
          queryKey: agentArtifactKeys.detail(artifact.agentId, artifact.id),
        })
      })
      toast.success(
        t(msg("File renamed to {{name}}"), { name: artifact.title })
      )
    },
    onError: (error) => {
      if (isFileGone(error)) {
        rereadArtifactLists(queryClient)
        toast.error(t(FILE_GONE))
        return
      }
      toast.error(
        hasErrorStatus(error, 409)
          ? t(msg("This file changed. Try Smart name again."))
          : t(msg("Could not name this file. Try again or rename it manually."))
      )
    },
  }))
}

/**
 * Toasts stay hidden while a dialog is open. A caller that keeps its own dialog
 * up during the delete passes `onFailure` to show the message there instead.
 * A file that is already gone counts as deleted.
 */
export function useDeleteAgentArtifact(
  options: { onFailure?: (message: string) => void } = {}
) {
  const t = useT()
  const { user: authUser } = useAuth()
  const queryClient = useQueryClient()
  const activeKgID = useActiveGraphKgID()

  type Removal = {
    agentId: string
    artifactId: string
    kg?: string
    retention?: { uid: string; revision: number }
    /** The artifact is a saved bookmark, so the messages don't call it a file. */
    bookmark?: boolean
    /** Whose list of opened files drops the file; set when the delete starts. */
    openedBy?: string
  }
  const mutation = useMutation(() => ({
    // The file leaves the lists at once, so a delete that waited for a
    // connection would look done.
    networkMode: "always" as const,
    mutationFn: async (input: Removal) => {
      try {
        if (input.retention)
          await changeRetainedFile(
            { kg: input.kg ?? "", uid: input.retention.uid },
            {
              agentId: input.agentId,
              id: input.artifactId,
              revision: input.retention.revision,
            },
            "trash"
          )
        else
          await deleteAgentArtifact(
            input.agentId,
            input.artifactId,
            resolvedArtifactMutationKG(input.kg, activeKgID())
          )
      } catch (error) {
        if (!isFileGone(error)) throw error
        return { alreadyGone: true }
      }
      return { alreadyGone: false }
    },
    onSuccess: ({ alreadyGone }, input) => {
      const agentId = normalizedAgentId(input.agentId)
      removeArtifactFromListCaches(queryClient, agentId, input.artifactId)
      if (input.openedBy) {
        forgetRecentFile(input.openedBy, input.kg ?? "", {
          agentId,
          id: input.artifactId,
        })
        void forgetStoredWorkbook(
          input.openedBy,
          input.kg ?? "",
          input.artifactId,
          { keepUnsaved: !!input.retention }
        )
      }
      queryClient.invalidateQueries({
        queryKey: ["agent-artifacts"],
      })
      queryClient.invalidateQueries({
        queryKey: agentArtifactKeys.detail(agentId, input.artifactId),
      })
      // In a Space it may be their access that went. Nothing was moved to Trash,
      // and the file is back in the list if they can still read it.
      if (alreadyGone && input.retention) {
        toast.info(t(FILE_GONE))
        return
      }
      toast.success(
        input.retention
          ? t(msg("Moved to Space Trash"))
          : input.bookmark
            ? t(msg("Bookmark removed"))
            : t(msg("File deleted"))
      )
    },
    onError: (error, input) => {
      console.error("Failed to delete artifact:", error)
      const message = input.bookmark
        ? isConnectionError(error)
          ? t(
              msg(
                "Couldn't remove the bookmark. Check your connection and try again."
              )
            )
          : t(msg("Couldn't remove the bookmark. Try again."))
        : hasErrorStatus(error, 409)
          ? input.retention
            ? t(msg("The file changed. Reopen it before moving it to Trash."))
            : t(msg("The file changed. Reopen it before deleting it."))
          : isConnectionError(error)
            ? t(
                msg(
                  "Couldn't delete the file. Check your connection and try again."
                )
              )
            : t(msg("Failed to delete file"))
      if (options.onFailure) options.onFailure(message)
      else toast.error(message)
    },
  }))
  return new Proxy(mutation, {
    get(target, property, receiver) {
      if (property !== "mutate") return Reflect.get(target, property, receiver)
      return async (input: Removal) => {
        const scopedInput = {
          ...input,
          kg: resolvedArtifactMutationKG(input.kg, activeKgID()),
          openedBy: authUser()?.uid,
        }
        const agentId = normalizedAgentId(input.agentId)
        await queryClient.cancelQueries({
          queryKey: ["agent-artifacts"],
        })
        await queryClient.cancelQueries({
          queryKey: agentArtifactKeys.detail(agentId, input.artifactId),
        })
        return optimisticMutate(
          () => {
            const agentId = normalizedAgentId(input.agentId)
            const previousLists = queryClient.getQueriesData<
              AgentArtifactListResult | InfiniteData<AgentArtifactListResult>
            >({
              queryKey: ["agent-artifacts"],
              exact: false,
            })
            const previousDetails =
              queryClient.getQueriesData<AgentArtifactReadResult>({
                queryKey: agentArtifactKeys.detail(agentId, input.artifactId),
                exact: false,
              })

            removeArtifactFromListCaches(queryClient, agentId, input.artifactId)
            queryClient.removeQueries({
              queryKey: agentArtifactKeys.detail(agentId, input.artifactId),
              exact: false,
            })

            return () => {
              for (const [key, data] of previousLists)
                queryClient.setQueryData(key, data)
              for (const [key, data] of previousDetails)
                queryClient.setQueryData(key, data)
            }
          },
          () => mutation.mutate(scopedInput)
        )
      }
    },
  })
}

export function useAgentArtifactShare(
  agentId: Accessor<string>,
  artifactId: Accessor<string | null>,
  enabled: Accessor<boolean> = () => true
) {
  const { user: authUser } = useAuth()
  const activeKgID = useActiveGraphKgID()

  return useQuery<AgentArtifactShareState, Error>(() => {
    const normalized = normalizedAgentId(agentId())
    const currentArtifactId = artifactId()
    const userId = authUser()?.uid
    const kg = activeKgID()

    return {
      queryKey: agentArtifactKeys.share(
        normalized,
        currentArtifactId,
        userId,
        kg
      ),
      queryFn: () =>
        getAgentArtifactShareState({
          agentId: normalized,
          artifactId: currentArtifactId ?? "",
          kg,
        }),
      enabled: !!userId && kg !== undefined && !!currentArtifactId && enabled(),
      staleTime: 10 * 1000,
      retry: false,
    }
  })
}

export function usePublishAgentArtifactShare() {
  const queryClient = useQueryClient()
  const { user: authUser } = useAuth()
  const activeKgID = useActiveGraphKgID()

  return useMutation(() => ({
    mutationFn: (
      input: AgentArtifactShareInput & {
        visibility?: ShareVisibility
        handle?: string
      }
    ) =>
      publishAgentArtifactShare(
        {
          ...input,
          kg: resolvedArtifactMutationKG(input.kg, activeKgID()),
        },
        { visibility: input.visibility, handle: input.handle }
      ),
    onSuccess: (share, input) => {
      const kg = resolvedArtifactMutationKG(input.kg, activeKgID())
      queryClient.setQueryData(
        agentArtifactKeys.share(
          normalizedAgentId(input.agentId),
          input.artifactId,
          authUser()?.uid,
          kg
        ),
        share
      )
    },
  }))
}

export function useUnpublishAgentArtifactShare() {
  const queryClient = useQueryClient()
  const { user: authUser } = useAuth()
  const activeKgID = useActiveGraphKgID()

  return useMutation(() => ({
    mutationFn: (input: AgentArtifactShareInput) =>
      unpublishAgentArtifactShare({
        ...input,
        kg: resolvedArtifactMutationKG(input.kg, activeKgID()),
      }),
    onSuccess: (_, input) => {
      const kg = resolvedArtifactMutationKG(input.kg, activeKgID())
      queryClient.setQueryData<AgentArtifactShareState>(
        agentArtifactKeys.share(
          normalizedAgentId(input.agentId),
          input.artifactId,
          authUser()?.uid,
          kg
        ),
        (previous) => ({
          artifactId: input.artifactId,
          agentId: normalizedAgentId(input.agentId),
          shareId: "",
          published: false,
          visibility: "",
          publicUrl: "",
          username: previous?.username ?? "",
          handle: previous?.handle ?? "",
          ownerType: previous?.ownerType ?? "user",
          ownerId: previous?.ownerId ?? "",
          ownerName: previous?.ownerName ?? "",
          kgId: kg,
          canonicalHandle: previous?.canonicalHandle ?? "",
          customHandle: previous?.customHandle ?? "",
          canManagePublicHandle: previous?.canManagePublicHandle ?? false,
          title: previous?.title ?? "",
          contentType: previous?.contentType ?? "",
          createdAt: previous?.createdAt ?? "",
          updatedAt: previous?.updatedAt ?? "",
        })
      )
    },
  }))
}

/** Access grants on a share ("specific friends" visibility). */
export function useShareAccessList(
  shareId: Accessor<string>,
  enabled: Accessor<boolean> = () => true
) {
  const { user: authUser } = useAuth()

  return useQuery<ShareAccessGrant[], Error>(() => {
    const currentShareId = shareId()
    const userId = authUser()?.uid

    return {
      queryKey: agentArtifactKeys.shareAccess(currentShareId, userId),
      queryFn: () => listShareAccess(currentShareId),
      enabled: !!userId && !!currentShareId && enabled(),
      staleTime: 10 * 1000,
    }
  })
}

type ReportShareAccessFailure = (
  error: unknown,
  options: { operation: string; where: string }
) => void

/** Pass `onFailure` in a dialog: notifications wait until it has closed. */
export function useGrantShareAccess(onFailure?: ReportShareAccessFailure) {
  const t = useT()
  const queryClient = useQueryClient()
  const { user: authUser } = useAuth()

  return useMutation(() => ({
    mutationFn: (input: {
      shareId: string
      username?: string
      userId?: string
      groupId?: string
    }) =>
      grantShareAccess(input.shareId, {
        username: input.username,
        userId: input.userId,
        groupId: input.groupId,
      }),
    onSuccess: (grant, input) => {
      const key = agentArtifactKeys.shareAccess(input.shareId, authUser()?.uid)
      // Show the grant right away; the refetch below confirms it.
      queryClient.setQueryData<ShareAccessGrant[]>(key, (current) => [
        ...(current ?? []).filter((entry) => entry.id !== grant.id),
        grant,
      ])
      queryClient.invalidateQueries({ queryKey: key })
    },
    onError: (error) => {
      const options = {
        operation: t(msg("Couldn't share with them")),
        where: "share-access-grant",
      }
      if (onFailure) onFailure(error, options)
      else notifyError(error, t, options)
    },
  }))
}

export function useRevokeShareAccess(onFailure?: ReportShareAccessFailure) {
  const t = useT()
  const queryClient = useQueryClient()
  const { user: authUser } = useAuth()

  return useMutation(() => ({
    mutationFn: (input: { shareId: string; accessId: string }) =>
      revokeShareAccess(input.shareId, input.accessId),
    onSuccess: (_, input) => {
      const key = agentArtifactKeys.shareAccess(input.shareId, authUser()?.uid)
      queryClient.setQueryData<ShareAccessGrant[]>(key, (current) =>
        (current ?? []).filter((entry) => entry.id !== input.accessId)
      )
      queryClient.invalidateQueries({ queryKey: key })
    },
    onError: (error) => {
      const options = {
        operation: t(msg("Couldn't remove their access")),
        where: "share-access-revoke",
      }
      if (onFailure) onFailure(error, options)
      else notifyError(error, t, options)
    },
  }))
}
