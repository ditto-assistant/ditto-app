# Architect-Gamma: Wrapper Hook Pattern for useQuery Factory

**Author**: Architect-Gamma
**Approach**: Wrapper Hook with Sensible Defaults
**Philosophy**: Make the 80% case trivial, keep the 20% possible

---

## Executive Summary

This proposal introduces `useDittoQuery` - a thin wrapper around `@tanstack/solid-query`'s `useQuery` that encapsulates common patterns:

1. **Automatic auth-gating** - Queries are disabled until user is authenticated
2. **Built-in Zod validation** - Schema parsing with type inference
3. **Unified fetch layer** - Uses `fetchWithDittoHeaders` for consistent auth/headers
4. **Smart URL building** - Support for both static URLs and userId-templated functions

The goal: **95% of hooks become 10-line wrappers** instead of 30-line boilerplate fests.

---

## Current State Analysis

### Pattern 1: Standard Authenticated Query (Most Common)

```typescript
// useUser.tsx - 15 lines of boilerplate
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

### Pattern 2: Query with userId in URL

```typescript
// useWhatsNewDismissedVersions - Similar boilerplate
export function useWhatsNewDismissedVersions(
  userID: Accessor<string | undefined>
) {
  return useQuery<string[], Error>(() => ({
    queryKey: ["whatsNewDismissedVersions", userID()],
    queryFn: async () => {
      const uid = userID()
      if (!uid) return []
      const result = await getWhatsNewDismissedVersions(uid)
      if (result instanceof Error) {
        console.error("Failed to get dismissed versions:", result)
        return []
      }
      return result
    },
    enabled: !!userID(),
    staleTime: 5 * 60 * 1000,
  }))
}
```

### Common Boilerplate Elements

| Element                        | Occurrence               | Lines Saved |
| ------------------------------ | ------------------------ | ----------- |
| `const { user } = useAuth()`   | Every authenticated hook | 1           |
| `enabled: !!authUser()?.uid`   | Every authenticated hook | 1           |
| `queryKey: ["key", userId]`    | 90% of hooks             | 1           |
| Result/Error unwrapping        | Every hook               | 6-8         |
| Zod safeParse + error handling | API layer                | 8-10        |

**Total potential savings: ~15 lines per hook**

---

## Proposed Solution: `useDittoQuery`

### Core Design Principles

1. **Convention over configuration** - Sensible defaults that "just work"
2. **Escape hatches everywhere** - Override any default when needed
3. **Type safety** - Infer return types from Zod schemas
4. **Zero breaking changes** - Can be adopted incrementally

### Implementation

````typescript
// src/lib/useDittoQuery.ts
import { useQuery, CreateQueryResult } from "@tanstack/solid-query"
import { Accessor } from "solid-js"
import { z, ZodType, ZodTypeDef } from "zod"
import { useAuth } from "@/hooks/useAuth"
import { fetchWithDittoHeaders } from "@/lib/fetch"
import { BASE_URL } from "@/firebaseConfig"

/**
 * Options for useDittoQuery - extends solid-query options with Ditto-specific features
 */
export interface DittoQueryOptions<
  TSchema extends ZodType<unknown, ZodTypeDef, unknown>,
  TData = z.infer<TSchema>,
> {
  /** Unique query key (userId is automatically appended) */
  queryKey: string | readonly unknown[]

  /**
   * URL configuration - can be:
   * - Static string: "/api/v2/users"
   * - Template function: (userId) => `/api/v2/users/${userId}`
   */
  url: string | ((userId: string) => string)

  /** Zod schema for response validation - return type is inferred from this */
  schema: TSchema

  /** HTTP method (default: "GET") */
  method?: "GET" | "POST" | "PUT" | "PATCH" | "DELETE"

  /** Request body for non-GET requests */
  body?: unknown

  /**
   * Enable/disable query (default: auto-enabled when user is authenticated)
   * - `true`: Always enabled
   * - `false`: Always disabled
   * - Accessor<boolean>: Custom reactive condition
   */
  enabled?: boolean | Accessor<boolean>

  /** Require authentication (default: true) */
  requiresAuth?: boolean

  /** Transform raw data before Zod validation */
  preprocess?: (raw: unknown) => unknown

  /** Transform validated data after Zod parsing */
  transform?: (data: z.infer<TSchema>) => TData

  /** Custom error handler for Zod validation failures */
  onValidationError?: (error: z.ZodError) => void

  /** Fallback value if query fails or returns empty */
  fallback?: TData

  // Standard solid-query options
  staleTime?: number
  gcTime?: number
  refetchOnWindowFocus?: boolean
  refetchOnMount?: boolean | "always"
  retry?: boolean | number
  retryDelay?: number | ((attemptIndex: number) => number)
}

/**
 * useDittoQuery - A wrapper around useQuery with Ditto-specific defaults
 *
 * Features:
 * - Automatic auth gating (queries disabled until user authenticated)
 * - Built-in Zod validation with type inference
 * - Unified fetch layer with auth headers
 * - Smart URL building with userId templates
 *
 * @example
 * ```tsx
 * // Simple authenticated query
 * const query = useDittoQuery({
 *   queryKey: "user",
 *   url: (userId) => `/api/v2/users/${userId}`,
 *   schema: UserSchema,
 * })
 *
 * // With all options
 * const query = useDittoQuery({
 *   queryKey: ["memories", "search", searchTerm],
 *   url: (userId) => `/api/v2/users/${userId}/memories/search?q=${searchTerm}`,
 *   schema: MemorySearchResultSchema,
 *   enabled: () => searchTerm.length > 2,
 *   staleTime: 30 * 1000,
 *   fallback: { results: [], total: 0 },
 * })
 * ```
 */
export function useDittoQuery<
  TSchema extends ZodType<unknown, ZodTypeDef, unknown>,
  TData = z.infer<TSchema>,
>(options: DittoQueryOptions<TSchema, TData>): CreateQueryResult<TData, Error> {
  const { user: authUser } = useAuth()

  // Resolve query key - always append userId for cache isolation
  const resolveQueryKey = (): readonly unknown[] => {
    const base =
      typeof options.queryKey === "string"
        ? [options.queryKey]
        : [...options.queryKey]

    if (options.requiresAuth !== false) {
      return [...base, authUser()?.uid]
    }
    return base
  }

  // Resolve enabled state
  const resolveEnabled = (): boolean => {
    // If explicitly set, use that value
    if (options.enabled !== undefined) {
      const enabledValue =
        typeof options.enabled === "function"
          ? options.enabled()
          : options.enabled

      // If auth required, also check for user
      if (options.requiresAuth !== false) {
        return enabledValue && !!authUser()?.uid
      }
      return enabledValue
    }

    // Default: enabled when user is authenticated (if auth required)
    if (options.requiresAuth !== false) {
      return !!authUser()?.uid
    }

    return true
  }

  // Build the full URL
  const buildUrl = (): string => {
    const userId = authUser()?.uid

    if (typeof options.url === "function") {
      if (!userId) {
        throw new Error(
          "URL builder requires userId but user is not authenticated"
        )
      }
      const path = options.url(userId)
      // Handle both absolute URLs and relative paths
      return path.startsWith("http") ? path : `${BASE_URL}${path}`
    }

    // Static URL
    const path = options.url
    return path.startsWith("http") ? path : `${BASE_URL}${path}`
  }

  return useQuery<TData, Error>(() => ({
    queryKey: resolveQueryKey(),

    queryFn: async (): Promise<TData> => {
      const url = buildUrl()

      // Use fetchWithDittoHeaders for consistent auth/headers
      const response = await fetchWithDittoHeaders(
        typeof options.url === "function" ? options.url : url,
        {
          method: options.method ?? "GET",
          headers: {
            "Content-Type": "application/json",
          },
          body: options.body ? JSON.stringify(options.body) : undefined,
        }
      )

      // Handle non-OK responses
      if (!response.ok) {
        if (response.status === 401) {
          throw new Error("User not authenticated")
        }
        const errorText = await response.text().catch(() => "Unknown error")
        throw new Error(`HTTP ${response.status}: ${errorText}`)
      }

      // Parse JSON response
      const rawData: unknown = await response.json()

      // Optional preprocessing
      const preprocessed = options.preprocess
        ? options.preprocess(rawData)
        : rawData

      // Zod validation
      const parseResult = options.schema.safeParse(preprocessed)

      if (!parseResult.success) {
        // Call custom error handler if provided
        options.onValidationError?.(parseResult.error)

        console.error(
          `[useDittoQuery] Zod validation failed for ${options.queryKey}:`,
          parseResult.error.flatten()
        )

        // Return fallback if provided
        if (options.fallback !== undefined) {
          return options.fallback as TData
        }

        throw new Error(
          `Invalid data received from API: ${parseResult.error.message}`
        )
      }

      // Optional transformation
      const result = options.transform
        ? options.transform(parseResult.data)
        : (parseResult.data as TData)

      return result
    },

    enabled: resolveEnabled(),
    staleTime: options.staleTime,
    gcTime: options.gcTime,
    refetchOnWindowFocus: options.refetchOnWindowFocus,
    refetchOnMount: options.refetchOnMount,
    retry: options.retry,
    retryDelay: options.retryDelay,
  }))
}

/**
 * Helper type for extracting the data type from a useDittoQuery result
 */
export type DittoQueryData<T> =
  T extends CreateQueryResult<infer D, Error> ? D : never
````

---

## Usage Examples

### Before/After Comparison

#### Example 1: useUser (Simple Authenticated Query)

**Before (31 lines across 2 files):**

```typescript
// src/api/getUser.ts (partial - 35 lines total)
export async function getUser(): Promise<Result<User>> {
  try {
    const response = await fetchWithDittoHeaders(
      (userID) => `${BASE_URL}/api/v2/users/${userID}`,
      { method: "GET", headers: { "Content-Type": "application/json" } }
    )
    if (response.status === 401) return { err: "User not logged in" }
    if (response.ok) {
      const rawData: unknown = await response.json()
      const result = UserSchema.safeParse(rawData)
      if (result.success) return { ok: result.data }
      else {
        console.error("Zod validation error:", result.error.flatten())
        return { err: `Invalid user data. Error: ${result.error.message}` }
      }
    } else {
      return { err: `Unable to fetch user data. Error: ${response.status}` }
    }
  } catch (error) {
    console.error("Fetch error:", error)
    return { err: `Unable to fetch user data. Error: ${error}` }
  }
}

