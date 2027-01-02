/**
 * Proactive, non-blocking prefetching for the composer's `@` mention sources.
 *
 * All warming runs through `queryClient.prefetchQuery` / `prefetchInfiniteQuery`
 * scheduled during browser idle time (`requestIdleCallback` with a `setTimeout`
 * fallback). Because no reactive `useQuery` observer is enabled while the `@`
 * picker is closed:
 * - Initial paint, critical boot fetches, and typing never block or compete.
 * - No `<Suspense>` / `<Loading>` boundary can suspend or detach the composer.
 * - No polling (`refetchInterval`) runs in the background.
 * - When the user types `@`, cached apps, MCP servers, GitHub repos, workflows,
 *   files, and the active thread's tool policy resolve on frame 0.
 */
import type { QueryClient } from "@tanstack/solid-query"
import { listAgentArtifactMentions } from "@/api/agentArtifacts"
import { AgentToolsResponseSchema } from "@/api/agentTools"
import { GoogleStatusSchema } from "@/api/apps"
import { listComposioApps } from "@/api/composio"
import {
  getGitHubStatus,
  type GitHubStatus,
  listGitHubRepos,
} from "@/api/github"
import { MCPServerListResponseSchema } from "@/api/mcpServers"
import { NativeAppsSchema } from "@/api/nativeApps"
import { listRecipes } from "@/api/recipes"
import { SessionSchema } from "@/api/sessions"
import { fetchDittoAPIOrThrow } from "@/lib/fetchDittoAPI"
import { isOptimisticAgentId } from "@/lib/optimisticAgentCreation"
import { getActiveAuth } from "@/lib/firebase"
import { queryClient as defaultQueryClient } from "@/lib/queryClient"

export const MENTION_COMPOSIO_APPS_LIMIT = 100
export const MENTION_ARTIFACTS_LIMIT = 200

const COMPOSIO_APPS_STALE_MS = 30_000
const NATIVE_APPS_STALE_MS = 15_000
const MCP_SERVERS_STALE_MS = 60_000
const GOOGLE_STATUS_PREFETCH_STALE_MS = 30_000
const GITHUB_STATUS_STALE_MS = 30_000
const GITHUB_REPOS_STALE_MS = 60_000
const RECIPES_STALE_MS = 15_000
const MENTION_FILES_STALE_MS = 30_000
const THREAD_POLICY_STALE_MS = 30_000
const AGENT_TOOLS_STALE_MS = 30_000

const DEFAULT_IDLE_TIMEOUT_MS = 2_000
const DEFAULT_IDLE_FALLBACK_DELAY_MS = 150

export interface MentionPrefetchScope {
  uid: string
  kgID: string
  threadId: string | null
  canWrite: boolean
  includeWorkflows: boolean
  includeFiles: boolean
}

type IdleWindow = Window & {
  requestIdleCallback?: (
    callback: IdleRequestCallback,
    options?: IdleRequestOptions
  ) => number
  cancelIdleCallback?: (handle: number) => void
}

function unwrapResult<T>(result: { ok?: T; err?: Error }): T {
  if (result.err) throw result.err
  return result.ok as T
}

function assertActiveAccount(uid: string, label: string): void {
  if (getActiveAuth().currentUser?.uid !== uid) {
    throw new Error(`Active account changed during ${label} prefetch`)
  }
}

function supportsPrefetch(client: QueryClient): boolean {
  return (
    typeof client.prefetchQuery === "function" &&
    typeof client.prefetchInfiniteQuery === "function"
  )
}

/**
 * Schedule work for browser idle time and return a canceller.
 * Falls back to `setTimeout` where `requestIdleCallback` is absent (e.g. older
 * WebKit / jsdom).
 */
export function scheduleIdleTask(
  callback: () => void,
  options: { timeoutMs?: number; fallbackDelayMs?: number } = {}
): () => void {
  let cancelled = false
  const run = () => {
    if (cancelled) return
    callback()
  }
  const idleWindow =
    typeof window !== "undefined" ? (window as IdleWindow) : undefined
  if (idleWindow && typeof idleWindow.requestIdleCallback === "function") {
    const handle = idleWindow.requestIdleCallback(run, {
      timeout: options.timeoutMs ?? DEFAULT_IDLE_TIMEOUT_MS,
    })
    return () => {
      cancelled = true
      idleWindow.cancelIdleCallback?.(handle)
    }
  }
  const timer = setTimeout(
    run,
    options.fallbackDelayMs ?? DEFAULT_IDLE_FALLBACK_DELAY_MS
  )
  return () => {
    cancelled = true
    clearTimeout(timer)
  }
}

