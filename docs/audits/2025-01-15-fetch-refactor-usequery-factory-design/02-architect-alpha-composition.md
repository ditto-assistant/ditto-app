# Architect-Alpha: Composition-Based Query Factory Design

**Agent**: Architect-Alpha (API Design Specialist - Composition Pattern)
**Date**: 2025-01-15
**Focus**: Function composition approach to reduce useQuery boilerplate

---

## Executive Summary

This proposal presents a **composition-based** approach to reducing boilerplate in Solid Query hooks. Rather than creating a single abstraction that handles everything, we build small, composable primitives that can be combined explicitly. This prioritizes flexibility, type safety, and explicit control over magic.

---

## Current State Analysis

### Patterns Observed

After analyzing the codebase, I identified these recurring patterns:

**1. Auth-gated queries** (`useUser.tsx`, `useMemoryCount.tsx`):

```typescript
const { user: authUser } = useAuth()
return useQuery(() => ({
  queryKey: ["user", authUser()?.uid],
  queryFn: async () => {
    /* ... */
  },
  enabled: !!authUser()?.uid,
}))
```

**2. URL templates with userId** (`getUser.ts`, `userContent.ts`):

```typescript
const response = await fetchWithDittoHeaders(
  (userID) => `${BASE_URL}/api/v2/users/${userID}`,
  { method: "GET" }
)
```

**3. fetchWithDittoHeaders integration** - All API calls use this wrapper

**4. Result type unwrapping** (`useUser.tsx`, `useSubscriptionTiers.tsx`):

```typescript
const result = await getUser()
if (result.err) throw new Error(result.err)
if (!result.ok) throw new Error("No data returned")
return result.ok
```

**5. Zod validation** (`getUser.ts`, `userContent.ts`):

```typescript
const result = UserSchema.safeParse(rawData)
if (result.success) return { ok: result.data }
else return { err: `Invalid data: ${result.error.message}` }
```

### Boilerplate Cost

A typical auth-gated query with validation requires ~20-30 lines of repetitive code:

- Auth context access
- Enabled check
- URL construction
- Header management
- Result unwrapping
- Error transformation

---

## Composition-Based Design

### Philosophy

Instead of a monolithic factory, we create **small, focused functions** that each do one thing well. Users compose them explicitly based on their needs.

### Core Primitives

#### 1. `createAuthenticatedFetcher` - Fetcher with Auth Headers

```typescript
// src/lib/query/fetchers.ts
import { z } from "zod"
import { fetchWithDittoHeaders } from "@/lib/fetch"

/**
 * Creates a fetcher function that handles auth headers and response parsing.
 * This is the lowest-level building block - just fetch + parse.
 */
export function createAuthenticatedFetcher<T>(
  urlBuilder: string | ((userId: string) => string),
  schema: z.ZodType<T>,
  options: RequestInit = {}
): () => Promise<T> {
  return async () => {
    const response = await fetchWithDittoHeaders(urlBuilder, {
      method: "GET",
      headers: { "Content-Type": "application/json" },
      ...options,
    })

    if (response.status === 401) {
      throw new Error("User not logged in")
    }

    if (!response.ok) {
      const errorText = await response.text()
      throw new Error(`HTTP ${response.status}: ${errorText}`)
    }

    const data = await response.json()
    const result = schema.safeParse(data)

    if (!result.success) {
      console.error("Validation error:", result.error.flatten())
      throw new Error(`Invalid response: ${result.error.message}`)
    }

    return result.data
  }
}
```

#### 2. `unwrapResult` - Result Type Handler

```typescript
// src/lib/query/result.ts
import { Result } from "@/types/common"

/**
 * Converts a Result<T> to a throwing Promise<T>.
 * Use when you have an API function that returns Result<T>
 * and want to use it with Solid Query.
 */
export function unwrapResult<T>(result: Result<T>): T {
  if (result.err) {
    throw new Error(result.err)
  }
  if (!result.ok) {
    throw new Error("No data returned")
  }
  return result.ok
}

/**
 * Wraps an async function that returns Result<T>
 * into one that throws on error.
 */
export function toThrowingFn<T, Args extends unknown[]>(
  fn: (...args: Args) => Promise<Result<T>>
): (...args: Args) => Promise<T> {
  return async (...args: Args) => {
    const result = await fn(...args)
    return unwrapResult(result)
  }
}

/**
 * Wraps an async function that returns T | Error
 * into one that throws the Error.
 */
export function throwOnError<T, Args extends unknown[]>(
  fn: (...args: Args) => Promise<T | Error>
): (...args: Args) => Promise<T> {
  return async (...args: Args) => {
    const result = await fn(...args)
    if (result instanceof Error) {
      throw result
    }
    return result
  }
}
```

