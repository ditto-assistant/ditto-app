import {
  type QueryOptions,
  useQuery,
  useQueryClient,
  UseQueryResult,
} from "@tanstack/solid-query"
import { Accessor, createEffect, createSignal, untrack } from "solid-js"
import { z, ZodType } from "zod"
import { useAuth } from "@/hooks/useAuth"
import { allow, cacheOnly, mirrorKey, nearestBoundary } from "@/diag/boundaryId"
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
  // ROUTE 2 — validity check on the localization, not just a mechanism proof.
  //
  // untrack removes registration AND reactivity, and reactivity loss CASCADES:
  // if untracking X stops a memo re-running, a dependent query may never be
  // created or never change its key, and so never enter the pending state that
  // would have registered. Then the green is real and the attribution is not —
  // the registrant could be a query outside the untracked set entirely. Every
  // split below Group A inherits whichever reading is true, and no downstream
  // step can distinguish them because they all use the same instrument.
  //
  // This holds value and reactivity constant and removes only registration:
  // createEffect sets c.user = true BEFORE updateComputation (dev.js:246), so
  // `!Listener.user` is false on the very first run — no first-run hole — while
  // the effect body tracks normally. Seeding from an untracked read avoids a
  // frame of undefined.
  //
  //   green -> registration is the mechanism and the registrant is in A;
  //            steps 5-7 are validated
  //   red   -> step 6's green was reactivity-driven; A1/A2 rest on a cascade
  const [diagMirror, setDiagMirror] = createSignal<unknown>(undefined)
  let diagMirrorArmed = false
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
        if (prop === "data" && mirrorKey(diagLastKey)) {
          if (!diagMirrorArmed) {
            diagMirrorArmed = true
            setDiagMirror(() => untrack(() => Reflect.get(target, "data")))
            createEffect(() => {
              const next = Reflect.get(target, "data")
              setDiagMirror(() => next)
            })
          }
          return diagMirror()
        }
        if (prop === "data" && cacheOnly(diagLastKey)) {
          // STEP 4 — untrack instead of a cache read. This changes ONLY the
          // variable under test. createResource's read() (dev.js:337) registers
          // with a boundary only `if (Listener && !Listener.user && c)`, and
          // untrack sets Listener = null for the duration, so the value
          // returned is byte-identical while c.increment() and contexts.add(c)
          // never happen.
          //
          // Cache substitution produced two false signals it cannot avoid:
          // placeholderData is never written to the cache (step 1 broke three
          // scenarios), and a reactive key can change before an observer writes
          // initialData (step 3 logged a real divergence on "features").
          // untrack has neither failure mode, so BISECT-VALUE-DIVERGENCE
          // becomes unnecessary by construction rather than merely watched.
          //
          // Residual cost, unchanged from the cache method: the reactive
          // dependency is dropped too, so clause 2 of the oracle — no unrelated
          // scenario regressed — still carries the weight.
          return untrack(() => Reflect.get(target, "data"))
        }
        return Reflect.get(target, prop, receiver)
      },
    }) as typeof diagResult
  }
  return diagResult
}
