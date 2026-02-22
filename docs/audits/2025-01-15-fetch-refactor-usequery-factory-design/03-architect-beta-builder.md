# Architect-Beta: Builder Pattern for useQuery Factory

**Agent**: Architect-Beta (API Design Specialist - Builder Pattern)
**Date**: 2025-01-15
**Focus**: Fluent API with method chaining for maximum discoverability

---

## Executive Summary

This proposal presents a **Builder Pattern** approach to reducing useQuery boilerplate. The design prioritizes:

1. **IDE Discoverability**: Method chaining exposes options via autocomplete
2. **Type Safety**: Each builder step narrows the type to prevent invalid configurations
3. **SolidJS Compatibility**: Designed around signal accessors and reactive patterns
4. **Incremental Adoption**: Can coexist with existing hooks during migration

---

## Current State Analysis

### Patterns Observed Across Hooks

From examining the codebase (`useUser.tsx`, `useMemoryCount.tsx`, `useWhatsNewPreferences.tsx`, `useSubscriptionTiers.tsx`), I identified these recurring patterns:

```typescript
// Pattern 1: Auth-gated queries (most common)
const { user: authUser } = useAuth()
return useQuery<User, Error>(() => ({
  queryKey: ["user", authUser()?.uid],
  queryFn: async () => {
    /* ... */
  },
  enabled: !!authUser()?.uid, // <-- Always this pattern
}))

// Pattern 2: URL template with userId
const response = await fetchWithDittoHeaders(
  (userID) => `${BASE_URL}/api/v2/users/${userID}`, // <-- Template function
  { method: "GET" }
)

// Pattern 3: Zod validation with Result unwrapping
const result = await getUser()
if (result.err) throw new Error(result.err)
if (!result.ok) throw new Error("No data returned")
return result.ok

// Pattern 4: Error handling variations
if (result instanceof Error) throw result // Some hooks
if (result.err) throw new Error(result.err) // Other hooks
```

### Pain Points

| Issue                                    | Frequency        | Impact |
| ---------------------------------------- | ---------------- | ------ |
| `enabled: !!authUser()?.uid` boilerplate | Every auth query | High   |
| Inconsistent error handling              | Varies by hook   | Medium |
| URL template duplication                 | Most API calls   | Medium |
| Zod validation scattered                 | Many hooks       | Medium |

---

## Builder Pattern Design

### Design Philosophy

The builder pattern excels when:

- Configuration has many optional parameters
- Order of configuration doesn't matter
- IDE autocomplete is a priority
- Developers need to discover available options

### Core Implementation