#### 3. `createAuthGatedQuery` - Query with Auth Dependency

```typescript
// src/lib/query/auth.ts
import { useQuery, CreateQueryResult } from "@tanstack/solid-query"
import { Accessor } from "solid-js"
import { useAuth } from "@/hooks/useAuth"

type AuthQueryOptions<T> = {
  queryKey: (userId: string) => unknown[]
  queryFn: () => Promise<T>
  staleTime?: number
  gcTime?: number
  refetchOnWindowFocus?: boolean
  refetchOnMount?: boolean
}

/**
 * Creates a query that only runs when the user is authenticated.
 * Automatically includes userId in the query key for cache isolation.
 */
export function createAuthGatedQuery<T>(
  options: AuthQueryOptions<T>
): CreateQueryResult<T, Error> {
  const { user } = useAuth()

  return useQuery<T, Error>(() => ({
    queryKey: options.queryKey(user()?.uid ?? ""),
    queryFn: options.queryFn,
    enabled: !!user()?.uid,
    staleTime: options.staleTime,
    gcTime: options.gcTime,
    refetchOnWindowFocus: options.refetchOnWindowFocus,
    refetchOnMount: options.refetchOnMount,
  }))
}
```

#### 4. `createValidatedFetch` - Fetch + Validate Pipeline

```typescript
// src/lib/query/validated.ts
import { z } from "zod"
import { fetchWithDittoHeaders } from "@/lib/fetch"
import { Result } from "@/types/common"

type FetchConfig = {
  method?: "GET" | "POST" | "PUT" | "PATCH" | "DELETE"
  headers?: Record<string, string>
  body?: unknown
}

/**
 * Creates a validated fetch function that returns Result<T>.
 * Composable with toThrowingFn for use in queries.
 */
export function createValidatedFetch<T>(
  urlBuilder: string | ((userId: string) => string),
  schema: z.ZodType<T>,
  config: FetchConfig = {}
): () => Promise<Result<T>> {
  return async () => {
    try {
      const response = await fetchWithDittoHeaders(urlBuilder, {
        method: config.method ?? "GET",
        headers: {
          "Content-Type": "application/json",
          ...config.headers,
        },
        body: config.body ? JSON.stringify(config.body) : undefined,
      })

      if (response.status === 401) {
        return { err: "User not logged in" }
      }

      if (!response.ok) {
        const errorText = await response.text()
        return { err: `HTTP ${response.status}: ${errorText}` }
      }

      const data = await response.json()
      const result = schema.safeParse(data)

      if (!result.success) {
        console.error("Validation error:", result.error.flatten())
        return { err: `Invalid response: ${result.error.message}` }
      }

      return { ok: result.data }
    } catch (error) {
      const message = error instanceof Error ? error.message : "Unknown error"
      return { err: message }
    }
  }
}
```

---

## Composition Examples

### Example 1: Simple Auth-Gated Query (Before/After)

**Before** (`useUser.tsx` - 17 lines):

```typescript
export function useUser() {
  const { user: authUser } = useAuth()

  return useQuery<User, Error>(() => ({
    queryKey: ["user", authUser()?.uid],
    queryFn: async () => {
      const result = await getUser()
      if (result.err) {
        throw new Error(result.err)
      }
      if (!result.ok) {
        throw new Error("No data returned")
      }
      return result.ok
    },
    enabled: !!authUser()?.uid,
    staleTime: 10 * 60 * 1000,
  }))
}
```

**After** (7 lines):

```typescript
import { createAuthGatedQuery } from "@/lib/query/auth"
import { toThrowingFn } from "@/lib/query/result"
import { getUser } from "@/api/getUser"

export function useUser() {
  return createAuthGatedQuery({
    queryKey: (uid) => ["user", uid],
    queryFn: toThrowingFn(getUser),
    staleTime: 10 * 60 * 1000,
  })
}
```

### Example 2: Query with Custom Fetcher

**Before** (`useMemoryCount.tsx` - 20+ lines):

