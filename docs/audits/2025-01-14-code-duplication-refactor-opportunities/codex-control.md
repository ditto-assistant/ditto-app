# Codex's Code Duplication Report - Control/Agent

**Auditor**: Codex
**Specialty**: Code Quality - Duplication Detection
**Date**: 2025-01-14
**Scope**: src/control/ (Note: Directory does not exist - analyzed related agent/orchestration patterns across src/)

---

## Executive Summary

The `src/control/` directory referenced in CLAUDE.md does not exist in the current codebase. However, analysis of related agent logic, orchestration patterns, and flow control code across `src/api/`, `src/hooks/`, and `src/contexts/` revealed **significant code duplication patterns** that present easy refactor opportunities. The most impactful findings are duplicated type definitions, repeated API error handling patterns, and nearly identical Context Provider boilerplate.

**Status**: Issues Found

---

## Findings

### High (Easy Wins)

#### 1. Duplicated Memory/Content Type Definitions

**Locations**:

- `/Users/peyton/code/ditto/ditto-app/src/api/getMemories.ts:1-86`
- `/Users/peyton/code/ditto/ditto-app/src/api/memories.ts:1-71`

**Duplicated Code**:

```typescript
// Both files define identical types:
type ContentTypeV2 = StoredContentType

interface ToolCallData {
  id: string
  name: string
  args: Record<string, unknown>
  rawArguments?: string
}

interface ToolCallResponse {
  id: string
  output: string
}

export interface ContentV2 {
  type: ContentTypeV2
  content: string
  toolCall?: ToolCallData
  toolCallResponse?: ToolCallResponse
  annotations?: unknown
  id?: string
  originalFilename?: string
  alt?: string
  isStreaming?: boolean
}

export interface Memory {
  id: string
  score: number
  timestamp: Date
  vector_distance: number
  depth: number
  // ... 10+ more fields
}
```

**Refactor Suggestion**: Extract shared types to `src/types/memory.ts` and import in both files.
**Effort**: Low - Simple file extraction and import updates

---

#### 2. Duplicated formatTimestamp Helper Function

**Locations**:

- `/Users/peyton/code/ditto/ditto-app/src/api/memories.ts:170-177`
- `/Users/peyton/code/ditto/ditto-app/src/api/kg.ts:315-322`

**Duplicated Code**:

```typescript
// Exact same function in both files:
function formatTimestamp(timestamp: string | null): string {
  if (!timestamp) return ""
  try {
    return new Date(timestamp).toLocaleString()
  } catch {
    return ""
  }
}
```

**Refactor Suggestion**: Move to `src/lib/time.ts` (which already exists) and import.
**Effort**: Low - 5 minute refactor

---

#### 3. Repeated API Error Handling Pattern

**Locations**:

- `/Users/peyton/code/ditto/ditto-app/src/api/getUser.ts:64-98`
- `/Users/peyton/code/ditto/ditto-app/src/api/services.ts:77-124`
- `/Users/peyton/code/ditto/ditto-app/src/api/subscriptions.ts:25-53`
- `/Users/peyton/code/ditto/ditto-app/src/api/createUser.ts:16-42`
- `/Users/peyton/code/ditto/ditto-app/src/api/memories.ts:112-154`
- `/Users/peyton/code/ditto/ditto-app/src/api/kg.ts:80-121` (and 5+ more functions)

**Duplicated Code**:

```typescript
// This pattern appears 15+ times across API files:
try {
  const response = await fetchWithDittoHeaders(...)

  if (response.status === 401) {
    return { err: "User not logged in" }
  }

  if (response.ok) {
    const rawData: unknown = await response.json()
    const result = SomeSchema.safeParse(rawData)
    if (result.success) {
      return { ok: result.data }
    } else {
      console.error("Zod validation error:", result.error.flatten())
      return { err: `Invalid data received. Error: ${result.error.message}` }
    }
  } else {
    return { err: `Unable to fetch data. Error: ${response.status}` }
  }
} catch (error) {
  console.error("Fetch error:", error)
  return { err: `Unable to fetch data. Error: ${error}` }
}
```