// src/hooks/useUser.tsx (16 lines)
export function useUser() {
  const { user: authUser } = useAuth()
  return useQuery<User, Error>(() => ({
    queryKey: ["user", authUser()?.uid],
    queryFn: async () => {
      const result = await getUser()
      if (result.err) throw new Error(result.err)
      if (!result.ok) throw new Error("No data returned")
      return result.ok
    },
    enabled: !!authUser()?.uid,
    staleTime: 10 * 60 * 1000,
  }))
}
```

**After (11 lines in single file):**

```typescript
// src/hooks/useUser.tsx
import { useDittoQuery } from "@/lib/useDittoQuery"
import { UserSchema, User } from "@/api/getUser"

export function useUser() {
  return useDittoQuery({
    queryKey: "user",
    url: (userId) => `/api/v2/users/${userId}`,
    schema: UserSchema,
    staleTime: 10 * 60 * 1000,
  })
}

// Type is automatically inferred as CreateQueryResult<User, Error>
```

**Savings: 20+ lines (64% reduction)**

---

#### Example 2: useMemoryCount (Query with Event Listeners)

**Before (35 lines):**

```typescript
export function useMemoryCount(): MemoryCountData {
  const { user } = useAuth()
  const queryClient = useQueryClient()

  const query = useQuery<ConversationCountResponse, Error>(() => ({
    queryKey: ["memory-count", user()?.uid],
    queryFn: async (): Promise<ConversationCountResponse> => {
      if (!user()?.uid) throw new Error("User not authenticated")
      const result = await getConversationCount()
      if (result instanceof Error) throw result
      return result
    },
    enabled: !!user()?.uid,
    staleTime: 5 * 1000,
    refetchOnWindowFocus: false,
    refetchOnMount: false,
  }))

  createEffect(() => {
    const handleMemoryUpdate = () => {
      queryClient.invalidateQueries({ queryKey: ["memory-count", user()?.uid] })
    }
    if (user()?.uid) {
      return onMemoryUpdated(handleMemoryUpdate)
    }
  })

  return {
    get count() {
      return query.data?.count ?? 0
    },
    get loading() {
      return query.isLoading
    },
    get error() {
      return query.error?.message ?? null
    },
    refetch: () =>
      queryClient.invalidateQueries({
        queryKey: ["memory-count", user()?.uid],
      }),
  }
}
```

**After (28 lines - maintains custom logic):**

```typescript
import { useDittoQuery } from "@/lib/useDittoQuery"
import { createEffect } from "solid-js"
import { useQueryClient } from "@tanstack/solid-query"
import { ConversationCountSchema } from "@/api/userContent"
import { useAuth } from "./useAuth"
import { onMemoryUpdated } from "@/lib/memoryEvents"