/**
 * Warm account-scoped connected tool sources (Composio apps, native Ditto apps,
 * MCP servers, Google Workspace status, and GitHub status → repos when
 * connected). Query keys mirror the live hooks in `SendMessage.tsx`.
 */
export function prefetchAccountMentionSources(
  uid: string,
  client: QueryClient = defaultQueryClient
): void {
  if (!uid || !supportsPrefetch(client)) return
  if (getActiveAuth().currentUser?.uid !== uid) return

  // Matches useComposioApps(() => ({ status: "connected", limit: 100 }))
  void client.prefetchInfiniteQuery({
    queryKey: [
      "composio-apps",
      uid,
      "",
      "connected",
      "",
      false,
      "popular",
      MENTION_COMPOSIO_APPS_LIMIT,
      "",
    ],
    queryFn: async ({ pageParam = "" }) => {
      assertActiveAccount(uid, "composio apps")
      const page = unwrapResult(
        await listComposioApps(uid, {
          query: "",
          status: "connected",
          category: "",
          featured: false,
          sort: "popular",
          cursor: String(pageParam || "") || undefined,
          limit: MENTION_COMPOSIO_APPS_LIMIT,
        })
      )
      assertActiveAccount(uid, "composio apps")
      return page
    },
    initialPageParam: "",
    staleTime: COMPOSIO_APPS_STALE_MS,
  })

  // Matches useNativeApps
  void client.prefetchQuery({
    queryKey: ["native-apps", uid],
    queryFn: async ({ signal }) => {
      assertActiveAccount(uid, "native apps")
      const result = await fetchDittoAPIOrThrow(
        "/api/v5/connected-apps",
        NativeAppsSchema,
        { expectedUserID: uid, signal }
      )
      assertActiveAccount(uid, "native apps")
      return result
    },
    staleTime: NATIVE_APPS_STALE_MS,
  })

  // Matches useMCPServersList (schema transform also primes rememberBrandedMcpServers)
  void client.prefetchQuery({
    queryKey: ["mcpServers", uid],
    queryFn: async ({ signal }) => {
      assertActiveAccount(uid, "MCP servers")
      const result = await fetchDittoAPIOrThrow(
        "/api/v2/mcp/servers",
        MCPServerListResponseSchema,
        { expectedUserID: uid, signal }
      )
      assertActiveAccount(uid, "MCP servers")
      return result
    },
    staleTime: MCP_SERVERS_STALE_MS,
  })

  // Matches useGoogleStatus
  void client.prefetchQuery({
    queryKey: ["google-status", uid],
    queryFn: async ({ signal }) => {
      assertActiveAccount(uid, "Google status")
      const result = await fetchDittoAPIOrThrow(
        `/api/v4/users/${encodeURIComponent(uid)}/google/status`,
        GoogleStatusSchema,
        { expectedUserID: uid, signal }
      )
      assertActiveAccount(uid, "Google status")
      return result
    },
    staleTime: GOOGLE_STATUS_PREFETCH_STALE_MS,
  })

  // Matches useGitHubStatus → chains useGitHubRepos when connected to eliminate
  // the 2-hop waterfall on first `@` open.
  const githubStatusKey = ["github-status", uid] as const
  void client
    .prefetchQuery({
      queryKey: githubStatusKey,
      queryFn: async () => {
        assertActiveAccount(uid, "GitHub status")
        const status = await getGitHubStatus(uid)
        assertActiveAccount(uid, "GitHub status")
        return status
      },
      staleTime: GITHUB_STATUS_STALE_MS,
    })
    .then(() => {
      if (getActiveAuth().currentUser?.uid !== uid) return
      const status = client.getQueryData<GitHubStatus>(githubStatusKey)
      if (!status?.connected) return
      void client.prefetchQuery({
        queryKey: ["github-repos", uid],
        queryFn: async () => {
          assertActiveAccount(uid, "GitHub repos")
          const repos = await listGitHubRepos(uid)
          assertActiveAccount(uid, "GitHub repos")
          return repos
        },
        staleTime: GITHUB_REPOS_STALE_MS,
      })
    })
}

/**
 * Warm space/thread-scoped mention sources (saved workflows, mentionable files,
 * and the active thread's tool policy → agent-tools catalog when restricted).
 */
