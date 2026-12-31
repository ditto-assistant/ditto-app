import {
  type Query,
  type QueryOptions,
  useQuery,
  UseQueryResult,
} from "@tanstack/solid-query"
import { Accessor } from "solid-js"
import { z, ZodType } from "zod"
import { useAuth } from "@/hooks/useAuth"
import { isTerminalPollError } from "@/types/errors"
import { fetchDittoAPIOrThrow } from "./fetchDittoAPI"

/**
 * Solid-query options passed through to useQuery.
 * Keeps this wrapper narrow around the solid-query options the app uses.
 */
interface QueryOptionsPassthrough<TData> {
  staleTime?: number
  gcTime?: number
  initialData?: TData
  initialDataUpdatedAt?: number
  placeholderData?: QueryOptions<
    TData,
    Error,
    TData,
    readonly unknown[]
  >["placeholderData"]
  /** As TanStack: a function decides per focus from the cached query. */
  refetchOnWindowFocus?:
    | boolean
    | "always"
    | ((query: Query<any, any, any, any>) => boolean | "always")
  /** As TanStack: a function decides per mount from the cached query. */
  refetchOnMount?:
    | boolean
    | "always"
    | ((query: Query<any, any, any, any>) => boolean | "always")
  // Supports the TanStack function form so a query can gate its own polling on
  // its latest data (e.g. stop polling once a workflow reaches a terminal state).
  refetchInterval?: QueryOptions<
    TData,
    Error,
    TData,
    readonly unknown[]
  >["refetchInterval"]
  retry?: boolean | number | ((failureCount: number, error: Error) => boolean)
  retryDelay?: number | ((attemptIndex: number) => number)
}

/**
 * Options for useDittoQuery - extends solid-query options with Ditto-specific features
 */
interface DittoQueryOptions<
  TSchema extends ZodType<unknown>,
  TData = z.infer<TSchema>,
> extends QueryOptionsPassthrough<TData> {
  /**
   * Unique query key. Can be:
   * - A string (will be wrapped in array, userId auto-appended)
   * - An array of values (userId auto-appended if requiresAuth)
   * - A function returning an array — use this when the key depends on a signal
   *   that can change while the hook stays mounted (e.g. a card whose enable-gate
   *   flips). A plain array is captured once at call time and never updates,
   *   which lets two instances collide under a stale shared key.
   */
  queryKey: string | readonly unknown[] | (() => readonly unknown[])

  /**
   * URL configuration. Can be:
   * - Static string: "/api/v2/subscriptions"
   * - Template function: (userId) => `/api/v2/users/${userId}`
   *
   * Relative paths are prefixed with BASE_URL automatically.
   *
   * With `requiresAuth: false` the function form is a REACTIVE PUBLIC URL: it
   * is resolved to a plain string inside the reactive options scope (with ""
   * as the userId argument — a public URL must not depend on the user id)
   * before reaching the fetch layer. Use it when a URL is built from signals
   * (e.g. a route param) so the request URL and query key are captured from the
   * same reactive snapshot. Authenticated builders receive that snapshot's
   * signed-in user ID; public builders receive "".
   */
  url: string | ((userId: string) => string)

  /** Zod schema for response validation - return type is inferred from this */
  schema: TSchema

  /** HTTP method (default: "GET") */
  method?: "GET" | "POST" | "PUT" | "PATCH" | "DELETE"

  /** Request body for non-GET requests */
  body?: unknown | (() => unknown)

  /** Browser HTTP cache mode for this request */
  cache?: RequestCache

  /**
   * Enable/disable query (combined with auth check if requiresAuth is true)
   * - `true`: Always enabled (still respects auth check)
   * - `false`: Always disabled
   * - `Accessor<boolean>`: Custom reactive condition
   * - Omitted: Auto-enabled when user is authenticated (if requiresAuth)
   */
  enabled?: boolean | Accessor<boolean>

  /**
   * Require authentication (default: true)
   * - When true: Query is disabled until user is authenticated,
   *   userId is appended to query key, and auth headers are added
   * - When false: Query runs without auth check
   */
  requiresAuth?: boolean

  /** Transform validated data after Zod parsing */
  transform?: (data: z.infer<TSchema>) => TData

  /** Fallback value if fetch/validation fails (prevents throwing) */
  fallback?: TData

  /** Restrict fallback to expected errors. Empty successful responses still use fallback. */
  fallbackOnError?: (error: unknown) => boolean
}

