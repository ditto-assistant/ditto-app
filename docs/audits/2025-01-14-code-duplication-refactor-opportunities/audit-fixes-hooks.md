# Hooks Audit Fix Plan

**Audit Source**: `codex-hooks.md`
**Date**: 2025-01-14
**Planner**: Planner-Hooks
**Status**: Ready for Implementation

---

## Summary Table

| Finding                        | Files Affected                               | Estimated LOC Saved | Priority | Complexity |
| ------------------------------ | -------------------------------------------- | ------------------- | -------- | ---------- |
| Identical pagination logic     | 1 (useServices.tsx)                          | ~28 lines           | High     | Low        |
| Duplicated media query pattern | 2 (useReducedMotion.tsx, useMediaQuery.tsx)  | ~40 lines           | High     | Low        |
| Repeated query result wrapper  | 4 (useSubjectGraph.ts, useMemoriesSearch.ts) | ~20 lines           | Medium   | Low        |
| Auto-fetch next page pattern   | 1 (useAllServices.tsx)                       | ~6 lines            | Low      | Low        |
| Context provider boilerplate   | 12+ hooks                                    | ~36 lines           | Medium   | Low        |
| Query error handling pattern   | 8 hooks                                      | ~24 lines           | Medium   | Low        |
| Cache time constants           | 4 hooks                                      | ~8 lines            | Low      | Low        |

**Total Estimated LOC Saved**: ~162 lines
**Recommended Workers**: 2

---

## Work Package 1: Query Utilities and Pagination Factory

**Assigned to**: Worker 1
**Estimated Time**: 30-45 minutes
**Files to Create/Modify**:

- Create: `/Users/peyton/code/ditto/ditto-app/src/hooks/utils/queryHelpers.ts`
- Modify: `/Users/peyton/code/ditto/ditto-app/src/hooks/useServices.tsx`
- Modify: `/Users/peyton/code/ditto/ditto-app/src/hooks/useAllServices.tsx`

### Task 1.1: Create Query Helpers Utility File

**Create new file**: `/Users/peyton/code/ditto/ditto-app/src/hooks/utils/queryHelpers.ts`

```typescript
import { createMemo } from "solid-js"
import {
  CreateInfiniteQueryResult,
  useInfiniteQuery,
} from "@tanstack/solid-query"
import { PageParams } from "@/api/services"

/**
 * Result type for paginated API responses
 */
interface PaginatedResult<T> {
  ok?: {
    items: T[]
    nextPage?: number
    prevPage?: number
    pageSize: number
  }
  err?: string
}

/**
 * Creates a paginated infinite query with standard configuration.
 * Reduces boilerplate for hooks that fetch paginated data.
 *
 * @param queryKey - The base query key (userId will be appended)
 * @param fetcher - API function that fetches a page of data
 * @param userId - Accessor for the current user ID
 * @param pageSize - Number of items per page (default: 20)
 */
export function createPaginatedQuery<T>(
  queryKey: string,
  fetcher: (params: PageParams) => Promise<PaginatedResult<T>>,
  userId: () => string | undefined,
  pageSize = 20
) {
  return useInfiniteQuery(() => ({
    queryKey: [queryKey, userId()],
    queryFn: async ({ pageParam = 1 }) => {
      const params: PageParams = {
        page: pageParam as number,
        pageSize,
      }
      const result = await fetcher(params)
      if (result.err) {
        throw new Error(result.err)
      }
      return result.ok
    },
    initialPageParam: 1,
    getPreviousPageParam: (page) => page?.prevPage,
    getNextPageParam: (page) => {
      if (!page || !page.items) {
        return undefined
      }
      if (page.items.length < page.pageSize) {
        return undefined
      }
      return page.nextPage
    },
    enabled: !!userId(),
    placeholderData: (prev) => prev ?? undefined,
  }))
}

/**
 * Unwraps a Result type, throwing an error if the result contains an error.
 * Use in queryFn to convert Result types to thrown errors.
 *
 * @param result - The Result object to unwrap
 * @returns The ok value from the result
 * @throws Error if result.err is set or result.ok is undefined
 */
export function unwrapResult<T>(result: { ok?: T; err?: string }): T {
  if (result.err) {
    throw new Error(result.err)
  }
  if (result.ok === undefined) {
    throw new Error("No data returned")
  }
  return result.ok
}

/**
 * Auto-fetches all pages of an infinite query.
 * Creates a memo effect that triggers fetchNextPage when more pages are available.
 *
 * @param query - The infinite query result to auto-fetch
 */
export function useAutoFetchAllPages<TData, TError>(
  query: CreateInfiniteQueryResult<TData, TError>
) {
  createMemo(() => {
    if (query.hasNextPage && !query.isFetchingNextPage) {
      query.fetchNextPage()
    }
  })
}
```

