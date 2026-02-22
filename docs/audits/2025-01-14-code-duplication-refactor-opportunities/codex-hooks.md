# Codex's Code Duplication Report - Hooks

**Auditor**: Codex
**Specialty**: Code Quality - Duplication Detection
**Date**: 2025-01-14
**Scope**: src/hooks/ and hook patterns

---

## Executive Summary

The hooks codebase contains several patterns of duplication that could be consolidated for better maintainability. The most significant opportunities are: (1) nearly identical infinite query pagination patterns in `useServices.tsx`, (2) duplicated media query listener logic between `useMediaQuery.tsx` and `useReducedMotion.tsx`, and (3) repeated SolidJS Query result wrapper patterns across multiple data-fetching hooks.

**Status**: Issues Found

---

## Findings

### High (Easy Wins)

#### 1. Identical Pagination Logic in useServices.tsx

**Locations**:

- `/Users/peyton/code/ditto/ditto-app/src/hooks/useServices.tsx:18-46` (usePromptModelsQuery)
- `/Users/peyton/code/ditto/ditto-app/src/hooks/useServices.tsx:48-76` (useImageModelsQuery)

**Duplicated Code**:

```typescript
// In usePromptModelsQuery (lines 18-46)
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
        return undefined
      }
      return page.nextPage
    },
    enabled: !!userId(),
    placeholderData: (prev) => prev ?? undefined,
  }))
}

// In useImageModelsQuery (lines 48-76) - nearly identical
function useImageModelsQuery(userId: () => string | undefined) {
  return useInfiniteQuery(() => ({
    queryKey: ["imageModels", userId()],
    queryFn: async ({ pageParam = 1 }) => {
      const params: PageParams = {
        page: pageParam as number,
        pageSize: 20,
      }
      const result = await getImageModels(params) // Only difference: API function
      if (result.err) {
        throw new Error(result.err)
      }
      return result.ok
    },
    // ... identical pagination logic ...
  }))
}
```

**Refactor Suggestion**: Create a generic `createPaginatedQuery` factory function:

```typescript
function createPaginatedQuery<T>(
  queryKey: string,
  fetcher: (params: PageParams) => Promise<Result<T>>,
  userId: () => string | undefined
) {
  return useInfiniteQuery(() => ({
    queryKey: [queryKey, userId()],
    queryFn: async ({ pageParam = 1 }) => {
      const params: PageParams = { page: pageParam as number, pageSize: 20 }
      const result = await fetcher(params)
      if (result.err) throw new Error(result.err)
      return result.ok
    },
    initialPageParam: 1,
    getPreviousPageParam: (page) => page?.prevPage,
    getNextPageParam: (page) => {
      if (!page?.items || page.items.length < page.pageSize) return undefined
      return page.nextPage
    },
    enabled: !!userId(),
    placeholderData: (prev) => prev ?? undefined,
  }))
}
```

**Effort**: Low - Simple extraction of shared logic with generic type parameter

---

#### 2. Duplicated Media Query Listener Pattern

**Locations**:

- `/Users/peyton/code/ditto/ditto-app/src/hooks/useMediaQuery.tsx:1-25`
- `/Users/peyton/code/ditto/ditto-app/src/hooks/useReducedMotion.tsx:1-63`

**Duplicated Code**:

```typescript
// useMediaQuery.tsx (24 lines - clean implementation)
export function useMediaQuery(query: string): () => boolean {
  const getInitialValue = () => {
    if (typeof window !== "undefined") {
      return window.matchMedia(query).matches
    }
    return false
  }

  const [matches, setMatches] = createSignal(getInitialValue())

  createRenderEffect(() => {
    const media = window.matchMedia(query)
    const listener = () => setMatches(media.matches)
    media.addEventListener("change", listener)
    onCleanup(() => media.removeEventListener("change", listener))
  })

  return matches
}

// useReducedMotion.tsx (63 lines - verbose with legacy browser support)
export function useReducedMotion(): () => boolean {
  const getInitialValue = () => {
    if (typeof window === "undefined") return false
    if (!window.matchMedia) return false
    return window.matchMedia("(prefers-reduced-motion: reduce)").matches
  }

  const [prefersReducedMotion, setPrefersReducedMotion] =
    createSignal(getInitialValue())

  createEffect(() => {
    if (typeof window === "undefined") return
    if (!window.matchMedia) return

    const mediaQuery = window.matchMedia("(prefers-reduced-motion: reduce)")
    const handleChange = (event: MediaQueryListEvent) => {
      setPrefersReducedMotion(event.matches)
    }

    // Legacy browser support
    if (mediaQuery.addEventListener) {
      mediaQuery.addEventListener("change", handleChange)
    } else {
      mediaQuery.addListener(handleChange)
    }
    // ... cleanup ...
  })

  return prefersReducedMotion
}
```

**Refactor Suggestion**: `useReducedMotion` should simply use `useMediaQuery`:

```typescript
export function useReducedMotion(): () => boolean {
  return useMediaQuery("(prefers-reduced-motion: reduce)")
}
```

