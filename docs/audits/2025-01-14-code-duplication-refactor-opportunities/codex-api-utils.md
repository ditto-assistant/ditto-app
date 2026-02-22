# Codex's Code Duplication Report - API & Utils

**Auditor**: Codex
**Specialty**: Code Quality - Duplication Detection
**Date**: 2025-01-14
**Scope**: src/api/ and src/lib/ (utility layer)

---

## Executive Summary

The API layer shows consistent patterns but contains significant code duplication across 20 API files. The most impactful opportunities are: (1) duplicated error handling boilerplate in every API function, (2) duplicate `ErrorPaymentRequired` definitions in multiple files, (3) nearly identical Zod schema definitions for model capabilities, and (4) duplicate type definitions for Memory/ContentV2 across files.

**Status**: Issues Found

---

## Findings

### High (Easy Wins)

#### 1. Duplicate ErrorPaymentRequired Definitions

**Locations**:

- `/Users/peyton/code/ditto/ditto-app/src/api/userPreferences.ts:12`
- `/Users/peyton/code/ditto/ditto-app/src/types/errors.ts:1-9`
- `/Users/peyton/code/ditto/ditto-app/src/api/LLM.ts:9` (imports from types/errors)

**Duplicated Code**:

In `userPreferences.ts`:

```typescript
// Special error for payment required
export const ErrorPaymentRequired = new Error("Payment required")
```

In `types/errors.ts`:

```typescript
export const ErrorPaymentRequired = new Error(
  "Payment Required. Please check your token balance.",
  {
    cause: {
      status: 402,
      message: "Payment Required. Please check your token balance.",
    },
  }
)
```

**Refactor Suggestion**: Remove the duplicate definition in `userPreferences.ts` and import from `@/types/errors` consistently across all files. The version in `types/errors.ts` is more complete with cause metadata.

**Effort**: Low - Single import change in userPreferences.ts

---

#### 2. Repeated 401 Error Handling Pattern

**Locations**:

- `/Users/peyton/code/ditto/ditto-app/src/api/subscriptions.ts:37-39`
- `/Users/peyton/code/ditto/ditto-app/src/api/userPreferences.ts:42-44`
- `/Users/peyton/code/ditto/ditto-app/src/api/getSingleMemory.ts:15-17`
- `/Users/peyton/code/ditto/ditto-app/src/api/bucket.ts:29-31`
- `/Users/peyton/code/ditto/ditto-app/src/api/createUser.ts:26-28`
- `/Users/peyton/code/ditto/ditto-app/src/api/tos.ts:83-85,135-137`
- `/Users/peyton/code/ditto/ditto-app/src/api/updateUserName.ts:28-30`
- `/Users/peyton/code/ditto/ditto-app/src/api/appPreferences.ts:23-25,64-66`
- `/Users/peyton/code/ditto/ditto-app/src/api/userDrafts.ts:36-38,66-68`
- `/Users/peyton/code/ditto/ditto-app/src/api/services.ts:98-100,150-152`
- `/Users/peyton/code/ditto/ditto-app/src/api/modelServices.ts:80-82`
- `/Users/peyton/code/ditto/ditto-app/src/api/userContent.ts:89-91,136-138,264-266,301-303,331-333`
- `/Users/peyton/code/ditto/ditto-app/src/api/kg.ts:102-104,144-146,242-244,422-424,471-473,529-531,591-593`
- `/Users/peyton/code/ditto/ditto-app/src/api/getUser.ts:74-76`
- `/Users/peyton/code/ditto/ditto-app/src/api/personalitySync.ts:49-51,84-86,178-180`
- `/Users/peyton/code/ditto/ditto-app/src/api/memories.ts:130-132,250-252,348-350`

**Duplicated Code** (appears 30+ times across files):

Pattern A (Result type):

```typescript
if (response.status === 401) {
  return { err: "User not logged in" }
}
```

