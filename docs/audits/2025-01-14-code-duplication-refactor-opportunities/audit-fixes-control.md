# Control/Agent Audit Fix Plan

**Auditor**: Planner-Control
**Date**: 2025-01-14
**Source**: codex-control.md audit report

---

## Summary Table

| #   | Finding                                    | Files Affected | Estimated LOC Reduction | Priority       |
| --- | ------------------------------------------ | -------------- | ----------------------- | -------------- |
| 1   | Duplicated Memory/Content type definitions | 2              | ~70 lines               | High           |
| 2   | Duplicated formatTimestamp helper          | 2              | ~15 lines               | High           |
| 3   | Duplicated Zod PairDetails schema          | 2              | ~30 lines               | High           |
| 4   | Duplicated GraphSubject schema             | 2              | ~10 lines               | Medium         |
| 5   | Identical infinite query pagination logic  | 1 (internal)   | ~30 lines               | Medium         |
| 6   | Repeated API error handling pattern        | 10+            | ~150+ lines             | Low (deferred) |
| 7   | Context provider boilerplate               | 8+             | ~40 lines               | Low (deferred) |

**Total Estimated LOC Reduction**: ~155 lines (immediate) + ~190 lines (deferred)

---

## Work Packages

### Work Package 1: Memory/Content Type Consolidation (High Priority)

**Goal**: Extract duplicated Memory, ContentV2, and related types to a single source of truth.

#### Fix 1.1: Create shared memory types file

**Current Locations**:

- `/Users/peyton/code/ditto/ditto-app/src/api/getMemories.ts` (lines 1-60)
- `/Users/peyton/code/ditto/ditto-app/src/api/memories.ts` (lines 1-71)

**Duplicated Code** (identical in both files):

```typescript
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
  similarity?: number
  children?: Memory[]
  input?: ContentV2[]
  output?: ContentV2[]
  seedMemories?: Array<{
    pairID: string
    parent?: string
    preview?: string
    timestamp?: string
  }>
  hasImages?: boolean
  imageUrls?: string[]
}
```

**Fix Approach**:

1. Create new file: `/Users/peyton/code/ditto/ditto-app/src/types/memory.ts`
2. Move all shared types to the new file:
   - `ContentTypeV2` (type alias)
   - `ToolCallData` (interface)
   - `ToolCallResponse` (interface)
   - `ContentV2` (interface)
   - `Memory` (interface)
   - `CreateImageResultSchema` (Zod schema)
   - `CreateImageResult` (type)
3. Export all types from the new file
4. Update imports in `getMemories.ts`:
   - Remove lines 1-60 (type definitions)
   - Add import: `import { ContentTypeV2, ToolCallData, ToolCallResponse, ContentV2, Memory, CreateImageResultSchema } from "@/types/memory"`
5. Update imports in `memories.ts`:
   - Remove lines 1-71 (type definitions)
   - Add import: `import { ContentV2, Memory } from "@/types/memory"`
   - Keep MemorySchema as it's specific to this file

**Verification Steps**:

```bash
# Type check
bun run build

# Verify imports work
grep -r "from.*getMemories" src/
grep -r "from.*memories" src/

# Run linter
bun lint
```

---

### Work Package 2: Shared Utility Functions (High Priority)

**Goal**: Consolidate duplicated helper functions into shared utilities.

#### Fix 2.1: Consolidate formatTimestamp to src/lib/time.ts

**Current Locations**:

- `/Users/peyton/code/ditto/ditto-app/src/api/memories.ts` (lines 169-177)
- `/Users/peyton/code/ditto/ditto-app/src/api/kg.ts` (lines 314-322)

**Duplicated Code** (identical in both files):

```typescript
function formatTimestamp(timestamp: string | null): string {
  if (!timestamp) return ""
  try {
    return new Date(timestamp).toLocaleString()
  } catch {
    return ""
  }
}
```

**Fix Approach**:

1. Add function to existing file: `/Users/peyton/code/ditto/ditto-app/src/lib/time.ts`
2. Export the function:
   ```typescript
   /**
    * Format timestamp string for display.
    * Returns empty string if timestamp is null or invalid.
    */
   export function formatTimestamp(timestamp: string | null): string {
     if (!timestamp) return ""
     try {
       return new Date(timestamp).toLocaleString()
     } catch {
       return ""
     }
   }
   ```
3. Update `/Users/peyton/code/ditto/ditto-app/src/api/memories.ts`:
   - Remove lines 169-177 (local function)
   - Add import: `import { formatTimestamp } from "@/lib/time"`
4. Update `/Users/peyton/code/ditto/ditto-app/src/api/kg.ts`:
   - Remove lines 314-322 (local function)
   - Add import: `import { formatTimestamp } from "@/lib/time"`

**Verification Steps**:

```bash
# Type check
bun run build

# Verify no broken imports
grep -r "formatTimestamp" src/

# Run linter
bun lint
```

---

### Work Package 3: Shared Zod Schemas (High Priority)

**Goal**: Extract duplicated Zod schemas to shared locations.

#### Fix 3.1: Consolidate PairSubject and PairDetails schemas

**Current Locations**:

- `/Users/peyton/code/ditto/ditto-app/src/api/memories.ts` (lines 160-194) - `SearchWithDetailsPairSubjectSchema`, `SearchWithDetailsPairSchema`
- `/Users/peyton/code/ditto/ditto-app/src/api/kg.ts` (lines 305-341) - `PairSubjectSchema`, `ComprehensivePairDetailsItemSchema`

**Duplicated Code**:
Both files define nearly identical schemas for pair subjects and pair details with the same transform logic.

**Fix Approach**:

1. Create new file: `/Users/peyton/code/ditto/ditto-app/src/types/pairDetails.ts`
2. Move shared schemas:

   ```typescript
   import { z } from "zod"
   import { formatTimestamp } from "@/lib/time"

   // Schema for pair subject (used in memory search and KG details)
   export const PairSubjectSchema = z.object({
     id: z.string(),
     subjectText: z.string(),
     description: z.string().optional(),
     pairCount: z.number().default(0),
     isKeySubject: z.boolean(),
   })
   export type PairSubject = z.infer<typeof PairSubjectSchema>

   // Schema for pair details with timestamp formatting
   export const PairDetailsSchema = z
     .object({
       id: z.string(),
       firestorePairId: z.string().optional(),
       title: z.string().nullable().optional(),
       description: z.string().nullable().optional(),
       timestamp: z.string().nullable(),
       subjects: z.array(PairSubjectSchema).default([]),
     })
     .transform((data) => ({
       ...data,
       title: data.title ?? "Memory",
       description: data.description ?? "",
       timestampFormatted: formatTimestamp(data.timestamp),
     }))
   export type PairDetails = z.infer<typeof PairDetailsSchema>
   ```

3. Update `memories.ts`:
   - Remove lines 160-194 (local schemas)
   - Add import: `import { PairSubjectSchema, PairDetailsSchema, PairDetails } from "@/types/pairDetails"`
   - Rename usages: `SearchWithDetailsPairSchema` -> `PairDetailsSchema`, `SearchWithDetailsPairSubjectSchema` -> `PairSubjectSchema`
4. Update `kg.ts`:
   - Remove lines 305-341 (local schemas)
   - Add import: `import { PairSubjectSchema, PairDetailsSchema, PairDetails, PairSubject } from "@/types/pairDetails"`
   - Remove local `PairSubject` type and `ComprehensivePairDetailsItemSchema`
   - Update usages to use shared types

**Note**: The schemas have minor differences:

- `memories.ts` uses default title "Memory"
- `kg.ts` uses default title "Memory Pair"

The shared schema will use "Memory" as the default. If different defaults are needed, a factory function can be added later.