```typescript
export function useMemoryCount() {
  const { user } = useAuth()
  const queryClient = useQueryClient()

  const query = useQuery<ConversationCountResponse, Error>(() => ({
    queryKey: ["memory-count", user()?.uid],
    queryFn: async (): Promise<ConversationCountResponse> => {
      if (!user()?.uid) {
        throw new Error("User not authenticated")
      }
      const result = await getConversationCount()
      if (result instanceof Error) {
        throw result
      }
      return result
    },
    enabled: !!user()?.uid,
    staleTime: 5 * 1000,
    refetchOnWindowFocus: false,
    refetchOnMount: false,
  }))
  // ... event listeners
}
```

**After** (12 lines):

```typescript
import { createAuthGatedQuery } from "@/lib/query/auth"
import { throwOnError } from "@/lib/query/result"
import { getConversationCount } from "@/api/userContent"

export function useMemoryCount() {
  const query = createAuthGatedQuery({
    queryKey: (uid) => ["memory-count", uid],
    queryFn: throwOnError(getConversationCount),
    staleTime: 5 * 1000,
    refetchOnWindowFocus: false,
    refetchOnMount: false,
  })
  // ... event listeners remain unchanged
}
```

### Example 3: Inline Schema Validation

For one-off queries where you want to define the schema inline:

```typescript
import { z } from "zod"
import { createAuthenticatedFetcher } from "@/lib/query/fetchers"
import { createAuthGatedQuery } from "@/lib/query/auth"
import { BASE_URL } from "@/firebaseConfig"

const StatsSchema = z.object({
  totalMessages: z.number(),
  totalMemories: z.number(),
  lastActive: z.coerce.date(),
})

export function useUserStats() {
  return createAuthGatedQuery({
    queryKey: (uid) => ["user-stats", uid],
    queryFn: createAuthenticatedFetcher(
      (uid) => `${BASE_URL}/api/v2/users/${uid}/stats`,
      StatsSchema
    ),
    staleTime: 60 * 1000,
  })
}
```

### Example 4: Non-Auth Query (Public Data)

For queries that don't require authentication:

```typescript
import { useQuery } from "@tanstack/solid-query"
import { createValidatedFetch } from "@/lib/query/validated"
import { toThrowingFn } from "@/lib/query/result"
import { SubscriptionTiersSchema } from "@/api/subscriptions"
import { BASE_URL } from "@/firebaseConfig"

const fetchTiers = createValidatedFetch(
  `${BASE_URL}/api/v1/subscription-tiers`,
  SubscriptionTiersSchema
)

export function useSubscriptionTiers() {
  return useQuery(() => ({
    queryKey: ["subscriptionTiers"],
    queryFn: toThrowingFn(fetchTiers),
  }))
}
```

---

## Full Implementation

### File Structure

```
src/lib/query/
  index.ts           # Re-exports all utilities
  fetchers.ts        # createAuthenticatedFetcher
  result.ts          # unwrapResult, toThrowingFn, throwOnError
  auth.ts            # createAuthGatedQuery
  validated.ts       # createValidatedFetch
```

### `src/lib/query/index.ts`

```typescript
// Composition primitives for building Solid Query hooks
export { createAuthenticatedFetcher } from "./fetchers"
export { unwrapResult, toThrowingFn, throwOnError } from "./result"
export { createAuthGatedQuery } from "./auth"
export { createValidatedFetch } from "./validated"
```

### `src/lib/query/fetchers.ts`

````typescript
import { z } from "zod"
import { fetchWithDittoHeaders } from "@/lib/fetch"

type FetcherOptions = {
  method?: "GET" | "POST" | "PUT" | "PATCH" | "DELETE"
  headers?: Record<string, string>
}

/**
 * Creates a fetcher function that handles auth headers and response parsing.
 *
 * Usage:
 * ```ts
 * const fetchUser = createAuthenticatedFetcher(
 *   (uid) => `/api/v2/users/${uid}`,
 *   UserSchema
 * )
 * ```
 */
export function createAuthenticatedFetcher<T>(
  urlBuilder: string | ((userId: string) => string),
  schema: z.ZodType<T>,
  options: FetcherOptions = {}
): () => Promise<T> {
  return async () => {
    const response = await fetchWithDittoHeaders(urlBuilder, {
      method: options.method ?? "GET",
      headers: {
        "Content-Type": "application/json",
        ...options.headers,
      },
    })

    if (response.status === 401) {
      throw new Error("User not logged in")
    }

    if (!response.ok) {
      const errorText = await response.text()
      throw new Error(`HTTP ${response.status}: ${errorText}`)
    }

    const data = await response.json()
    const result = schema.safeParse(data)

    if (!result.success) {
      console.error("Zod validation error:", result.error.flatten())
      throw new Error(`Invalid response: ${result.error.message}`)
    }

    return result.data
  }
}

