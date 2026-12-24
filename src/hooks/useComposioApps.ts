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
  useInfiniteQuery,
  useMutation,
  useQueryClient,
} from "@tanstack/solid-query"
import type { Accessor } from "solid-js"
import {
  checkComposioConnection,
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
import { isPunctuationOnlyCatalogQuery } from "@/components/apps/catalogPresentation"
import { withCachedQueryData } from "@/lib/untrackedQueryData"

export const COMPOSIO_APPS_QUERY_KEY = "composio-apps"

const DEFAULT_PAGE_SIZE = 50
const EMPTY_COMPOSIO_APPS_PAGE: InfiniteData<ComposioAppsResponse> = {
  pages: [{ apps: [], total: 0, categories: [] }],
  pageParams: [""],
}

function unwrap<T>(result: { ok?: T; err?: Error }): T {
  if (result.err) throw result.err
  return result.ok as T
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
        !isPunctuationOnlyCatalogQuery(queryText),
      // The catalog is persisted, so a reload restores it with its original
      // fetch time. Connection state changes in another window, so a restored
      // copy older than this is revalidated rather than shown as current.
      staleTime: 30_000,
      refetchInterval: (catalogQuery) => {
        if (!userId) return false
        return catalogQuery.state.data?.pages.some((page) =>
          page.apps.some(
            (app) =>
              app.connectionStatus === "connecting" &&
              !(
                typeof isComposioAppAbandoned === "function" &&
                isComposioAppAbandoned(userId, app.slug)
              )
          )
        )
          ? 3_000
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

function useInvalidateComposioCaches() {
  const queryClient = useQueryClient()

  return () => {
    void queryClient.invalidateQueries({
      queryKey: [APP_RECOMMENDATIONS_QUERY_KEY],
    })
    void queryClient.invalidateQueries({
      queryKey: [COMPOSIO_APPS_QUERY_KEY],
    })
    void queryClient.invalidateQueries({ queryKey: ["automation-tools"] })
    void queryClient.invalidateQueries({ queryKey: ["agent-tools"] })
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
    onSuccess: () => {
      // A minted link is the whole success: the account connects later, in
      // the hosted window. Refresh outside this mutation's action, whose
      // isPending only clears once every read it started settles; a catalog
      // refetch begun here held the card on "Opening…" and kept the catalog's
      // later refreshes off screen for as long as it polled (DITTO-1937).
      setTimeout(invalidateCaches, 0)
    },
  }))
}

export function useDisconnectComposioApp() {
  const { user } = useAuth()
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
    onSuccess: invalidateCaches,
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
    onSuccess: invalidateCaches,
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
    onSuccess: invalidateCaches,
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
    onSuccess: invalidateCaches,
  }))
}