Pattern B (Error type):

```typescript
if (response.status === 401) {
  return new Error("User not logged in")
}
```

**Refactor Suggestion**: Create a helper function in `src/lib/fetch.ts` or a new `src/lib/api-helpers.ts`:

```typescript
// Option 1: Throw approach (simpler)
function checkAuthError(response: Response): void {
  if (response.status === 401) {
    throw new Error("User not logged in")
  }
}

// Option 2: Result approach
function handleAuthError<T>(response: Response): Result<T> | null {
  if (response.status === 401) {
    return { err: "User not logged in" }
  }
  return null
}
```

**Effort**: Medium - Requires touching many files but is mechanical search-replace

---

#### 3. Duplicate Error Response Handling Pattern

**Locations**:

- `/Users/peyton/code/ditto/ditto-app/src/api/bucket.ts:33-37`
- `/Users/peyton/code/ditto/ditto-app/src/api/userPreferences.ts:51-55`
- `/Users/peyton/code/ditto/ditto-app/src/api/appPreferences.ts:27-31,67-71`
- `/Users/peyton/code/ditto/ditto-app/src/api/userDrafts.ts:40-44,70-74`
- `/Users/peyton/code/ditto/ditto-app/src/api/userContent.ts:93-97,140-144,268-272,305-309,335-339`
- `/Users/peyton/code/ditto/ditto-app/src/api/personalitySync.ts:53-57,87-91,186-190`

**Duplicated Code** (appears 15+ times):

```typescript
if (!response.ok) {
  const errorText = await response.text()
  return new Error(`Failed to [action]: HTTP ${response.status} - ${errorText}`)
}
```

**Refactor Suggestion**: Create a generic error handler:

```typescript
async function handleErrorResponse(
  response: Response,
  action: string
): Promise<Error> {
  const errorText = await response.text()
  return new Error(
    `Failed to ${action}: HTTP ${response.status} - ${errorText}`
  )
}
```

**Effort**: Low - Simple utility extraction

---

#### 4. Duplicate Zod Validation Error Handling

**Locations**:

- `/Users/peyton/code/ditto/ditto-app/src/api/bucket.ts:42-45`
- `/Users/peyton/code/ditto/ditto-app/src/api/userPreferences.ts:63-66`
- `/Users/peyton/code/ditto/ditto-app/src/api/appPreferences.ts:36-40,78-82`
- `/Users/peyton/code/ditto/ditto-app/src/api/userDrafts.ts:79-82`
- `/Users/peyton/code/ditto/ditto-app/src/api/userContent.ts:102-105,148-152,276-280,343-346`
- `/Users/peyton/code/ditto/ditto-app/src/api/personalitySync.ts:63-66,98-101,195-199`

**Duplicated Code** (appears 12+ times):

```typescript
const validatedData = SomeSchema.safeParse(data)
if (!validatedData.success) {
  console.error("Validation error:", validatedData.error)
  return new Error("Invalid response from server")
}
```

**Refactor Suggestion**: Create a generic validation helper:

```typescript
function validateResponse<T>(
  schema: z.ZodType<T>,
  data: unknown,
  context?: string
): T | Error {
  const result = schema.safeParse(data)
  if (!result.success) {
    console.error(
      `Validation error${context ? ` (${context})` : ""}:`,
      result.error
    )
    return new Error("Invalid response from server")
  }
  return result.data
}
```

**Effort**: Low - Single utility function, mechanical replacement

---

#### 5. Duplicate Catch Block Error Handling

**Locations**:

- `/Users/peyton/code/ditto/ditto-app/src/api/bucket.ts:48-50`
- `/Users/peyton/code/ditto/ditto-app/src/api/userPreferences.ts:69-71`
- `/Users/peyton/code/ditto/ditto-app/src/api/appPreferences.ts:43-45,73-75`
- `/Users/peyton/code/ditto/ditto-app/src/api/userDrafts.ts:48-50,85-87`
- `/Users/peyton/code/ditto/ditto-app/src/api/userContent.ts:108-110,155-157,285-287,313-315,350-352`
- `/Users/peyton/code/ditto/ditto-app/src/api/tos.ts:59-63,104-108,147-151`
- `/Users/peyton/code/ditto/ditto-app/src/api/personalitySync.ts:69-71,104-106,202-204`

**Duplicated Code** (appears 20+ times):

```typescript
} catch (error) {
  console.error("Error [doing something]:", error)
  return error instanceof Error ? error : new Error("Unknown error occurred")
}
```

**Refactor Suggestion**: Create a wrapper function:

```typescript
function handleCatchError(error: unknown, context: string): Error {
  console.error(`Error ${context}:`, error)
  return error instanceof Error ? error : new Error("Unknown error occurred")
}
```

**Effort**: Low - Single utility, mechanical replacement

---

#### 6. Duplicate Model Schema Definitions

**Locations**:

- `/Users/peyton/code/ditto/ditto-app/src/api/services.ts:17-55`
- `/Users/peyton/code/ditto/ditto-app/src/api/modelServices.ts:8-62`

**Duplicated Code**:

Both files define nearly identical `LLMModelSchema` and `ImageModelSchema`:

In `services.ts`:

```typescript
const BaseModelCapabilitiesSchema = z.object({
  name: z.string() as z.ZodType<Model>,
  displayName: z.string(),
  description: z.string(),
  version: z.string(),
  provider: z.string(),
  // ... 15+ more fields
})

const LLMModelSchema = BaseModelCapabilitiesSchema.extend({
  supportsTools: z.boolean(),
  // ...
})
```

In `modelServices.ts`:

```typescript
const LLMModelSchema = z.object({
  name: z.string(),
  displayName: z.string(),
  description: z.string(),
  version: z.string(),
  provider: z.string(),
  // ... 15+ more fields (same as above)
})
```

**Refactor Suggestion**: Move schemas to a shared `src/api/schemas/model.ts` file and import in both places. The `services.ts` version uses a `BaseModelCapabilitiesSchema` which is the better pattern.

**Effort**: Low - Extract to shared file, update imports

---

#### 7. Duplicate Memory/ContentV2 Type Definitions

**Locations**:

- `/Users/peyton/code/ditto/ditto-app/src/api/getMemories.ts:1-60`
- `/Users/peyton/code/ditto/ditto-app/src/api/memories.ts:1-71`

**Duplicated Code**:

Both files define identical interfaces:

```typescript
export interface ToolCallData {
  id: string
  name: string
  args: Record<string, unknown>
  rawArguments?: string
}

export interface ToolCallResponse {
  id: string
  output: string
}

export interface ContentV2 {
  type: ContentTypeV2
  content: string
  toolCall?: ToolCallData
  toolCallResponse?: ToolCallResponse
  // ... more fields
}

export interface Memory {
  id: string
  score: number
  timestamp: Date
  // ... more fields
}
```