/**
 * Creates a fetcher with body payload for POST/PUT/PATCH requests.
 */
export function createAuthenticatedMutator<T, TBody>(
  urlBuilder: string | ((userId: string) => string),
  schema: z.ZodType<T>,
  method: "POST" | "PUT" | "PATCH" = "POST"
): (body: TBody) => Promise<T> {
  return async (body: TBody) => {
    const response = await fetchWithDittoHeaders(urlBuilder, {
      method,
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    })

    if (response.status === 401) {
      throw new Error("User not logged in")
    }

    if (!response.ok) {
      const errorText = await response.text()
      throw new Error(`HTTP ${response.status}: ${errorText}`)
    }

    // Handle 204 No Content
    if (response.status === 204) {
      return {} as T
    }

    const data = await response.json()
    const result = schema.safeParse(data)

    if (!result.success) {
      console.error("Zod validation error:", result.error.flatten())
      throw new Error(`Invalid response: ${result.error.message}`)
    }

    return result.data
  }
}
````

### `src/lib/query/result.ts`

````typescript
import { Result } from "@/types/common"

/**
 * Converts a Result<T> to T, throwing on error.
 *
 * Usage:
 * ```ts
 * const result = await getUser()
 * const user = unwrapResult(result) // throws if err
 * ```
 */
export function unwrapResult<T>(result: Result<T>): T {
  if (result.err) {
    throw new Error(result.err)
  }
  if (result.ok === undefined) {
    throw new Error("No data returned")
  }
  return result.ok
}

/**
 * Wraps an async function returning Result<T>
 * into one that throws on error.
 *
 * Usage:
 * ```ts
 * const throwingGetUser = toThrowingFn(getUser)
 * const user = await throwingGetUser() // throws if err
 * ```
 */
export function toThrowingFn<T, Args extends unknown[]>(
  fn: (...args: Args) => Promise<Result<T>>
): (...args: Args) => Promise<T> {
  return async (...args: Args) => {
    const result = await fn(...args)
    return unwrapResult(result)
  }
}

/**
 * Wraps an async function returning T | Error
 * into one that throws the Error.
 *
 * Usage:
 * ```ts
 * const throwing = throwOnError(getConversationCount)
 * const count = await throwing() // throws if Error
 * ```
 */
export function throwOnError<T, Args extends unknown[]>(
  fn: (...args: Args) => Promise<T | Error>
): (...args: Args) => Promise<T> {
  return async (...args: Args) => {
    const result = await fn(...args)
    if (result instanceof Error) {
      throw result
    }
    return result
  }
}
````

### `src/lib/query/auth.ts`

````typescript
import { useQuery, CreateQueryResult } from "@tanstack/solid-query"
import { useAuth } from "@/hooks/useAuth"

type AuthQueryOptions<T> = {
  /** Query key factory - receives userId for cache isolation */
  queryKey: (userId: string) => unknown[]
  /** Async function to fetch data */
  queryFn: () => Promise<T>
  /** Time before data is considered stale (ms) */
  staleTime?: number
  /** Time before inactive queries are garbage collected (ms) */
  gcTime?: number
  /** Refetch when window regains focus */
  refetchOnWindowFocus?: boolean
  /** Refetch when component remounts */
  refetchOnMount?: boolean
}

/**
 * Creates a query that only runs when the user is authenticated.
 *
 * Features:
 * - Automatic enabled: !!userId check
 * - userId included in query key for cache isolation
 * - Full access to query options
 *
 * Usage:
 * ```ts
 * export function useUser() {
 *   return createAuthGatedQuery({
 *     queryKey: (uid) => ["user", uid],
 *     queryFn: toThrowingFn(getUser),
 *     staleTime: 10 * 60 * 1000,
 *   })
 * }
 * ```
 */
export function createAuthGatedQuery<T>(
  options: AuthQueryOptions<T>
): CreateQueryResult<T, Error> {
  const { user } = useAuth()

  return useQuery<T, Error>(() => {
    const uid = user()?.uid

    return {
      queryKey: options.queryKey(uid ?? ""),
      queryFn: options.queryFn,
      enabled: !!uid,
      staleTime: options.staleTime,
      gcTime: options.gcTime,
      refetchOnWindowFocus: options.refetchOnWindowFocus,
      refetchOnMount: options.refetchOnMount,
    }
  })
}
````

### `src/lib/query/validated.ts`

````typescript
import { z } from "zod"
import { fetchWithDittoHeaders } from "@/lib/fetch"
import { Result } from "@/types/common"