**Effort**: Low - One-line change after verifying legacy browser support is no longer needed (modern browsers all support addEventListener)

---

#### 3. Repeated Query Result Wrapper Pattern

**Locations**:

- `/Users/peyton/code/ditto/ditto-app/src/hooks/useSubjectGraph.ts:64-78`
- `/Users/peyton/code/ditto/ditto-app/src/hooks/useSubjectGraph.ts:123-136`
- `/Users/peyton/code/ditto/ditto-app/src/hooks/useSubjectGraph.ts:180-193`
- `/Users/peyton/code/ditto/ditto-app/src/hooks/useMemoriesSearch.ts:111-129`

**Duplicated Code**:

```typescript
// useSubjectGraph.ts - useSubjectGraph (lines 64-78)
return {
  get data() {
    return query.data ?? null
  },
  get isLoading() {
    return query.isLoading
  },
  get isError() {
    return query.isError
  },
  get error() {
    return query.error?.message ?? null
  },
  refetch: query.refetch,
}

// useSubjectGraph.ts - useSubjectById (lines 123-136)
return {
  get data() {
    return query.data ?? null
  },
  get isLoading() {
    return query.isLoading
  },
  get isError() {
    return query.isError
  },
  get error() {
    return query.error?.message ?? null
  },
}

// useSubjectGraph.ts - useMemoryById (lines 180-193)
return {
  get data() {
    return query.data ?? null
  },
  get isLoading() {
    return query.isLoading
  },
  get isError() {
    return query.isError
  },
  get error() {
    return query.error?.message ?? null
  },
}

// useMemoriesSearch.ts (lines 111-129)
return {
  get data() {
    return query.data ?? null
  },
  get isLoading() {
    return query.isLoading || query.isFetching
  },
  get isError() {
    return query.isError
  },
  get error() {
    return query.error?.message ?? null
  },
  search,
  reset,
  get searchTerm() {
    return searchTerm()
  },
}
```

**Refactor Suggestion**: Create a utility function that wraps query results:

```typescript
// In a shared utils file (e.g., src/hooks/utils/queryWrapper.ts)
interface QueryResultBase {
  data: unknown
  isLoading: boolean
  isError: boolean
  error: string | null
}

function createQueryResult<T>(query: SolidQuery<T>): QueryResultBase {
  return {
    get data() {
      return query.data ?? null
    },
    get isLoading() {
      return query.isLoading
    },
    get isError() {
      return query.isError
    },
    get error() {
      return query.error?.message ?? null
    },
  }
}
```

**Effort**: Low - Extract shared pattern, extend with additional properties as needed

---

#### 4. Similar Auto-Fetch Next Page Pattern

**Locations**:

- `/Users/peyton/code/ditto/ditto-app/src/hooks/useAllServices.tsx:144-154`

**Duplicated Code**:

```typescript
// For promptModels (lines 144-148)
createMemo(() => {
  if (promptModels.hasNextPage && !promptModels.isFetchingNextPage) {
    promptModels.fetchNextPage()
  }
})

// For imageModels (lines 150-154) - identical pattern
createMemo(() => {
  if (imageModels.hasNextPage && !imageModels.isFetchingNextPage) {
    imageModels.fetchNextPage()
  }
})
```

**Refactor Suggestion**: Create a helper that auto-fetches all pages:

```typescript
function useAutoFetchAllPages<T>(query: InfiniteQueryResult<T>) {
  createMemo(() => {
    if (query.hasNextPage && !query.isFetchingNextPage) {
      query.fetchNextPage()
    }
  })
}
```

**Effort**: Low - Simple extraction

---

#### 5. Repeated Context Provider Pattern with Error Handling

**Locations**:

- `/Users/peyton/code/ditto/ditto-app/src/hooks/useAuth.tsx:26-32`
- `/Users/peyton/code/ditto/ditto-app/src/hooks/useServices.tsx:101-107`
- `/Users/peyton/code/ditto/ditto-app/src/hooks/useModal.tsx:212-219`
- `/Users/peyton/code/ditto/ditto-app/src/hooks/useModelPreferences.tsx:17-25`
- `/Users/peyton/code/ditto/ditto-app/src/hooks/useMemoryCount.tsx:23-31`
- `/Users/peyton/code/ditto/ditto-app/src/hooks/useMemoryNetwork.tsx:133-140`
- `/Users/peyton/code/ditto/ditto-app/src/hooks/useConfirmationDialog.tsx:122-132`
- `/Users/peyton/code/ditto/ditto-app/src/hooks/useFontSize.tsx:58-64`
- `/Users/peyton/code/ditto/ditto-app/src/hooks/usePromptStorage.tsx:22-30`
- `/Users/peyton/code/ditto/ditto-app/src/hooks/useReadAloud.tsx:261-267`
- `/Users/peyton/code/ditto/ditto-app/src/hooks/useImageViewer.tsx:29-35`
- `/Users/peyton/code/ditto/ditto-app/src/hooks/useConversationHistory.tsx:756-764`

**Duplicated Code**:

```typescript
// Every hook has this exact pattern
export const useHookName = () => {
  const context = useContext(HookNameContext)
  if (!context) {
    throw new Error("useHookName must be used within a HookNameProvider")
  }
  return context
}
```

**Refactor Suggestion**: Create a factory function for context hooks:

```typescript
// In src/hooks/utils/createContextHook.ts
function createContextHook<T>(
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

// Usage:
const AuthContext = createContext<AuthContextType | undefined>(undefined)
export const useAuth = createContextHook(AuthContext, "useAuth", "AuthProvider")
```

**Effort**: Low - Simple factory function, can be applied incrementally

---

### Medium Priority

#### 6. Similar Query Error Handling Pattern

**Locations**:

- Multiple hooks use `if (result.err) { throw new Error(result.err) }`
- `/Users/peyton/code/ditto/ditto-app/src/hooks/useServices.tsx:27-29`
- `/Users/peyton/code/ditto/ditto-app/src/hooks/useServices.tsx:57-59`
- `/Users/peyton/code/ditto/ditto-app/src/hooks/useTopSubjects.ts:55-57`
- `/Users/peyton/code/ditto/ditto-app/src/hooks/useMemoriesSearch.ts:75-77`
- `/Users/peyton/code/ditto/ditto-app/src/hooks/useSubjectGraph.ts:53-55`
- `/Users/peyton/code/ditto/ditto-app/src/hooks/useSubscriptionTiers.tsx:9-11`
- `/Users/peyton/code/ditto/ditto-app/src/hooks/useUser.tsx:22-24`
- `/Users/peyton/code/ditto/ditto-app/src/hooks/useModelDetails.ts:22-24`

**Duplicated Code**:

```typescript
const result = await someApiCall()
if (result.err) {
  throw new Error(result.err)
}
return result.ok
```

**Refactor Suggestion**: Create a utility to unwrap Result types:

```typescript
// In src/utils/result.ts
function unwrapResult<T>(result: { ok?: T; err?: string }): T {
  if (result.err) {
    throw new Error(result.err)
  }
  if (result.ok === undefined) {
    throw new Error("No data returned")
  }
  return result.ok
}

// Usage in hooks:
const result = await someApiCall()
return unwrapResult(result)
```

**Effort**: Medium - Requires updating multiple files but straightforward pattern

---

#### 7. Repeated Cache Time Constants

**Locations**:

- `/Users/peyton/code/ditto/ditto-app/src/hooks/useMemoryCount.tsx:10` - `ONE_HOUR_MS = 1000 * 60 * 60`
- `/Users/peyton/code/ditto/ditto-app/src/hooks/useTopSubjects.ts:6` - `ONE_HOUR_MS = 1000 * 60 * 60`
- `/Users/peyton/code/ditto/ditto-app/src/hooks/useMemoriesSearch.ts:24` - `ONE_HOUR_MS = 1000 * 60 * 60`
- `/Users/peyton/code/ditto/ditto-app/src/hooks/useSubjectGraph.ts:24` - `TEN_MINUTES_MS = 1000 * 60 * 10`

**Duplicated Code**:

```typescript
const ONE_HOUR_MS = 1000 * 60 * 60
```

**Refactor Suggestion**: Centralize cache duration constants:

```typescript
// In src/constants/cache.ts
export const CACHE_DURATIONS = {
  ONE_MINUTE: 1000 * 60,
  FIVE_MINUTES: 1000 * 60 * 5,
  TEN_MINUTES: 1000 * 60 * 10,
  ONE_HOUR: 1000 * 60 * 60,
  ONE_DAY: 1000 * 60 * 60 * 24,
} as const
```

**Effort**: Low - Simple extraction to constants file

---

## Recommendations

1. [ ] **High Priority**: Refactor `useServices.tsx` to use a generic pagination factory (saves ~30 lines)
2. [ ] **High Priority**: Refactor `useReducedMotion.tsx` to use `useMediaQuery` (saves ~40 lines)
3. [ ] **Medium Priority**: Create `createContextHook` factory for repeated context consumer pattern
4. [ ] **Medium Priority**: Create `unwrapResult` utility for consistent error handling
5. [ ] **Low Priority**: Centralize cache duration constants
6. [ ] **Low Priority**: Create query result wrapper utility for consistent data access patterns

---

## Additional Observations

### Well-Factored Code (No Action Needed)

- **useImageViewerHandler.ts**: Clean composition of `useImageViewer` and `useModal` hooks
- **useMemoryStats.ts**: Good delegation to `useTopSubjects`
- **useAllServices.tsx**: Well-organized, uses composition effectively despite the auto-fetch duplication
- **useConversationHistory.tsx**: Complex but well-structured - optimistic updates handled properly

### Technical Debt Notes

- The codebase is transitioning from React to SolidJS patterns (evidenced by `createMemo` usage and reactive getters)
- Some hooks have legacy naming (`useImageViewer` exported alongside `useMediaViewer`)
- JSX file (`useMemoryDeletion.jsx`) should be converted to TypeScript

---

_Clean code reads like well-written prose. - Codex_