### Task 1.2: Refactor useServices.tsx to Use Factory

**File**: `/Users/peyton/code/ditto/ditto-app/src/hooks/useServices.tsx`

**Current Code (lines 17-76)**:

```typescript
function usePromptModelsQuery(userId: () => string | undefined) {
  return useInfiniteQuery(() => ({
    queryKey: ["promptModels", userId()],
    queryFn: async ({ pageParam = 1 }) => {
      const params: PageParams = {
        page: pageParam as number,
        pageSize: 20,
      }
      const result = await getPromptModels(params)
      if (result.err) {
        throw new Error(result.err)
      }
      return result.ok
    },
    initialPageParam: 1,
    getPreviousPageParam: (page) => page?.prevPage,
    getNextPageParam: (page) => {
      if (!page || !page.items) {
        return undefined
      }
      if (page.items.length < page.pageSize) {
        return undefined // there are no more pages
      }
      return page.nextPage
    },
    enabled: !!userId(),
    placeholderData: (prev) => prev ?? undefined,
  }))
}

function useImageModelsQuery(userId: () => string | undefined) {
  // ... nearly identical code ...
}
```

**Replace with (lines 1-46 should become)**:

```typescript
import { createContext, useContext } from "solid-js"
import { getImageModels, getPromptModels } from "@/api/services"
import { useAuth } from "@/hooks/useAuth"
import { createPaginatedQuery } from "@/hooks/utils/queryHelpers"

// Define hook function types using ReturnType for proper inference
type PromptModelsQuery = ReturnType<typeof usePromptModelsQuery>
type ImageModelsQuery = ReturnType<typeof useImageModelsQuery>

type ServicesContextType = {
  promptModels: PromptModelsQuery
  imageModels: ImageModelsQuery
}

const ServicesContext = createContext<ServicesContextType | null>(null)

// Extract query hooks for proper type inference
function usePromptModelsQuery(userId: () => string | undefined) {
  return createPaginatedQuery("promptModels", getPromptModels, userId)
}

function useImageModelsQuery(userId: () => string | undefined) {
  return createPaginatedQuery("imageModels", getImageModels, userId)
}
```

**Note**: Remove the `PageParams` import from `@/api/services` as it's no longer needed directly.

### Task 1.3: Refactor useAllServices.tsx Auto-Fetch Pattern

**File**: `/Users/peyton/code/ditto/ditto-app/src/hooks/useAllServices.tsx`

**Current Code (lines 143-154)**:

```typescript
// Automatically fetch all pages when more are available
createMemo(() => {
  if (promptModels.hasNextPage && !promptModels.isFetchingNextPage) {
    promptModels.fetchNextPage()
  }
})

createMemo(() => {
  if (imageModels.hasNextPage && !imageModels.isFetchingNextPage) {
    imageModels.fetchNextPage()
  }
})
```

**Replace with**:

```typescript
import { useAutoFetchAllPages } from "@/hooks/utils/queryHelpers"

// ... in useAllServices function, replace lines 143-154 with:

// Automatically fetch all pages when more are available
useAutoFetchAllPages(promptModels)
useAutoFetchAllPages(imageModels)
```

### Verification Steps for Work Package 1

1. Run `bun run build` - should compile without errors
2. Run `bun lint` - should pass linting
3. Verify services still load in the app (prompt models and image models)
4. Verify pagination works by scrolling model lists

---

## Work Package 2: Media Query and Context Hook Consolidation

**Assigned to**: Worker 2
**Estimated Time**: 30-45 minutes
**Files to Create/Modify**:

- Modify: `/Users/peyton/code/ditto/ditto-app/src/hooks/useReducedMotion.tsx`
- Create: `/Users/peyton/code/ditto/ditto-app/src/hooks/utils/createContextHook.ts`
- Create: `/Users/peyton/code/ditto/ditto-app/src/constants/cache.ts`

### Task 2.1: Simplify useReducedMotion to Use useMediaQuery

**File**: `/Users/peyton/code/ditto/ditto-app/src/hooks/useReducedMotion.tsx`

**Current Code (63 lines)**:

```typescript
import { createEffect, createSignal, onCleanup } from "solid-js"

export function useReducedMotion(): () => boolean {
  const getInitialValue = () => {
    if (typeof window === "undefined") return false
    if (!window.matchMedia) return false
    return window.matchMedia("(prefers-reduced-motion: reduce)").matches
  }
  // ... 50+ more lines of duplicate listener logic
}
```

**Replace entire file with**:

```typescript
import { useMediaQuery } from "./useMediaQuery"

/**
 * Hook to detect user's preference for reduced motion.
 * Respects the prefers-reduced-motion CSS media query.
 *
 * Note: Legacy browser support (addListener/removeListener) removed as
 * all modern browsers support addEventListener on MediaQueryList.
 * See: https://caniuse.com/mdn-api_mediaquerylist_addeventlistener
 */
export function useReducedMotion(): () => boolean {
  return useMediaQuery("(prefers-reduced-motion: reduce)")
}
```

**Lines saved**: ~57 lines

### Task 2.2: Create Context Hook Factory

**Create new file**: `/Users/peyton/code/ditto/ditto-app/src/hooks/utils/createContextHook.ts`

```typescript
import { Context, useContext } from "solid-js"

/**
 * Creates a type-safe context hook with a standard error message.
 * Reduces boilerplate in context provider patterns.
 *
 * @param context - The SolidJS context object
 * @param hookName - Name of the hook (for error messages)
 * @param providerName - Name of the provider (for error messages)
 * @returns A hook function that returns the context value or throws
 *
 * @example
 * const AuthContext = createContext<AuthContextType | undefined>(undefined)
 * export const useAuth = createContextHook(AuthContext, "useAuth", "AuthProvider")
 */
export function createContextHook<T>(
  context: Context<T | undefined | null>,
  hookName: string,
  providerName: string
): () => T {
  return () => {
    const value = useContext(context)
    if (value === undefined || value === null) {
      throw new Error(`${hookName} must be used within a ${providerName}`)
    }
    return value
  }
}
```

**Note**: This factory can be used to incrementally refactor existing hooks. Do NOT apply to all hooks in this work package - create the utility and apply to 2-3 hooks as examples. Full migration can be done in a follow-up.

### Task 2.3: Create Cache Duration Constants

**Create new file**: `/Users/peyton/code/ditto/ditto-app/src/constants/cache.ts`

```typescript
/**
 * Centralized cache duration constants for React Query / Solid Query.
 * Use these values for staleTime and gcTime to ensure consistency.
 */
export const CACHE_DURATIONS = {
  /** 1 minute in milliseconds */
  ONE_MINUTE: 1000 * 60,
  /** 5 minutes in milliseconds */
  FIVE_MINUTES: 1000 * 60 * 5,
  /** 10 minutes in milliseconds */
  TEN_MINUTES: 1000 * 60 * 10,
  /** 30 minutes in milliseconds */
  THIRTY_MINUTES: 1000 * 60 * 30,
  /** 1 hour in milliseconds */
  ONE_HOUR: 1000 * 60 * 60,
  /** 1 day in milliseconds */
  ONE_DAY: 1000 * 60 * 60 * 24,
} as const

export type CacheDuration =
  (typeof CACHE_DURATIONS)[keyof typeof CACHE_DURATIONS]
```

### Task 2.4: Update Hooks to Use Cache Constants (Example Migration)

**File**: `/Users/peyton/code/ditto/ditto-app/src/hooks/useMemoryCount.tsx`

**Current (line 10)**:

```typescript
const ONE_HOUR_MS = 1000 * 60 * 60
```