**Refactor Suggestion**: Create a generic `fetchAndValidate<T>` helper function:

```typescript
// src/lib/apiHelpers.ts
export async function fetchAndValidate<T>(
  url: string | (() => string),
  schema: z.ZodSchema<T>,
  options?: RequestInit
): Promise<Result<T>> {
  try {
    const response = await fetchWithDittoHeaders(url, options)
    if (response.status === 401) return { err: "User not logged in" }
    if (!response.ok) return { err: `Request failed: ${response.status}` }

    const data = await response.json()
    const result = schema.safeParse(data)
    return result.success
      ? { ok: result.data }
      : { err: `Invalid response: ${result.error.message}` }
  } catch (error) {
    return { err: `Network error: ${error}` }
  }
}
```

**Effort**: Medium - Requires updating 15+ API functions but each change is mechanical

---

#### 4. Identical Infinite Query Pagination Logic

**Locations**:

- `/Users/peyton/code/ditto/ditto-app/src/hooks/useServices.tsx:18-46` (usePromptModelsQuery)
- `/Users/peyton/code/ditto/ditto-app/src/hooks/useServices.tsx:48-76` (useImageModelsQuery)

**Duplicated Code**:

```typescript
// Nearly identical functions differing only in the API call:
function usePromptModelsQuery(userId: () => string | undefined) {
  return useInfiniteQuery(() => ({
    queryKey: ["promptModels", userId()],
    queryFn: async ({ pageParam = 1 }) => {
      const params: PageParams = { page: pageParam as number, pageSize: 20 }
      const result = await getPromptModels(params) // <-- Only difference
      if (result.err) throw new Error(result.err)
      return result.ok
    },
    initialPageParam: 1,
    getPreviousPageParam: (page) => page?.prevPage,
    getNextPageParam: (page) => {
      if (!page || !page.items) return undefined
      if (page.items.length < page.pageSize) return undefined
      return page.nextPage
    },
    enabled: !!userId(),
    placeholderData: (prev) => prev ?? undefined,
  }))
}

function useImageModelsQuery(userId: () => string | undefined) {
  return useInfiniteQuery(() => ({
    queryKey: ["imageModels", userId()],
    queryFn: async ({ pageParam = 1 }) => {
      const params: PageParams = { page: pageParam as number, pageSize: 20 }
      const result = await getImageModels(params) // <-- Only difference
      // ... rest is identical
    },
    // ... identical config
  }))
}
```

**Refactor Suggestion**: Create a factory function:

```typescript
function createPaginatedModelQuery<T>(
  queryKey: string,
  fetcher: (params: PageParams) => Promise<Result<PaginatedResponse<T>>>,
  userId: () => string | undefined
) {
  return useInfiniteQuery(() => ({
    queryKey: [queryKey, userId()],
    queryFn: async ({ pageParam = 1 }) => {
      const result = await fetcher({ page: pageParam as number, pageSize: 20 })
      if (result.err) throw new Error(result.err)
      return result.ok
    },
    // ... shared config
  }))
}
```

**Effort**: Low - Single file change

---

#### 5. Repeated Context Provider Boilerplate

**Locations**:

- `/Users/peyton/code/ditto/ditto-app/src/hooks/useAuth.tsx:21-31`
- `/Users/peyton/code/ditto/ditto-app/src/hooks/useServices.tsx:15,101-107`
- `/Users/peyton/code/ditto/ditto-app/src/hooks/useModal.tsx:43,213-218`
- `/Users/peyton/code/ditto/ditto-app/src/hooks/useReadAloud.tsx:36,262-266`
- `/Users/peyton/code/ditto/ditto-app/src/hooks/useImageViewer.tsx:14,30-33`
- `/Users/peyton/code/ditto/ditto-app/src/contexts/ComposeContext.tsx:26,106-111`
- `/Users/peyton/code/ditto/ditto-app/src/hooks/useFontSize.tsx:16,59-62`
- `/Users/peyton/code/ditto/ditto-app/src/hooks/usePromptStorage.tsx:18,23-30`