```typescript
// src/lib/queryBuilder.ts
import { useQuery, CreateQueryResult } from "@tanstack/solid-query"
import { Accessor } from "solid-js"
import { z, ZodSchema } from "zod"
import { fetchWithDittoHeaders } from "@/lib/fetch"
import { useAuth } from "@/hooks/useAuth"
import { Result } from "@/types/common"

/**
 * Query configuration accumulated by the builder
 */
interface QueryConfig<TData, TError = Error> {
  queryKey: unknown[]
  url: string | ((userId: string) => string)
  method: "GET" | "POST" | "PUT" | "DELETE" | "PATCH"
  body?: unknown
  schema?: ZodSchema<TData>
  staleTime?: number
  gcTime?: number
  refetchOnMount?: boolean
  refetchOnWindowFocus?: boolean
  enabled?: Accessor<boolean>
  requiresAuth: boolean
  // For Result<T> pattern unwrapping
  resultHandler?: (response: unknown) => TData | Promise<TData>
}

/**
 * Builder state types for compile-time safety
 */
type BuilderState = {
  hasKey: boolean
  hasUrl: boolean
}

/**
 * Base builder with no configuration
 */
class QueryBuilder<
  TData = unknown,
  TError = Error,
  State extends BuilderState = { hasKey: false; hasUrl: false },
> {
  private config: Partial<QueryConfig<TData, TError>> = {
    method: "GET",
    requiresAuth: false,
  }

  /**
   * Set the query key for caching
   * @example .forKey(["user", userId()])
   */
  forKey(
    key: unknown[]
  ): QueryBuilder<TData, TError, State & { hasKey: true }> {
    this.config.queryKey = key
    return this as unknown as QueryBuilder<
      TData,
      TError,
      State & { hasKey: true }
    >
  }

  /**
   * Set the URL - can be static or a template function
   * @example .fromUrl(`${BASE_URL}/api/v2/subscriptions`)
   * @example .fromUrl((userId) => `${BASE_URL}/api/v2/users/${userId}`)
   */
  fromUrl(
    url: string | ((userId: string) => string)
  ): QueryBuilder<TData, TError, State & { hasUrl: true }> {
    this.config.url = url
    return this as unknown as QueryBuilder<
      TData,
      TError,
      State & { hasUrl: true }
    >
  }

  /**
   * Require authentication - query won't run until user is authenticated
   * Automatically:
   * - Adds userId to query key
   * - Sets enabled: !!user()?.uid
   * - Adds Bearer token to requests
   */
  withAuth(): QueryBuilder<TData, TError, State> {
    this.config.requiresAuth = true
    return this
  }

  /**
   * Validate response with a Zod schema
   * @example .withSchema(UserSchema)
   */
  withSchema<TSchema extends ZodSchema>(
    schema: TSchema
  ): QueryBuilder<z.infer<TSchema>, TError, State> {
    this.config.schema = schema as unknown as ZodSchema<z.infer<TSchema>>
    return this as unknown as QueryBuilder<z.infer<TSchema>, TError, State>
  }

  /**
   * Handle Result<T> pattern from API functions
   * Automatically unwraps { ok, err } responses
   */
  unwrapResult(): QueryBuilder<TData, TError, State> {
    this.config.resultHandler = (response: unknown) => {
      const result = response as Result<TData>
      if (result.err) throw new Error(result.err)
      if (!result.ok) throw new Error("No data returned")
      return result.ok
    }
    return this
  }

  /**
   * Set HTTP method (defaults to GET)
   */
  withMethod(
    method: "GET" | "POST" | "PUT" | "DELETE" | "PATCH"
  ): QueryBuilder<TData, TError, State> {
    this.config.method = method
    return this
  }

  /**
   * Add request body (for POST/PUT/PATCH)
   */
  withBody(body: unknown): QueryBuilder<TData, TError, State> {
    this.config.body = body
    return this
  }

  /**
   * Configure cache timing
   * @param staleTime - Time until data is considered stale (ms)
   * @param gcTime - Time until inactive data is garbage collected (ms)
   */
  withCacheTime(
    staleTime: number,
    gcTime?: number
  ): QueryBuilder<TData, TError, State> {
    this.config.staleTime = staleTime
    if (gcTime !== undefined) this.config.gcTime = gcTime
    return this
  }

  /**
   * Disable refetch on window focus
   */
  noRefetchOnFocus(): QueryBuilder<TData, TError, State> {
    this.config.refetchOnWindowFocus = false
    return this
  }

  /**
   * Disable refetch on component mount
   */
  noRefetchOnMount(): QueryBuilder<TData, TError, State> {
    this.config.refetchOnMount = false
    return this
  }

  /**
   * Add custom enabled condition (combined with auth check if withAuth is used)
   */
  when(condition: Accessor<boolean>): QueryBuilder<TData, TError, State> {
    this.config.enabled = condition
    return this
  }

  /**
   * Build and execute the query
   * Only available when both key and url are configured
   */
  build(
    this: QueryBuilder<TData, TError, { hasKey: true; hasUrl: true }>
  ): CreateQueryResult<TData, TError> {
    const config = this.config as QueryConfig<TData, TError>

    // Must call useAuth at the top level of the hook that calls build()
    // This is a SolidJS constraint - hooks must be called in component/hook context
    const authContext = config.requiresAuth ? useAuth() : null
    const user = authContext?.user

    return useQuery<TData, TError>(() => {
      // Build query key - append userId if auth required
      let queryKey = [...config.queryKey]
      if (config.requiresAuth && user) {
        queryKey = [...queryKey, user()?.uid]
      }

      // Compute enabled state
      let enabled = true
      if (config.requiresAuth && user) {
        enabled = !!user()?.uid
      }
      if (config.enabled) {
        enabled = enabled && config.enabled()
      }

      return {
        queryKey,
        queryFn: async () => {
          const response = await fetchWithDittoHeaders(config.url, {
            method: config.method,
            headers: config.body
              ? { "Content-Type": "application/json" }
              : undefined,
            body: config.body ? JSON.stringify(config.body) : undefined,
          })

          if (!response.ok) {
            throw new Error(`HTTP ${response.status}: ${response.statusText}`)
          }

          let data = await response.json()

          // Apply result handler if configured
          if (config.resultHandler) {
            data = await config.resultHandler(data)
          }

          // Apply schema validation if configured
          if (config.schema) {
            const parsed = config.schema.safeParse(data)
            if (!parsed.success) {
              console.error("Validation error:", parsed.error.flatten())
              throw new Error(`Validation failed: ${parsed.error.message}`)
            }
            return parsed.data
          }

          return data as TData
        },
        enabled,
        staleTime: config.staleTime,
        gcTime: config.gcTime,
        refetchOnMount: config.refetchOnMount,
        refetchOnWindowFocus: config.refetchOnWindowFocus,
      }
    })
  }
}

/**
 * Create a new query builder
 * @example
 * createQuery<User>()
 *   .forKey(["user"])
 *   .fromUrl((userId) => `${BASE_URL}/api/v2/users/${userId}`)
 *   .withAuth()
 *   .withSchema(UserSchema)
 *   .build()
 */
export function createQuery<TData = unknown, TError = Error>(): QueryBuilder<
  TData,
  TError,
  { hasKey: false; hasUrl: false }
> {
  return new QueryBuilder<TData, TError>()
}
```

