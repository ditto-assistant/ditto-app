import {
  forgetSavedComposioConnection,
  isComposioAppAbandoned,
  rememberSavedComposioConnection,
  removePendingComposioConnection,
  useComposioConnectionCompletion,
  withComposioConnectionRequest,
} from "./useComposioConnectionCompletion"
import {
  type InfiniteData,
  type QueryKey,
  useInfiniteQuery,
  useMutation,
  useQuery,
  useQueryClient,
} from "@tanstack/solid-query"
import { type Accessor, createMemo } from "solid-js"
import {
  checkComposioConnection,
  type ComposioApp,
  type ComposioAppsParams,
  type ComposioAppsResponse,
  type ComposioConnectRequest,
  type ComposioConnectResponse,
  type ComposioDisconnectResponse,
  type ComposioUpdateConnectionResponse,
  connectComposioApp,
  disconnectComposioApp,
  listComposioApps,
  reconnectComposioConnection,
  setComposioDefaultConnection,
  updateComposioConnectionAlias,
} from "@/api/composio"
import { useAuth } from "@/hooks/useAuth"
import { APP_RECOMMENDATIONS_QUERY_KEY } from "@/lib/appRecommendationKeys"
import { isUnmatchableCatalogQuery } from "@/components/apps/catalogPresentation"
import { withCachedQueryData } from "@/lib/untrackedQueryData"

export const COMPOSIO_APPS_QUERY_KEY = "composio-apps"

/** Not under COMPOSIO_APPS_QUERY_KEY: cache writers there expect app pages. */
const COMPOSIO_CONNECTING_QUERY_KEY = "composio-connecting-apps"

const DEFAULT_PAGE_SIZE = 50
const CONNECTING_POLL_MS = 3_000
/** The most slugs the server accepts in one request. */
const MAX_SLUG_FILTER = 25
const EMPTY_COMPOSIO_APPS_PAGE: InfiniteData<ComposioAppsResponse> = {
  pages: [{ apps: [], total: 0, categories: [] }],
  pageParams: [""],
}

function unwrap<T>(result: { ok?: T; err?: Error }): T {
  if (result.err) throw result.err
  return result.ok as T
}

/** The apps a list shows as connecting, without sign-ins that were given up. */
function connectingSlugs(
  userId: string,
  data: InfiniteData<ComposioAppsResponse> | undefined
): string[] {
  const slugs = (data?.pages ?? [])
    .flatMap((page) => page.apps)
    .filter(
      (app) =>
        app.connectionStatus === "connecting" &&
        !(
          typeof isComposioAppAbandoned === "function" &&
          isComposioAppAbandoned(userId, app.slug)
        )
    )
    .map((app) => app.slug)
  return [...new Set(slugs)].sort().slice(0, MAX_SLUG_FILTER)
}

export interface UseComposioAppsOptions extends Omit<
  ComposioAppsParams,
  "cursor"
> {
  enabled?: boolean
}