export function prefetchScopedMentionSources(
  scope: MentionPrefetchScope,
  client: QueryClient = defaultQueryClient
): void {
  const { uid, kgID, threadId, canWrite, includeWorkflows, includeFiles } =
    scope
  if (!uid || !supportsPrefetch(client)) return
  if (getActiveAuth().currentUser?.uid !== uid) return

  // Matches useRecipesList when activeGraph().ready is true
  if (includeWorkflows) {
    void client.prefetchQuery({
      queryKey: ["recipes", kgID, uid],
      queryFn: async () => {
        assertActiveAccount(uid, "recipes")
        const result = unwrapResult(await listRecipes(uid, kgID))
        assertActiveAccount(uid, "recipes")
        return result
      },
      staleTime: RECIPES_STALE_MS,
    })
  }

  // Matches useAgentMentionArtifacts(agentId, { limit: 200, query: "" })
  if (includeFiles && !isOptimisticAgentId(threadId)) {
    const normalizedAgentId = (threadId ?? "main").trim() || "main"
    void client.prefetchQuery({
      queryKey: [
        "agent-artifacts",
        "mentions",
        normalizedAgentId,
        uid,
        kgID,
        MENTION_ARTIFACTS_LIMIT,
        "",
      ],
      queryFn: async () => {
        assertActiveAccount(uid, "mention files")
        const result = await listAgentArtifactMentions(normalizedAgentId, {
          limit: MENTION_ARTIFACTS_LIMIT,
          kg: kgID || undefined,
          expectedUserID: uid,
        })
        assertActiveAccount(uid, "mention files")
        return result.items
      },
      staleTime: MENTION_FILES_STALE_MS,
    })
  }

  // Matches useThreadToolPolicy → chains useAgentTools when restricted so a
  // custom agent thread does not fail closed waiting on a 2-hop waterfall.
  if (threadId && !isOptimisticAgentId(threadId)) {
    const policyKey = ["thread-tool-policy", uid, kgID, threadId] as const
    void client
      .prefetchQuery({
        queryKey: policyKey,
        queryFn: async ({ signal }) => {
          assertActiveAccount(uid, "thread tool policy")
          const params = kgID ? `?kg=${encodeURIComponent(kgID)}` : ""
          const session = await fetchDittoAPIOrThrow(
            `/api/v3/users/${encodeURIComponent(uid)}/sessions/${encodeURIComponent(threadId)}${params}`,
            SessionSchema,
            { expectedUserID: uid, signal }
          )
          assertActiveAccount(uid, "thread tool policy")
          return session.metadata?.allowed_tools ?? null
        },
        staleTime: THREAD_POLICY_STALE_MS,
      })
      .then(() => {
        // Mirrors useAgentTools (src/hooks/useAgentTools.ts), which only
        // enables /agent-tools when graph().ready && graph().canWrite.
        if (!canWrite || getActiveAuth().currentUser?.uid !== uid) return
        const allowedTools = client.getQueryData<readonly string[] | null>(
          policyKey
        )
        if (!Array.isArray(allowedTools) || allowedTools.length === 0) return
        void client.prefetchQuery({
          queryKey: ["agent-tools", kgID, uid],
          queryFn: async ({ signal }) => {
            assertActiveAccount(uid, "agent tools")
            const params = kgID ? `?kg=${encodeURIComponent(kgID)}` : ""
            const result = await fetchDittoAPIOrThrow(
              `/api/v2/users/${encodeURIComponent(uid)}/agent-tools${params}`,
              AgentToolsResponseSchema,
              { expectedUserID: uid, signal }
            )
            assertActiveAccount(uid, "agent tools")
            return result
          },
          staleTime: AGENT_TOOLS_STALE_MS,
        })
      })
  }
}

/** Warm both account-level and scope-level `@` mention sources. */
export function prefetchMentionSources(
  scope: MentionPrefetchScope,
  client: QueryClient = defaultQueryClient
): void {
  prefetchAccountMentionSources(scope.uid, client)
  prefetchScopedMentionSources(scope, client)
}

/**
 * Schedule proactive `@` mention warming during browser idle time.
 * Returns a cancel function so scope changes and unmounts never fire stale work.
 */
export function scheduleMentionSourcesPrefetch(
  scope: MentionPrefetchScope,
  client: QueryClient = defaultQueryClient
): () => void {
  if (!scope.uid || !supportsPrefetch(client)) return () => {}
  return scheduleIdleTask(() => {
    prefetchMentionSources(scope, client)
  })
}