**Verification Steps**:

```bash
# Type check
bun run build

# Verify no broken imports
grep -r "PairSubject\|PairDetails\|SearchWithDetails" src/

# Run linter
bun lint
```

#### Fix 3.2: Consolidate GraphSubject schema

**Current Locations**:

- `/Users/peyton/code/ditto/ditto-app/src/api/memories.ts` (lines 292-298)
- `/Users/peyton/code/ditto/ditto-app/src/api/kg.ts` (lines 366-372)

**Duplicated Code** (identical in both files):

```typescript
const GraphSubjectSchema = z.object({
  id: z.string(),
  title: z.string(),
  pairCount: z.number(),
})
export type GraphSubject = z.infer<typeof GraphSubjectSchema>
```

**Fix Approach**:

1. Add to existing file: `/Users/peyton/code/ditto/ditto-app/src/types/common.ts`
2. Add schema and type:
   ```typescript
   // Schema for lightweight graph subject
   export const GraphSubjectSchema = z.object({
     id: z.string(),
     title: z.string(),
     pairCount: z.number(),
   })
   export type GraphSubject = z.infer<typeof GraphSubjectSchema>
   ```
3. Update `memories.ts`:
   - Remove lines 292-298
   - Add to existing import: `import { Result, GraphSubjectSchema, GraphSubject } from "@/types/common"`
4. Update `kg.ts`:
   - Remove lines 366-372
   - Add to existing import: `import { GraphSubjectSchema, GraphSubject, ... } from "@/types/common"`

**Verification Steps**:

```bash
# Type check
bun run build

# Verify exports
grep -r "GraphSubject" src/

# Run linter
bun lint
```

---

### Work Package 4: Infinite Query Factory (Medium Priority)

**Goal**: Reduce duplication in useServices.tsx by creating a factory function.

#### Fix 4.1: Create paginated query factory

**Current Location**:

- `/Users/peyton/code/ditto/ditto-app/src/hooks/useServices.tsx` (lines 17-76)

**Current Code** (two nearly identical functions):

```typescript
function usePromptModelsQuery(userId: () => string | undefined) {
  return useInfiniteQuery(() => ({
    queryKey: ["promptModels", userId()],
    queryFn: async ({ pageParam = 1 }) => {
      const params: PageParams = { page: pageParam as number, pageSize: 20 }
      const result = await getPromptModels(params)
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
  // Nearly identical, only differs in queryKey and fetcher
}
```

**Fix Approach**:

1. Create factory function in `/Users/peyton/code/ditto/ditto-app/src/hooks/useServices.tsx`:

   ```typescript
   import { Result } from "@/types/common"

   // Generic type for paginated responses
   type PaginatedResponse<T> = {
     items: T[] | null
     page: number
     nextPage: number
     prevPage?: number
     pageSize: number
   }

   // Factory function for paginated model queries
   function createPaginatedModelQuery<T>(
     queryKey: string,
     fetcher: (params: PageParams) => Promise<Result<PaginatedResponse<T>>>,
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
         if (!page || !page.items) return undefined
         if (page.items.length < page.pageSize) return undefined
         return page.nextPage
       },
       enabled: !!userId(),
       placeholderData: (prev) => prev ?? undefined,
     }))
   }
   ```

2. Replace the two query functions:

   ```typescript
   function usePromptModelsQuery(userId: () => string | undefined) {
     return createPaginatedModelQuery("promptModels", getPromptModels, userId)
   }

   function useImageModelsQuery(userId: () => string | undefined) {
     return createPaginatedModelQuery("imageModels", getImageModels, userId)
   }
   ```

**Verification Steps**:

```bash
# Type check
bun run build

# Test services provider works
# Manual: verify model selection still works in Settings

# Run linter
bun lint
```

---

### Work Package 5: Deferred - API Error Handling Helper (Low Priority)