export function useComposioApps(
  options: Accessor<UseComposioAppsOptions> = () => ({})
) {
  const { user } = useAuth()

  const queryKey = () => {
    const userId = user()?.uid
    const current = options()
    const query = current.query?.trim() ?? ""
    const category = current.category?.trim() ?? ""
    const limit = current.limit ?? DEFAULT_PAGE_SIZE
    const slugs = current.slugs?.filter(Boolean) ?? []
    return [
      COMPOSIO_APPS_QUERY_KEY,
      userId,
      query,
      current.status ?? "",
      category,
      current.featured ?? false,
      current.sort ?? "popular",
      limit,
      slugs.join(","),
    ] as const
  }

  const query = useInfiniteQuery<ComposioAppsResponse, Error>(() => {
    const userId = user()?.uid
    const current = options()
    const queryText = current.query?.trim() ?? ""
    const category = current.category?.trim() ?? ""
    const limit = current.limit ?? DEFAULT_PAGE_SIZE
    const slugs = current.slugs?.filter(Boolean) ?? []

    return {
      queryKey: queryKey(),
      queryFn: async ({ pageParam = "" }) =>
        unwrap(
          await listComposioApps(userId as string, {
            query: queryText,
            ...(slugs.length ? { slugs } : {}),
            status: current.status,
            category,
            featured: current.featured,
            sort: current.sort,
            cursor: String(pageParam || "") || undefined,
            limit,
          })
        ),
      initialPageParam: "",
      getNextPageParam: (lastPage) => lastPage.nextCursor,
      // A concrete first page prevents Solid Query's data getter from
      // suspending the composer when lazy mention discovery is enabled.
      placeholderData: () => EMPTY_COMPOSIO_APPS_PAGE,
      enabled:
        !!userId &&
        current.enabled !== false &&
        !isUnmatchableCatalogQuery(queryText),
      // The catalog is persisted, so a reload restores it with its original
      // fetch time. Connection state changes in another window, so a restored
      // copy older than this is revalidated rather than shown as current.
      staleTime: 30_000,
      // A refetch reads every loaded page, so a list that has been scrolled
      // asks about its connecting apps alone (below).
      refetchInterval: (catalogQuery) => {
        const data = catalogQuery.state.data
        return userId &&
          data?.pages.length === 1 &&
          connectingSlugs(userId, data).length > 0
          ? CONNECTING_POLL_MS
          : false
      },
      // Returning from Composio's hosted connection flow is the primary status
      // refresh path. The backend owns account polling; the browser only
      // refreshes this catalog and consumes its normalized connection status.
      // "always": a fresh-looking copy is exactly what the hosted window made
      // stale.
      refetchOnWindowFocus: "always",
    }
  })

  const queryClient = useQueryClient()
  // Takes the account and `enabled` as values: the poll timer below calls this
  // outside tracking, where reading a caller's lazy options throws.
  const listedConnecting = (
    listKey: QueryKey,
    userId: string | undefined,
    enabled: boolean
  ): string => {
    const data =
      queryClient.getQueryData<InfiniteData<ComposioAppsResponse>>(listKey)
    return userId && enabled && (data?.pages.length ?? 0) > 1
      ? connectingSlugs(userId, data).join(",")
      : ""
  }
  // A memo, because one query's options must not read another's fetch state:
  // that refetches the source forever (queryOptionsCrossRead.test.tsx).
  const connecting = createMemo(() => {
    void query.dataUpdatedAt
    return listedConnecting(
      queryKey(),
      user()?.uid,
      options().enabled !== false
    )
  })
  useQuery(() => {
    const userId = user()?.uid
    const listKey = queryKey()
    const listEnabled = options().enabled !== false
    const slugs = connecting().split(",").filter(Boolean)
    return {
      queryKey: [COMPOSIO_CONNECTING_QUERY_KEY, userId, connecting()],
      queryFn: async () => {
        const { apps } = unwrap(
          await listComposioApps(userId as string, {
            slugs,
            limit: slugs.length,
          })
        )
        // One of them settled: every list can now show or hold it differently.
        if (apps.some((app) => app.connectionStatus !== "connecting"))
          void queryClient.invalidateQueries({
            queryKey: [COMPOSIO_APPS_QUERY_KEY, userId],
          })
        return apps.length
      },
      enabled: slugs.length > 0,
      gcTime: 0,
      retry: false,
      refetchInterval: () =>
        listedConnecting(listKey, userId, listEnabled)
          ? CONNECTING_POLL_MS
          : false,
    }
  })

  // Serve `.data` synchronously from the QueryClient cache so window-focus
  // refetches, 3-second connecting polls, or slow/errored catalog lookups
  // never suspend `<Loading fallback={<ConversationSkeleton />}>` in ChatFeed.
  return withCachedQueryData<InfiniteData<ComposioAppsResponse>, typeof query>(
    query,
    queryKey,
    {
      placeholderData: () => EMPTY_COMPOSIO_APPS_PAGE,
    }
  )
}