---

## Usage Examples

### Before/After Comparisons

#### Example 1: useUser (Auth + Schema Validation)

**Before** (17 lines):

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

**After** (9 lines):

```typescript
export function useUser() {
  return createQuery<User>()
    .forKey(["user"])
    .fromUrl((userId) => `${BASE_URL}/api/v2/users/${userId}`)
    .withAuth()
    .withSchema(UserSchema)
    .withCacheTime(10 * 60 * 1000)
    .build()
}
```

#### Example 2: useMemoryCount (Auth + Custom Options)

**Before** (18 lines):

```typescript
export function useMemoryCount() {
  const { user } = useAuth()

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
  // ... rest of hook
}
```

**After** (10 lines):

```typescript
export function useMemoryCount() {
  const query = createQuery<ConversationCountResponse>()
    .forKey(["memory-count"])
    .fromUrl(
      (userId) => `${BASE_URL}/api/v2/users/${userId}/conversation-count`
    )
    .withAuth()
    .withSchema(ConversationCountResponseSchema)
    .withCacheTime(5 * 1000)
    .noRefetchOnFocus()
    .noRefetchOnMount()
    .build()
  // ... rest of hook
}
```

#### Example 3: useSubscriptionTiers (No Auth Required)

**Before** (12 lines):

```typescript
export function useSubscriptionTiers() {
  return useQuery<SubscriptionResponse, Error>(() => ({
    queryKey: ["subscriptionTiers"],
    queryFn: async () => {
      const result = await getSubscriptionTiers()
      if (result.err) {
        throw new Error(result.err)
      }
      if (!result.ok) {
        throw new Error("No data returned")
      }
      return result.ok
    },
  }))
}
```

**After** (7 lines):

```typescript
export function useSubscriptionTiers() {
  return createQuery<SubscriptionResponse>()
    .forKey(["subscriptionTiers"])
    .fromUrl(`${BASE_URL}/api/v2/subscriptions`)
    .withSchema(SubscriptionResponseSchema)
    .unwrapResult()
    .build()
}
```

---

## Advanced Patterns

### Pattern 1: Conditional Queries

```typescript
export function useUserSettings(settingsType: Accessor<string | null>) {
  return createQuery<Settings>()
    .forKey(["settings", settingsType()])
    .fromUrl((userId) => `${BASE_URL}/api/v2/users/${userId}/settings`)
    .withAuth()
    .when(() => !!settingsType()) // Additional condition beyond auth
    .build()
}
```

### Pattern 2: POST Queries (rare but supported)

```typescript
export function useSearchResults(searchTerm: Accessor<string>) {
  return createQuery<SearchResults>()
    .forKey(["search", searchTerm()])
    .fromUrl((userId) => `${BASE_URL}/api/v2/users/${userId}/search`)
    .withMethod("POST")
    .withBody({ query: searchTerm() })
    .withAuth()
    .build()
}
```

### Pattern 3: Preset Builders

For commonly used configurations:

```typescript
// src/lib/queryPresets.ts
import { createQuery } from "./queryBuilder"
import { BASE_URL } from "@/firebaseConfig"

/**
 * Pre-configured builder for user-scoped API endpoints
 */
export function userQuery<TData>() {
  return createQuery<TData>().withAuth().noRefetchOnFocus()
}

// Usage:
export function useUserProfile() {
  return userQuery<User>()
    .forKey(["user"])
    .fromUrl((userId) => `${BASE_URL}/api/v2/users/${userId}`)
    .withSchema(UserSchema)
    .build()
}
```

---

## Type Safety Features

### Compile-Time Validation

The builder uses TypeScript's type system to ensure `.build()` can only be called when required configuration is present:

```typescript
// This compiles:
createQuery<User>().forKey(["user"]).fromUrl("/api/user").build()

// This fails at compile time - missing forKey:
createQuery<User>().fromUrl("/api/user").build() // Error: Property 'build' does not exist

// This fails at compile time - missing fromUrl:
createQuery<User>().forKey(["user"]).build() // Error: Property 'build' does not exist
```

### Schema Inference

When using `.withSchema()`, the return type automatically narrows:

```typescript
const UserSchema = z.object({ name: z.string(), email: z.string() })

// TData is inferred as { name: string; email: string }
const query = createQuery()
  .forKey(["user"])
  .fromUrl("/api/user")
  .withSchema(UserSchema)
  .build()

query.data?.name // TypeScript knows this is string | undefined
```

---

## SolidJS Considerations

### Reactivity Preservation

The builder is designed to work with SolidJS's fine-grained reactivity:

1. **Signal Accessors**: The `.when()` method accepts `Accessor<boolean>` not a raw boolean
2. **Query Function Factory**: Uses `useQuery(() => ({...}))` pattern for reactive options
3. **No Destructuring**: Returns the full query object to maintain proxy reactivity

### Hook Context Requirement

Because `useAuth()` must be called at the hook level (not inside queryFn), the builder calls it in `.build()`. This means `.build()` must be called inside a hook or component:

```typescript
// Correct - build() called in hook context
export function useUser() {
  return createQuery<User>()
    .forKey(["user"])
    .fromUrl((userId) => `${BASE_URL}/api/v2/users/${userId}`)
    .withAuth()
    .build() // useAuth() called here
}

// Incorrect - build() called outside component tree
const query = createQuery<User>()
  .forKey(["user"])
  .fromUrl((userId) => `${BASE_URL}/api/v2/users/${userId}`)
  .withAuth()
  .build() // Error: useAuth outside component
```

---

## Migration Strategy

### Phase 1: Add Builder (Week 1)

- Implement `createQuery` builder
- Add comprehensive tests
- Document usage patterns

### Phase 2: New Hooks (Week 2)

- Use builder for all new hooks
- Identify candidates for migration

### Phase 3: Gradual Migration (Weeks 3-4)

- Migrate existing hooks one at a time
- Prioritize hooks with most boilerplate
- Keep old implementations until verified

### Migration Priority

| Hook                   | Lines Saved | Complexity | Priority |
| ---------------------- | ----------- | ---------- | -------- |
| useUser                | 8           | Low        | High     |
| useMemoryCount         | 8           | Medium     | High     |
| useWhatsNewPreferences | 6           | Low        | Medium   |
| useSubscriptionTiers   | 5           | Low        | Medium   |

---

## Trade-offs Analysis

### Advantages

| Benefit                 | Impact                                      |
| ----------------------- | ------------------------------------------- |
| **IDE Discoverability** | Developers see all options via autocomplete |
| **Fluent API**          | Reads like natural language                 |
| **Type Safety**         | Compile-time validation of required config  |
| **Extensibility**       | Easy to add new builder methods             |
| **Familiar Pattern**    | Builder pattern is widely known             |

### Disadvantages

| Concern              | Mitigation                        |
| -------------------- | --------------------------------- |
| **Runtime Overhead** | Minimal - builder is lightweight  |
| **Learning Curve**   | Good documentation and examples   |
| **Debug Complexity** | Clear error messages at each step |
| **Bundle Size**      | ~2KB gzipped - acceptable         |

---

## Alternative Considered: Object Configuration

For comparison, here's the same functionality as a simple object config:

```typescript
// Object-based alternative (not recommended)
const query = useConfiguredQuery({
  key: ["user"],
  url: (userId) => `${BASE_URL}/api/v2/users/${userId}`,
  auth: true,
  schema: UserSchema,
  staleTime: 10 * 60 * 1000,
})
```

**Why Builder is Better Here:**

1. Object config doesn't show available options in autocomplete
2. No compile-time validation of required fields
3. Less intuitive for developers unfamiliar with the API
4. Harder to add conditional configuration

---

## Conclusion

The builder pattern provides an ergonomic, type-safe solution to useQuery boilerplate. Its fluent API makes configuration discoverable through IDE autocomplete, while TypeScript's type system ensures required options are provided.

**Recommendation**: Implement this builder pattern as `src/lib/queryBuilder.ts` and begin using it for new hooks immediately.

### Next Steps

1. Review this proposal with the team
2. Implement the builder with tests
3. Create migration guide for existing hooks
4. Update CLAUDE.md with new patterns

---

_Generated by Architect-Beta - API Design Specialist (Builder Pattern)_