**Duplicated Code**:

```typescript
// This exact pattern appears 12+ times:
const SomeContext = createContext<SomeContextType | undefined>(undefined)

export function useSomeContext() {
  const context = useContext(SomeContext)
  if (context === undefined) {
    throw new Error("useSomeContext must be used within a SomeProvider")
  }
  return context
}
```

**Refactor Suggestion**: Create a context factory utility:

```typescript
// src/lib/contextFactory.ts
export function createSafeContext<T>(name: string) {
  const Context = createContext<T | undefined>(undefined)

  function useContextSafe(): T {
    const context = useContext(Context)
    if (context === undefined) {
      throw new Error(`use${name} must be used within a ${name}Provider`)
    }
    return context
  }

  return [Context.Provider, useContextSafe] as const
}

// Usage:
const [AuthProvider, useAuth] = createSafeContext<AuthContextType>("Auth")
```

**Effort**: Medium - Requires updating 12 files but reduces boilerplate significantly

---

#### 6. Duplicated Zod Schema for Pair Details

**Locations**:

- `/Users/peyton/code/ditto/ditto-app/src/api/memories.ts:180-194` (SearchWithDetailsPairSchema)
- `/Users/peyton/code/ditto/ditto-app/src/api/kg.ts:324-338` (ComprehensivePairDetailsItemSchema)

**Duplicated Code**:

```typescript
// Both define nearly identical schemas with same transform:
const SearchWithDetailsPairSchema = z
  .object({
    id: z.string(),
    firestorePairId: z.string().optional(),
    title: z.string().nullable().optional(),
    description: z.string().nullable().optional(),
    timestamp: z.string().nullable(),
    subjects: z.array(SubjectSchema).default([]),
  })
  .transform((data) => ({
    ...data,
    title: data.title ?? "Memory",
    description: data.description ?? "",
    timestampFormatted: formatTimestamp(data.timestamp),
  }))
```

**Refactor Suggestion**: Extract to `src/types/pairDetails.ts` and import in both files.
**Effort**: Low - Simple extraction

---

### Medium (Worth Considering)

#### 7. Similar GraphSubject Schema Definitions

**Locations**:

- `/Users/peyton/code/ditto/ditto-app/src/api/memories.ts:292-298`
- `/Users/peyton/code/ditto/ditto-app/src/api/kg.ts:367-372`

**Duplicated Code**:

```typescript
// Identical schema in both files:
const GraphSubjectSchema = z.object({
  id: z.string(),
  title: z.string(),
  pairCount: z.number(),
})
export type GraphSubject = z.infer<typeof GraphSubjectSchema>
```

**Refactor Suggestion**: Consolidate into `src/types/common.ts`
**Effort**: Low

---

## Recommendations

1. [ ] **Priority 1**: Extract shared Memory/ContentV2 types to `src/types/memory.ts` - eliminates ~70 lines of duplication
2. [ ] **Priority 2**: Move `formatTimestamp` to `src/lib/time.ts` - 2 minute fix
3. [ ] **Priority 3**: Create `createPaginatedModelQuery` factory in useServices.tsx - reduces 60 lines to 20
4. [ ] **Priority 4**: Create `fetchAndValidate<T>` helper - biggest impact, eliminates pattern in 15+ files
5. [ ] **Priority 5**: Extract shared PairDetails schema - reduces duplication in memories.ts and kg.ts
6. [ ] **Priority 6**: Consider context factory for long-term maintainability

---

## Note on Missing src/control/ Directory

The CLAUDE.md file references `src/control/` with templates and agent logic, but this directory does not exist in the current codebase. The agent orchestration logic appears to have been:

- Moved to Python scripts (`scripts/programmer_agent_simulator/`)
- Distributed across `src/api/LLM.ts` for prompting
- Handled server-side in the backend

If the `src/control/` directory previously existed and was removed, consider updating CLAUDE.md to reflect the current architecture.

---

_Clean code reads like well-written prose. - Codex_