**Refactor Suggestion**: Keep definitions in one file (suggest `memories.ts` as it's the newer API) and have `getMemories.ts` re-export from there, or move to `src/types/memory.ts`.

**Effort**: Low - Move to shared location, update imports

---

#### 8. Duplicate formatTimestamp Helper Function

**Locations**:

- `/Users/peyton/code/ditto/ditto-app/src/api/kg.ts:315-322`
- `/Users/peyton/code/ditto/ditto-app/src/api/memories.ts:170-177`

**Duplicated Code**:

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

**Refactor Suggestion**: Move to `src/lib/time.ts` (which already exists) or a new `src/lib/formatters.ts`.

**Effort**: Low - Single function extraction

---

### Medium Priority

#### 9. Similar Paginated API Fetch Patterns

**Locations**:

- `/Users/peyton/code/ditto/ditto-app/src/api/services.ts:77-124` (getPromptModels)
- `/Users/peyton/code/ditto/ditto-app/src/api/services.ts:129-176` (getImageModels)

**Duplicated Code**:

These two functions are nearly identical, differing only in endpoint URL and schema:

```typescript
export async function getPromptModels(
  params: PageParams = { page: 1, pageSize: 50 }
): Promise<Result<PaginatedLLMModels>> {
  try {
    const validParams = PageParamsSchema.parse(params)
    const queryParams = new URLSearchParams({
      page: validParams.page.toString(),
      pageSize: validParams.pageSize.toString(),
    })

    const response = await fetchWithDittoHeaders(
      () => `${BASE_URL}/api/v2/services/prompt?${queryParams}`,
      { method: "GET", headers: { Accept: "application/json" } }
    )

    // ... identical error handling
    // ... identical validation logic
  } catch (error) {
    // ... identical catch block
  }
}
```

**Refactor Suggestion**: Create a generic paginated fetch helper:

```typescript
async function fetchPaginatedResource<T>(
  endpoint: string,
  schema: z.ZodType<T>,
  params: PageParams
): Promise<Result<T>> {
  // Shared implementation
}
```

**Effort**: Medium - Requires generic type handling

---

#### 10. Duplicate URL Building with Query Params

**Locations**:

- `/Users/peyton/code/ditto/ditto-app/src/api/kg.ts:92-95,135-138,461-464,519-522,581-584`
- `/Users/peyton/code/ditto/ditto-app/src/api/memories.ts:228-238,330-339`

**Duplicated Pattern**:

```typescript
const url = new URL(routes.someEndpoint(userID))
url.searchParams.set("param1", String(value1))
url.searchParams.set("param2", String(value2))
// ... sort arrays for cache keys
const sortedIds = [...ids].sort()
url.searchParams.set("ids", sortedIds.join(","))
```

**Refactor Suggestion**: Create URL builder utilities:

```typescript
function buildUrlWithParams(
  baseUrl: string,
  params: Record<string, string | number | string[]>
): URL {
  const url = new URL(baseUrl)
  for (const [key, value] of Object.entries(params)) {
    if (Array.isArray(value)) {
      url.searchParams.set(key, [...value].sort().join(","))
    } else {
      url.searchParams.set(key, String(value))
    }
  }
  return url
}
```

**Effort**: Medium - Requires careful parameter handling

---

## Recommendations

1. [ ] **Immediate**: Remove duplicate `ErrorPaymentRequired` in `userPreferences.ts` - import from `@/types/errors`
2. [ ] **Immediate**: Extract `formatTimestamp` to `src/lib/time.ts`
3. [ ] **Short-term**: Create `src/api/schemas/model.ts` for shared model schemas
4. [ ] **Short-term**: Consolidate Memory/ContentV2 types to single location (`src/types/memory.ts`)
5. [ ] **Short-term**: Create `src/lib/api-helpers.ts` with:
   - `handleCatchError(error, context)`
   - `validateResponse(schema, data, context)`
   - `buildErrorResponse(response, action)`
6. [ ] **Medium-term**: Create generic `fetchPaginatedResource` helper
7. [ ] **Medium-term**: Create `buildUrlWithParams` utility for consistent URL construction

---

## Impact Assessment

| Refactor                           | Files Affected | Lines Reduced | Risk     |
| ---------------------------------- | -------------- | ------------- | -------- |
| ErrorPaymentRequired consolidation | 2              | ~5            | Very Low |
| formatTimestamp extraction         | 2              | ~15           | Very Low |
| Model schema consolidation         | 2              | ~80           | Low      |
| Memory types consolidation         | 2              | ~70           | Low      |
| Error handling helpers             | 15+            | ~200          | Low      |
| Paginated fetch helper             | 2+             | ~50           | Medium   |

---

_Clean code reads like well-written prose. - Codex_