export function useMemoryCount() {
  const { user } = useAuth()
  const queryClient = useQueryClient()

  const query = useDittoQuery({
    queryKey: "memory-count",
    url: (userId) => `/api/v2/users/${userId}/conversations/count`,
    schema: ConversationCountSchema,
    staleTime: 5 * 1000,
    refetchOnWindowFocus: false,
    refetchOnMount: false,
    fallback: { count: 0 },
  })

  // Custom event listener logic - preserved as-is
  createEffect(() => {
    if (user()?.uid) {
      return onMemoryUpdated(() => {
        queryClient.invalidateQueries({
          queryKey: ["memory-count", user()?.uid],
        })
      })
    }
  })

  return {
    get count() {
      return query.data?.count ?? 0
    },
    get loading() {
      return query.isLoading
    },
    get error() {
      return query.error?.message ?? null
    },
    refetch: () =>
      queryClient.invalidateQueries({
        queryKey: ["memory-count", user()?.uid],
      }),
  }
}
```

**Savings: 7 lines (20% reduction) + cleaner separation of concerns**

---

#### Example 3: Public Query (No Auth Required)

```typescript
// Fetching public app config - no authentication needed
export function useAppConfig() {
  return useDittoQuery({
    queryKey: "app-config",
    url: "/api/v1/config",
    schema: AppConfigSchema,
    requiresAuth: false, // <-- Escape hatch
    staleTime: 60 * 60 * 1000, // 1 hour
  })
}
```

---

#### Example 4: Query with Custom Enabled Logic

```typescript
// Search query - only runs when search term is long enough
export function useMemorySearch(searchTerm: Accessor<string>) {
  return useDittoQuery({
    queryKey: ["memory-search", searchTerm()],
    url: (userId) =>
      `/api/v2/users/${userId}/memories/search?q=${encodeURIComponent(searchTerm())}`,
    schema: MemorySearchResultSchema,
    enabled: () => searchTerm().length >= 3, // <-- Custom condition
    staleTime: 30 * 1000,
    fallback: { results: [], total: 0 },
  })
}
```

---

#### Example 5: Query with Data Transformation

```typescript
// API returns { items: User[] } but we want just the array
export function useTeamMembers(teamId: string) {
  return useDittoQuery({
    queryKey: ["team-members", teamId],
    url: (userId) => `/api/v2/teams/${teamId}/members`,
    schema: z.object({
      items: z.array(UserSchema),
      total: z.number(),
    }),
    transform: (data) => data.items, // <-- Extract just the array
  })
}
```

---

## Advanced Patterns

### Pattern A: Composing with Mutations

```typescript
// The wrapper doesn't change mutation patterns - use alongside
export function useUserWithMutations() {
  const query = useDittoQuery({
    queryKey: "user",
    url: (userId) => `/api/v2/users/${userId}`,
    schema: UserSchema,
  })

  const mutation = useMutation(() => ({
    mutationFn: updateUser,
    onSuccess: () => {
      // Invalidate handled normally
      queryClient.invalidateQueries({ queryKey: ["user"] })
    },
  }))

  return { query, mutation }
}
```

### Pattern B: Prefetching Support

```typescript
// For prefetchQueries.ts integration
export function prefetchUser(queryClient: QueryClient, userId: string) {
  return queryClient.prefetchQuery({
    queryKey: ["user", userId],
    queryFn: async () => {
      const response = await fetchWithDittoHeaders(
        `${BASE_URL}/api/v2/users/${userId}`
      )
      const data = await response.json()
      return UserSchema.parse(data)
    },
  })
}
```

### Pattern C: Type-Safe Query Keys

```typescript
// For strict query key management, use a factory
export const queryKeys = {
  user: (userId: string) => ["user", userId] as const,
  memories: {
    all: (userId: string) => ["memories", userId] as const,
    search: (userId: string, term: string) =>
      ["memories", userId, "search", term] as const,
  },
} as const