**Goal**: Create a generic `fetchAndValidate<T>` helper to reduce API boilerplate.

**Current Pattern** (appears 15+ times across API files):

```typescript
try {
  const response = await fetchWithDittoHeaders(...)
  if (response.status === 401) return { err: "User not logged in" }
  if (response.ok) {
    const rawData: unknown = await response.json()
    const result = SomeSchema.safeParse(rawData)
    if (result.success) return { ok: result.data }
    else return { err: `Invalid data received. Error: ${result.error.message}` }
  } else {
    return { err: `Unable to fetch data. Error: ${response.status}` }
  }
} catch (error) {
  return { err: `Unable to fetch data. Error: ${error}` }
}
```

**Recommendation**: Defer this refactor as it:

1. Touches 15+ files with potential for regressions
2. Some API functions have special error handling (403, 400, etc.)
3. Better suited for a dedicated API cleanup sprint

**Future Fix Location**: `/Users/peyton/code/ditto/ditto-app/src/lib/apiHelpers.ts`

---

### Work Package 6: Deferred - Context Factory (Low Priority)

**Goal**: Create a context factory utility to reduce provider boilerplate.

**Current Pattern** (appears 8+ times):

```typescript
const SomeContext = createContext<SomeContextType | undefined>(undefined)

export function useSomeContext() {
  const context = useContext(SomeContext)
  if (context === undefined) {
    throw new Error("useSomeContext must be used within a SomeProvider")
  }
  return context
}
```

**Recommendation**: Defer this refactor as:

1. The boilerplate is small (~6 lines per context)
2. SolidJS contexts have specific patterns that differ slightly from React
3. Some contexts use `null` vs `undefined` as initial value
4. Risk/reward ratio is low

**Future Fix Location**: `/Users/peyton/code/ditto/ditto-app/src/lib/contextFactory.ts`

---

## Recommended Worker Allocation

| Work Package                   | Complexity | Recommended Workers |
| ------------------------------ | ---------- | ------------------- |
| WP1: Memory Type Consolidation | Medium     | 1                   |
| WP2: Utility Functions         | Low        | 1                   |
| WP3: Shared Zod Schemas        | Medium     | 1                   |
| WP4: Infinite Query Factory    | Low        | 1                   |

**Total Recommended Workers**: 1-2 workers (WP1-WP4 can be done sequentially by 1 worker, or split across 2 workers)

**Execution Order**:

1. WP2 first (creates dependency for WP3)
2. WP1 (no dependencies)
3. WP3 (depends on WP2)
4. WP4 (no dependencies, can run in parallel)

---

## Cross-Audit Dependencies

This audit has overlapping findings with:

- **API Audit**: The API error handling pattern (Finding #6) should be coordinated with API audit fixes
- **Hooks Audit**: The infinite query factory (WP4) may duplicate efforts in hooks audit

**Recommendation**: Check the API and Hooks audit fix plans before starting WP4-6 to avoid duplicate work.

---

## File Creation Summary

| New File                   | Purpose                                      |
| -------------------------- | -------------------------------------------- |
| `src/types/memory.ts`      | Shared Memory, ContentV2, ToolCallData types |
| `src/types/pairDetails.ts` | Shared PairSubject, PairDetails schemas      |

| Modified File               | Changes                                                                    |
| --------------------------- | -------------------------------------------------------------------------- |
| `src/lib/time.ts`           | Add formatTimestamp function                                               |
| `src/types/common.ts`       | Add GraphSubjectSchema                                                     |
| `src/api/getMemories.ts`    | Import from src/types/memory.ts                                            |
| `src/api/memories.ts`       | Import from src/types/memory.ts, src/types/pairDetails.ts, src/lib/time.ts |
| `src/api/kg.ts`             | Import from src/types/pairDetails.ts, src/types/common.ts, src/lib/time.ts |
| `src/hooks/useServices.tsx` | Add factory function, refactor query hooks                                 |