/**
 * useDittoQuery - A thin wrapper around useQuery with Ditto-specific defaults
 *
 * Features:
 * - Automatic auth gating (queries disabled until user authenticated)
 * - Built-in Zod validation with type inference
 * - Unified fetch layer with auth headers via fetchWithDittoHeaders
 * - Smart URL building with userId templates
 *
 * @example
 * ```tsx
 * // Simple authenticated query
 * export function useUser() {
 *   return useDittoQuery({
 *     queryKey: "user",
 *     url: (userId) => `/api/v2/users/${userId}`,
 *     schema: UserSchema,
 *     staleTime: 10 * 60 * 1000,
 *   })
 * }
 *
 * // With custom enabled logic
 * export function useMemorySearch(searchTerm: Accessor<string>) {
 *   return useDittoQuery({
 *     queryKey: ["memory-search", searchTerm()],
 *     url: (userId) => `/api/v2/users/${userId}/memories/search?q=${encodeURIComponent(searchTerm())}`,
 *     schema: MemorySearchResultSchema,
 *     enabled: () => searchTerm().length >= 3,
 *     fallback: { results: [], total: 0 },
 *   })
 * }
 *
 * // Public query (no auth required)
 * export function useSubscriptionTiers() {
 *   return useDittoQuery({
 *     queryKey: "subscriptionTiers",
 *     url: "/api/v2/subscriptions",
 *     schema: SubscriptionTiersSchema,
 *     requiresAuth: false,
 *   })
 * }
 * ```
 */
export function useDittoQuery<
  TSchema extends ZodType<unknown>,
  TData = z.infer<TSchema>,
>(options: DittoQueryOptions<TSchema, TData>): UseQueryResult<TData, Error> {
  const { user: authUser } = useAuth()

  // Default requiresAuth to true
  const requiresAuth = options.requiresAuth !== false
  // When `fallback` swallows a terminal 4xx inside `queryFn`, TanStack records
  // a successful fetch (`error === null`). Remember the failing key so
  // `refetchInterval` still halts until a later fetch succeeds or surfaces its own error.
  let terminalFallbackKey: string | null = null

  return useQuery<TData, Error, TData, readonly unknown[]>(() => {
    const queryUser = authUser()
    const userId = queryUser?.uid

    // Build query key - append userId for cache isolation if auth required.
    // Resolve the function form inside this reactive scope so a key that depends
    // on a signal stays in sync with it.
    const rawKey =
      typeof options.queryKey === "function"
        ? options.queryKey()
        : options.queryKey
    const baseKey = typeof rawKey === "string" ? [rawKey] : [...rawKey]
    const queryKey = requiresAuth ? [...baseKey, userId] : baseKey

    // Resolve enabled state
    let enabled = true
    if (options.enabled !== undefined) {
      enabled =
        typeof options.enabled === "function"
          ? options.enabled()
          : options.enabled
    }
    // If auth required, also check for user
    if (requiresAuth) {
      enabled = enabled && !!userId
    }

    // Resolve every function URL in the same reactive snapshot as its key.
    // Otherwise an authenticated URL builder runs only after getIdToken(), so
    // a Ditto/account switch during token refresh can build workspace B's URL
    // while TanStack still stores the response under workspace A's key.
    const url =
      typeof options.url === "function"
        ? options.url(requiresAuth ? (userId ?? "") : "")
        : options.url

    const serializedKey = JSON.stringify(queryKey)

    return {
      queryKey,
      queryFn: async ({ signal }): Promise<TData> => {
        try {
          const data = await fetchDittoAPIOrThrow(url, options.schema, {
            method: options.method,
            cache: options.cache,
            signal,
            user: requiresAuth ? (queryUser ?? undefined) : undefined,
            body:
              typeof options.body === "function"
                ? options.body()
                : options.body,
          })
          if (terminalFallbackKey === serializedKey) {
            terminalFallbackKey = null
          }

          // TanStack Query disallows undefined — use fallback when API returns 204 No Content
          if (data === undefined && options.fallback !== undefined) {
            return options.fallback
          }

          // Optional transformation
          return options.transform ? options.transform(data) : (data as TData)
        } catch (error) {
          if (
            options.fallback !== undefined &&
            (options.fallbackOnError?.(error) ?? true)
          ) {
            terminalFallbackKey = isTerminalPollError(error)
              ? serializedKey
              : null
            return options.fallback
          }
          if (terminalFallbackKey === serializedKey) {
            terminalFallbackKey = null
          }
          throw error
        }
      },
      enabled,
      staleTime: options.staleTime,
      gcTime: options.gcTime,
      // TanStack accepts `undefined` here as the ordinary no-initial-data case,
      // but its overload cannot express that optional pass-through cleanly.
      initialData: options.initialData as TData,
      initialDataUpdatedAt: options.initialDataUpdatedAt,
      placeholderData: options.placeholderData,
      refetchOnWindowFocus: options.refetchOnWindowFocus,
      refetchOnMount: options.refetchOnMount,
      refetchInterval:
        options.refetchInterval !== undefined &&
        options.refetchInterval !== false
          ? (query) => {
              if (
                isTerminalPollError(query.state.error) ||
                (terminalFallbackKey !== null &&
                  terminalFallbackKey === JSON.stringify(query.queryKey))
              ) {
                return false
              }
              return typeof options.refetchInterval === "function"
                ? options.refetchInterval(query)
                : options.refetchInterval
            }
          : options.refetchInterval,
      ...(options.retry !== undefined
        ? {
            retry:
              typeof options.retry === "number"
                ? (failureCount: number, error: Error) =>
                    !isTerminalPollError(error) &&
                    failureCount < (options.retry as number)
                : options.retry === true
                  ? (_failureCount: number, error: Error) =>
                      !isTerminalPollError(error)
                  : options.retry,
          }
        : {}),
      retryDelay: options.retryDelay,
    }
  })
}