export interface ConnectComposioAppVariables extends ComposioConnectRequest {
  replyTarget?: import("@/api/composio").ComposioReplyTarget
  connectionId?: string
  verifyReconnect?: boolean
  slug: string
  /** `startedAt` of the Google Workspace bundle run minting this link. */
  bundleRun?: number
}

export interface DisconnectComposioAppVariables {
  slug: string
  connectionId: string
}

export interface UpdateComposioConnectionAliasVariables {
  slug: string
  connectionId: string
  alias: string
}

/**
 * Refreshes every catalog that exposes app connections. Solid Query runs
 * mutate() as a Solid action, which stays pending, and keeps later cache writes
 * off screen, until every read it started settles. So the refresh starts after
 * the mutation's own turn (DITTO-1937, DITTO-3487).
 */
function useInvalidateComposioCaches() {
  const queryClient = useQueryClient()
  const invalidate = () => {
    void queryClient.invalidateQueries({
      queryKey: [APP_RECOMMENDATIONS_QUERY_KEY],
    })
    void queryClient.invalidateQueries({
      queryKey: [COMPOSIO_APPS_QUERY_KEY],
    })
    void queryClient.invalidateQueries({ queryKey: ["automation-tools"] })
    void queryClient.invalidateQueries({ queryKey: ["agent-tools"] })
  }

  return (beforeRefresh?: () => void | Promise<void>) => {
    setTimeout(() => {
      if (!beforeRefresh) invalidate()
      else void Promise.resolve(beforeRefresh()).finally(invalidate)
    }, 0)
  }
}

/** Removes a disconnected account from one cached catalog list. */
function withoutConnection(
  data: InfiniteData<ComposioAppsResponse> | undefined,
  { slug, connectionId }: DisconnectComposioAppVariables,
  status: ComposioAppsParams["status"]
): InfiniteData<ComposioAppsResponse> | undefined {
  const has = (app: ComposioApp) =>
    app.slug === slug && app.connections.some((c) => c.id === connectionId)
  if (!data?.pages.some((page) => page.apps.some(has))) return data
  // A list of connected or broken apps drops an app with no accounts left.
  // With accounts left, only the server knows the app's new status.
  const listsAccounts = !!status && status !== "available"
  let dropped = 0
  const pages = data.pages.map((page) => ({
    ...page,
    apps: page.apps.flatMap((app) => {
      if (!has(app)) return [app]
      const connections = app.connections.filter((c) => c.id !== connectionId)
      if (connections.length) return [{ ...app, connections }]
      if (listsAccounts) {
        dropped++
        return []
      }
      return [{ ...app, connections, connectionStatus: "available" as const }]
    }),
  }))
  return {
    ...data,
    pages: pages.map((page) => ({
      ...page,
      total: Math.max(0, page.total - dropped),
    })),
  }
}

export function useConnectComposioApp(
  completionEnabled?: Accessor<boolean>,
  completionName?: Accessor<string>
) {
  const trackCompletion = useComposioConnectionCompletion(completionEnabled)
  const { user } = useAuth()
  const invalidateCaches = useInvalidateComposioCaches()

  return useMutation<
    ComposioConnectResponse,
    Error,
    ConnectComposioAppVariables
  >(() => ({
    mutationFn: async ({
      slug,
      alias,
      connectionId,
      verifyReconnect,
      replyTarget,
      bundleRun,
    }) => {
      const uid = user()?.uid
      if (!uid) throw new Error("Sign in to connect an app.")
      const name = completionName?.()
      return withComposioConnectionRequest(uid, slug, async () => {
        if (connectionId) rememberSavedComposioConnection(uid, connectionId)
        const result = unwrap(
          await (connectionId
            ? reconnectComposioConnection(uid, slug, connectionId)
            : connectComposioApp(uid, slug, {
                ...(alias ? { alias } : {}),
              }))
        )
        // Do not enqueue the previous account's authorization under a new user.
        if (user()?.uid !== uid)
          throw new Error("The signed-in account changed.")
        // An existing ACTIVE ledger entry is not proof that reauthorization
        // finished. Reconnect is checked after the hosted window returns.
        if (connectionId && verifyReconnect) {
          if (replyTarget)
            trackCompletion(
              slug,
              result.connectedAccountId,
              name,
              true,
              replyTarget
            )
          else trackCompletion(slug, result.connectedAccountId, name, true)
        } else if (!connectionId) {
          if (replyTarget)
            trackCompletion(
              slug,
              result.connectedAccountId,
              name,
              false,
              replyTarget
            )
          else if (bundleRun !== undefined)
            trackCompletion(
              slug,
              result.connectedAccountId,
              name,
              false,
              undefined,
              bundleRun
            )
          else if (name) trackCompletion(slug, result.connectedAccountId, name)
          else trackCompletion(slug, result.connectedAccountId)
        }
        return result
      })
    },
    onSuccess: () => invalidateCaches(),
  }))
}