// Usage
const query = useDittoQuery({
  queryKey: queryKeys.user(authUser()?.uid!),
  // ...
})
```

---

## Migration Strategy

### Phase 1: Non-Breaking Introduction (Week 1)

1. Add `useDittoQuery` to `src/lib/`
2. Write comprehensive tests
3. Document in CLAUDE.md
4. Convert 2-3 simple hooks as proof of concept

### Phase 2: Gradual Adoption (Week 2-3)

1. Convert hooks file-by-file (prioritize by boilerplate ratio)
2. Keep API functions in `src/api/` - they may be used by mutations
3. Update as bugs are found/features requested

### Phase 3: Cleanup (Week 4)

1. Identify orphaned API functions (only used by converted queries)
2. Inline Zod schemas directly in hooks where appropriate
3. Remove unused Result-pattern wrappers

---

## Edge Cases & Escape Hatches

| Scenario                         | Solution                                              |
| -------------------------------- | ----------------------------------------------------- |
| No auth required                 | `requiresAuth: false`                                 |
| Custom enabled logic             | `enabled: () => customCondition()`                    |
| Different HTTP method            | `method: "POST"`                                      |
| Request body                     | `body: { key: value }`                                |
| Pre-process response             | `preprocess: (raw) => raw.data`                       |
| Transform after validation       | `transform: (data) => data.items`                     |
| Custom validation error handling | `onValidationError: (error) => reportToSentry(error)` |
| Fallback on error                | `fallback: { items: [] }`                             |
| Complex query keys               | `queryKey: ["items", filters.category, filters.page]` |

---

## Comparison with Alternative Approaches

### vs. Factory Pattern (createDittoQuery)

| Aspect           | Wrapper Hook   | Factory         |
| ---------------- | -------------- | --------------- |
| Runtime behavior | Single wrapper | Generates hooks |
| Type inference   | Excellent      | Can be complex  |
| Learning curve   | Minimal        | Higher          |
| Flexibility      | Very high      | Medium          |
| Tree-shaking     | N/A            | Slightly better |

**Verdict**: Wrapper is simpler and equally powerful for this use case.

### vs. Full Code Generation

| Aspect        | Wrapper Hook | Code Gen       |
| ------------- | ------------ | -------------- |
| Setup cost    | Zero         | High (tooling) |
| Maintenance   | Low          | Medium         |
| Customization | Inline       | Regenerate     |
| Type safety   | Zod-based    | Schema-based   |

**Verdict**: Code gen is overkill for ~20 hooks.

---

## Risks & Mitigations

| Risk             | Mitigation                              |
| ---------------- | --------------------------------------- |
| Learning curve   | Comprehensive docs + examples           |
| Hidden behavior  | Explicit option names, console warnings |
| Performance      | Same as raw useQuery (thin wrapper)     |
| Breaking changes | Versioned options object                |
| Over-abstraction | Keep escape hatches prominent           |

---

## Conclusion

`useDittoQuery` offers the best balance of:

- **Simplicity**: One pattern to learn, covers 95% of cases
- **Type Safety**: Full Zod integration with automatic inference
- **Flexibility**: Every default can be overridden
- **Adoption**: Incremental migration, no breaking changes

The wrapper approach treats `useQuery` as the low-level primitive it is, adding a sensible defaults layer that removes boilerplate while preserving full control.

---

## Appendix: Complete Type Definitions

```typescript
// Full type definitions for reference
import { CreateQueryResult } from "@tanstack/solid-query"
import { Accessor } from "solid-js"
import { z, ZodType, ZodTypeDef } from "zod"

export interface DittoQueryOptions<
  TSchema extends ZodType<unknown, ZodTypeDef, unknown>,
  TData = z.infer<TSchema>,
> {
  queryKey: string | readonly unknown[]
  url: string | ((userId: string) => string)
  schema: TSchema
  method?: "GET" | "POST" | "PUT" | "PATCH" | "DELETE"
  body?: unknown
  enabled?: boolean | Accessor<boolean>
  requiresAuth?: boolean
  preprocess?: (raw: unknown) => unknown
  transform?: (data: z.infer<TSchema>) => TData
  onValidationError?: (error: z.ZodError) => void
  fallback?: TData
  staleTime?: number
  gcTime?: number
  refetchOnWindowFocus?: boolean
  refetchOnMount?: boolean | "always"
  retry?: boolean | number
  retryDelay?: number | ((attemptIndex: number) => number)
}

export function useDittoQuery<
  TSchema extends ZodType<unknown, ZodTypeDef, unknown>,
  TData = z.infer<TSchema>,
>(options: DittoQueryOptions<TSchema, TData>): CreateQueryResult<TData, Error>

export type DittoQueryData<T> =
  T extends CreateQueryResult<infer D, Error> ? D : never
```
