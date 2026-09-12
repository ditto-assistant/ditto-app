import {
  type QueryOptions,
  useQuery,
  useQueryClient,
  UseQueryResult,
} from "@tanstack/solid-query"
import { Accessor } from "solid-js"
import { z, ZodType } from "zod"
import { useAuth } from "@/hooks/useAuth"
import { allow, cacheOnly, nearestBoundary } from "@/diag/boundaryId"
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
  refetchOnWindowFocus?: boolean
  refetchOnMount?: boolean | "always"
  // Supports the TanStack function form so a query can gate its own polling on
  // its latest data (e.g. stop polling once a workflow reaches a terminal state).
  refetchInterval?: QueryOptions<
    TData,
    Error,
    TData,
    readonly unknown[]
  >["refetchInterval"]
  retry?: boolean | number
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

  const diagQueryClient = useQueryClient()
  let diagLastKey: readonly unknown[] = []
  const diagResult = useQuery<TData, Error, TData, readonly unknown[]>(() => {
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

    diagLastKey = queryKey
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

          // TanStack Query disallows undefined — use fallback when API returns 204 No Content
          if (data === undefined && options.fallback !== undefined) {
            return options.fallback
          }

          // Optional transformation
          return options.transform ? options.transform(data) : (data as TData)
        } catch (error) {
          // Return fallback if provided
          if (options.fallback !== undefined) {
            return options.fallback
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
      refetchInterval: options.refetchInterval,
      retry: options.retry,
      retryDelay: options.retryDelay,
    }
  })

  // TEMPORARY DIAGNOSTIC — never merge. Names the render-path `.data` read that
  // actually suspends, instead of inferring it by elimination (four candidates
  // excluded that way so far).
  //
  // solid-query's proxy (@tanstack/solid-query/build/dev.js:277) returns
  // `queryResource.latest` when `state.data !== undefined` — which subscribes
  // but does NOT suspend — and `queryResource()` when it is undefined, which
  // DOES. The committed cache being empty is observable from out here, so a
  // `.data` read while `getQueryData(key) === undefined` is exactly a read
  // taking the suspending branch. useThreads.tsx:358 documents when that
  // happens with a guard still passing: a reset clears data before Solid Query
  // publishes its pending flag.
  //
  // console.error because the stability harness forwards page console only for
  // type "error" (simulator-stability-harness.ts:6167); console errors are not
  // tracked by trackPageIssues, so this cannot fail a scenario.
  if (import.meta.env.DEV || import.meta.env.MODE === "simulator") {
    return new Proxy(diagResult, {
      get(target, prop, receiver) {
        if (prop === "data") {
          try {
            // Log EVERY render-path read, not only the suspending ones. A read
            // with data PRESENT takes `queryResource.latest` — it subscribes
            // without suspending, and that subscription is what re-suspends the
            // boundary on a LATER transition. Filtering those out is why five
            // candidates were chased while the actual registration went
            // unlogged. `reg=` marks the subscribing form, `susp=` the
            // suspending one.
            const committed = diagQueryClient.getQueryData(diagLastKey)
            const kind = committed === undefined ? "susp" : "reg"
            const stackNow = (new Error().stack ?? "")
              .split("\n")
              .slice(2, 10)
              .map((line) => line.trim())
            const isRender =
              stackNow.some((f) => f.includes("createMemo")) ||
              !stackNow.some((f) => f.includes("runUserEffects"))
            const boundary = nearestBoundary()
            if (
              isRender &&
              allow(`dq|${kind}|${JSON.stringify(diagLastKey)}|${boundary}`)
            ) {
              console.error(
                `[QUERY-READ ${kind} scope=render ${boundary}] ` +
                  `key=${JSON.stringify(diagLastKey)} ` +
                  `status=${Reflect.get(target, "status")} ` +
                  `t=${Math.round(performance.now())}ms ` +
                  stackNow.join(" | ").slice(0, 300)
              )
            }
            if (committed === undefined) {
              const stack = (new Error().stack ?? "")
                .split("\n")
                .slice(2, 10)
                .map((line) => line.trim())
                .join(" | ")
              console.error(
                `[SUSPENDING-READ] key=${JSON.stringify(diagLastKey)} ` +
                  `status=${Reflect.get(target, "status")} ` +
                  `t=${Math.round(performance.now())}ms ${stack}`
              )
            }
          } catch {
            /* diagnostic only */
          }
        }
        if (prop === "data" && cacheOnly(diagLastKey)) {
          // Bisection: serve from committed cache so this read cannot
          // subscribe. Same value; no resource access.
          //
          // SELF-CHECK. Eight of the twelve keys in the group are
          // function-form (reactive): companyMembers, companyDomains,
          // companyMetrics, companyInviteLinks, companyMCPConnectionRequests,
          // companyCredits, companyUsage, companyLifecycle. When such a key
          // changes, an observer for the NEW key may not exist yet, so
          // initialData has not been written and getQueryData returns
          // undefined even though `.data` would have produced a value. That is
          // the same undefined-shaped divergence that made step 1's green
          // unattributable, arriving by a different mechanism.
          //
          // Logging it means a green is only credited when no divergence was
          // observed — rather than re-running later to find out.
          const cached = diagQueryClient.getQueryData(diagLastKey)
          if (cached === undefined) {
            const status = Reflect.get(target, "status")
            if (
              status === "success" &&
              allow(`div|${JSON.stringify(diagLastKey)}`, 5)
            ) {
              console.error(
                `[BISECT-VALUE-DIVERGENCE] key=${JSON.stringify(diagLastKey)} ` +
                  `status=${String(status)} t=${Math.round(performance.now())}ms ` +
                  `— cache empty while the query reports data; substituted ` +
                  `value differs from .data, so this run is NOT attributable`
              )
            }
          }
          return cached
        }
        return Reflect.get(target, prop, receiver)
      },
    }) as typeof diagResult
  }
  return diagResult
}