export function useDisconnectComposioApp() {
  const { user } = useAuth()
  const queryClient = useQueryClient()
  const invalidateCaches = useInvalidateComposioCaches()

  return useMutation<
    ComposioDisconnectResponse,
    Error,
    DisconnectComposioAppVariables
  >(() => ({
    mutationFn: async ({ slug, connectionId }) => {
      const uid = user()!.uid
      const result = unwrap(
        await disconnectComposioApp(uid, slug, connectionId)
      )
      // Stop any background /complete polling for a deleted or cancelled
      // pending attempt immediately across tabs and reloads (DITTO-3705).
      removePendingComposioConnection(uid, connectionId)
      forgetSavedComposioConnection(uid, connectionId)
      return result
    },
    onSuccess: (_result, variables) => {
      const queryKey = [COMPOSIO_APPS_QUERY_KEY, user()?.uid]
      invalidateCaches(async () => {
        // A read that began before the disconnect would bring the account back.
        await queryClient.cancelQueries({ queryKey })
        for (const [key, data] of queryClient.getQueriesData<
          InfiniteData<ComposioAppsResponse>
        >({ queryKey }))
          queryClient.setQueryData(
            key,
            withoutConnection(
              data,
              variables,
              key[3] as ComposioAppsParams["status"]
            )
          )
      })
    },
  }))
}

export function useCheckComposioConnection() {
  const { user } = useAuth()
  const invalidateCaches = useInvalidateComposioCaches()
  return useMutation<
    { status: "valid" | "reconnect_required" },
    Error,
    DisconnectComposioAppVariables
  >(() => ({
    mutationFn: async ({ slug, connectionId }) => {
      const uid = user()?.uid
      if (!uid) throw new Error("Sign in to check a connection.")
      const result = unwrap(
        await checkComposioConnection(uid, slug, connectionId)
      )
      if (user()?.uid !== uid) throw new Error("The signed-in account changed.")
      return result
    },
    onSuccess: () => invalidateCaches(),
  }))
}

export function useUpdateComposioConnectionAlias() {
  const { user } = useAuth()
  const invalidateCaches = useInvalidateComposioCaches()

  return useMutation<
    ComposioUpdateConnectionResponse,
    Error,
    UpdateComposioConnectionAliasVariables
  >(() => ({
    mutationFn: async ({ slug, connectionId, alias }) =>
      unwrap(
        await updateComposioConnectionAlias(
          user()!.uid,
          slug,
          connectionId,
          alias
        )
      ),
    onSuccess: () => invalidateCaches(),
  }))
}

export interface SetComposioDefaultConnectionVariables {
  slug: string
  connectionId: string
}

export function useSetComposioDefaultConnection() {
  const { user } = useAuth()
  const invalidateCaches = useInvalidateComposioCaches()

  return useMutation<
    ComposioUpdateConnectionResponse,
    Error,
    SetComposioDefaultConnectionVariables
  >(() => ({
    mutationFn: async ({ slug, connectionId }) =>
      unwrap(
        await setComposioDefaultConnection(user()!.uid, slug, connectionId)
      ),
    onSuccess: () => invalidateCaches(),
  }))
}