**Replace with**:

```typescript
import { CACHE_DURATIONS } from "@/constants/cache"

// Remove the local constant and update usages:
// staleTime: ONE_HOUR_MS -> staleTime: CACHE_DURATIONS.ONE_HOUR
// gcTime: ONE_HOUR_MS -> gcTime: CACHE_DURATIONS.ONE_HOUR
```

**File**: `/Users/peyton/code/ditto/ditto-app/src/hooks/useTopSubjects.ts`

**Current (line 6)**:

```typescript
const ONE_HOUR_MS = 1000 * 60 * 60
```

**Replace with import and update usages (lines 69-70)**:

```typescript
import { CACHE_DURATIONS } from "@/constants/cache"

// Update staleTime and gcTime to use CACHE_DURATIONS.ONE_HOUR
```

**File**: `/Users/peyton/code/ditto/ditto-app/src/hooks/useMemoriesSearch.ts`

**Current (line 24)**:

```typescript
const ONE_HOUR_MS = 1000 * 60 * 60
```

**Replace with import and update usages (lines 90-91)**.

**File**: `/Users/peyton/code/ditto/ditto-app/src/hooks/useSubjectGraph.ts`

**Current (line 24)**:

```typescript
const TEN_MINUTES_MS = 1000 * 60 * 10
```

**Replace with import and update usages (lines 60-61, 119-120, 176-177)**.

### Verification Steps for Work Package 2

1. Run `bun run build` - should compile without errors
2. Run `bun lint` - should pass linting
3. Test reduced motion preference:
   - Enable "Reduce motion" in system accessibility settings
   - Verify animations are disabled in the app
4. Verify memory search and subject graph still work with cached data

---

## Deferred Work (Future Sprints)

The following items are lower priority and can be addressed in future work:

### Query Result Wrapper Pattern

The pattern of wrapping query results with getters is used in 4+ locations. While a utility could be created, the slight variations in each usage (some include refetch, some include additional methods) make a one-size-fits-all solution complex. Consider:

- Creating a `createQueryResultWrapper` utility in a future sprint
- Applying incrementally to new hooks

**Affected files**:

- `/Users/peyton/code/ditto/ditto-app/src/hooks/useSubjectGraph.ts` (3 instances)
- `/Users/peyton/code/ditto/ditto-app/src/hooks/useMemoriesSearch.ts` (1 instance)

### Context Provider Pattern Migration

The `createContextHook` utility has been created but not applied to all 12+ hooks. Apply incrementally as hooks are touched for other reasons. Hooks using the pattern:

- useAuth.tsx (line 26-32)
- useServices.tsx (line 101-107)
- useModal.tsx (line 212-219)
- useModelPreferences.tsx (line 17-25)
- useMemoryCount.tsx (line 23-31)
- useMemoryNetwork.tsx (line 133-140)
- useConfirmationDialog.tsx (line 122-132)
- useFontSize.tsx (line 58-64)
- usePromptStorage.tsx (line 22-30)
- useReadAloud.tsx (line 261-267)
- useImageViewer.tsx (line 29-35)
- useConversationHistory.tsx (line 756-764)

### Query Error Handling Pattern

The `unwrapResult` utility has been created. Apply to the following hooks in future updates:

- useServices.tsx (lines 27-29, 57-59)
- useTopSubjects.ts (lines 55-57)
- useMemoriesSearch.ts (lines 75-77)
- useSubjectGraph.ts (lines 53-55)
- useSubscriptionTiers.tsx (lines 9-11)
- useUser.tsx (lines 22-24)
- useModelDetails.ts (lines 22-24)

---

## Implementation Order

1. **Worker 1**: Start with Work Package 1 (query utilities)
2. **Worker 2**: Start with Work Package 2 (media query and constants)
3. Both packages can be worked on in parallel as they touch different files

## Post-Implementation Checklist

- [ ] All builds pass (`bun run build`)
- [ ] All linting passes (`bun lint`)
- [ ] Manual testing of model selection
- [ ] Manual testing of reduced motion setting
- [ ] Manual testing of memory search
- [ ] Manual testing of subject graph loading
- [ ] No console errors during normal usage