type FetchConfig = {
  method?: "GET" | "POST" | "PUT" | "PATCH" | "DELETE"
  headers?: Record<string, string>
  body?: unknown
}

/**
 * Creates a validated fetch function that returns Result<T>.
 * Useful when you want explicit error handling rather than exceptions.
 *
 * Compose with toThrowingFn for use in Solid Query:
 * ```ts
 * const fetchUser = createValidatedFetch(url, UserSchema)
 * const throwingFetch = toThrowingFn(fetchUser)
 * ```
 */
export function createValidatedFetch<T>(
  urlBuilder: string | ((userId: string) => string),
  schema: z.ZodType<T>,
  config: FetchConfig = {}
): () => Promise<Result<T>> {
  return async () => {
    try {
      const response = await fetchWithDittoHeaders(urlBuilder, {
        method: config.method ?? "GET",
        headers: {
          "Content-Type": "application/json",
          ...config.headers,
        },
        body: config.body ? JSON.stringify(config.body) : undefined,
      })

      if (response.status === 401) {
        return { err: "User not logged in" }
      }

      if (!response.ok) {
        const errorText = await response.text()
        return { err: `HTTP ${response.status}: ${errorText}` }
      }

      const data = await response.json()
      const result = schema.safeParse(data)

      if (!result.success) {
        console.error("Validation error:", result.error.flatten())
        return { err: `Invalid response: ${result.error.message}` }
      }

      return { ok: result.data }
    } catch (error) {
      const message = error instanceof Error ? error.message : "Unknown error"
      return { err: message }
    }
  }
}
````

---

## Comparison: Composition vs Builder/Config Patterns

| Aspect               | Composition                          | Builder/Config                     |
| -------------------- | ------------------------------------ | ---------------------------------- |
| **Learning curve**   | Gradual - learn primitives as needed | Steeper - must understand full API |
| **Flexibility**      | High - combine primitives freely     | Limited to supported options       |
| **Type safety**      | Excellent - each function typed      | Can be complex with generics       |
| **Debugging**        | Easy - clear function boundaries     | Harder - must understand internals |
| **Bundle size**      | Tree-shakeable                       | Often all-or-nothing               |
| **Explicit control** | Full visibility                      | Hidden in abstraction              |

---

## Migration Strategy

### Phase 1: Add Utilities (No Breaking Changes)

1. Create `src/lib/query/` directory
2. Add utility functions
3. Export from index

### Phase 2: Migrate Simple Hooks

1. Start with `useUser`, `useSubscriptionTiers`
2. Verify behavior matches
3. Update tests if any

### Phase 3: Migrate Complex Hooks

1. Hooks with event listeners (`useMemoryCount`)
2. Hooks with mutations (`useModelPreferences`)
3. Paginated queries (may need additional utilities)

### Phase 4: Document Patterns

1. Update API CLAUDE.md with new patterns
2. Add JSDoc examples to utilities
3. Create migration guide for remaining hooks

---

## Advantages of Composition Approach

1. **No magic** - Every piece is visible and explicit
2. **Type-safe** - Each function has clear input/output types
3. **Tree-shakeable** - Only import what you use
4. **Testable** - Each utility can be tested in isolation
5. **Debuggable** - Clear stack traces, no hidden layers
6. **Flexible** - Combine primitives for any use case
7. **Incremental** - Adopt one utility at a time

---

## Potential Extensions

### `createAuthGatedMutation`

```typescript
export function createAuthGatedMutation<T, TVariables>(options: {
  mutationFn: (variables: TVariables) => Promise<T>
  onSuccess?: (data: T) => void
  onError?: (error: Error) => void
  invalidateKeys?: string[][]
})
```

### `createPaginatedAuthQuery`

Extend `createPaginatedQuery` with auth gating:

```typescript
export function createPaginatedAuthQuery<T>(
  queryKey: string,
  fetcher: (params: PageParams) => Promise<PaginatedResult<T>>,
  options?: { pageSize?: number }
)
```

---

## Conclusion

The composition approach provides **maximum flexibility with minimum magic**. Each primitive does one thing well:

- `createAuthenticatedFetcher` - Fetch + validate
- `toThrowingFn` / `throwOnError` - Error transformation
- `createAuthGatedQuery` - Auth-dependent queries
- `createValidatedFetch` - Fetch returning Result<T>

Together, they reduce boilerplate by 50-70% while keeping the code explicit, type-safe, and debuggable. The approach is also backwards-compatible - existing hooks continue to work during migration.
