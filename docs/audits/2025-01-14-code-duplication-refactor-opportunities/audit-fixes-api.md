# API & Utils Code Duplication - Fix Plan

**Date**: 2025-01-14
**Source Audit**: codex-api-utils.md
**Priority**: High - Easy wins with significant code reduction

---

## Summary Table

| Finding                        | Files Affected | LOC Reduction  | Effort | Priority |
| ------------------------------ | -------------- | -------------- | ------ | -------- |
| Duplicate ErrorPaymentRequired | 2              | ~5             | Low    | P0       |
| Duplicate formatTimestamp      | 2              | ~15            | Low    | P0       |
| 401 Error Handling Pattern     | 15+ files      | ~60            | Medium | P1       |
| Error Response Handling        | 15+ files      | ~100           | Medium | P1       |
| Zod Validation Error Handling  | 12+ files      | ~50            | Low    | P1       |
| Catch Block Error Handling     | 20+ files      | ~80            | Low    | P1       |
| Model Schema Duplication       | 2              | ~80            | Low    | P2       |
| Memory/ContentV2 Types         | 2              | ~70            | Low    | P2       |
| **Total**                      | **20 files**   | **~460 lines** |        |          |

---

## Work Packages

### WP-1: Create Shared API Helpers (Foundation)

**Priority**: P0 - Must be completed first

**Objective**: Create a new `src/lib/api-helpers.ts` file with reusable utilities that will be used by subsequent work packages.

#### 1.1 Create api-helpers.ts

**New File**: `/Users/peyton/code/ditto/ditto-app/src/lib/api-helpers.ts`

```typescript
import { z } from "zod"
import { Result } from "@/types/common"
import { ErrorPaymentRequired } from "@/types/errors"

/**
 * Standard API error messages
 */
export const API_ERRORS = {
  UNAUTHORIZED: "User not logged in",
  UNKNOWN: "Unknown error occurred",
  INVALID_RESPONSE: "Invalid response from server",
} as const

/**
 * Checks response for 401 status and returns appropriate Result error
 * @returns Result error if 401, null otherwise
 */
export function checkAuthError<T>(response: Response): Result<T> | null {
  if (response.status === 401) {
    return { err: API_ERRORS.UNAUTHORIZED }
  }
  return null
}

/**
 * Checks response for 401 status and returns Error
 * For functions returning Promise<T | Error>
 */
export function checkAuthErrorAsError(response: Response): Error | null {
  if (response.status === 401) {
    return new Error(API_ERRORS.UNAUTHORIZED)
  }
  return null
}

/**
 * Checks response for 402 status and returns ErrorPaymentRequired
 */
export function checkPaymentError(response: Response): Error | null {
  if (response.status === 402) {
    return ErrorPaymentRequired
  }
  return null
}

/**
 * Builds an error from a non-ok response
 * @param response - The failed response
 * @param action - Description of the action that failed (e.g., "update preferences")
 */
export async function buildErrorResponse(
  response: Response,
  action: string
): Promise<Error> {
  const errorText = await response.text()
  return new Error(
    `Failed to ${action}: HTTP ${response.status} - ${errorText}`
  )
}

/**
 * Validates response data against a Zod schema
 * @param schema - Zod schema to validate against
 * @param data - Data to validate
 * @param context - Optional context for error logging
 * @returns Validated data or Error
 */
export function validateResponse<T>(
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
    return new Error(API_ERRORS.INVALID_RESPONSE)
  }
  return result.data
}

/**
 * Validates response data against a Zod schema, returning Result type
 * @param schema - Zod schema to validate against
 * @param data - Data to validate
 * @param context - Context for error messages
 */
export function validateResponseAsResult<T>(
  schema: z.ZodType<T>,
  data: unknown,
  context: string
): Result<T> {
  const result = schema.safeParse(data)
  if (!result.success) {
    console.error("Zod validation error:", result.error.flatten())
    return {
      err: `${context}: Invalid data received. Error: ${result.error.message}`,
    }
  }
  return { ok: result.data }
}

/**
 * Handles catch block errors consistently
 * @param error - The caught error
 * @param context - Description of what operation failed
 */
export function handleCatchError(error: unknown, context: string): Error {
  console.error(`Error ${context}:`, error)
  return error instanceof Error ? error : new Error(API_ERRORS.UNKNOWN)
}

/**
 * Handles catch block errors, returning Result type
 * @param error - The caught error
 * @param context - Context for error message (function name)
 */
export function handleCatchErrorAsResult<T>(
  error: unknown,
  context: string
): Result<T> {
  console.error("Fetch error:", error)
  return { err: `${context}: Network error: ${error}` }
}
```

**Verification**:

- [ ] File created at correct location
- [ ] All imports resolve correctly
- [ ] TypeScript compiles without errors
- [ ] Run `bun lint` to verify no linting errors

---

### WP-2: Quick Wins - Single File Fixes

**Priority**: P0 - Can be done in parallel with WP-1
**Workers**: 1

#### 2.1 Remove Duplicate ErrorPaymentRequired

**File**: `/Users/peyton/code/ditto/ditto-app/src/api/userPreferences.ts`

**Current Code** (line 11-12):

```typescript
// Special error for payment required
export const ErrorPaymentRequired = new Error("Payment required")
```

**Fix**: Replace with import from types/errors

```typescript
import { ErrorPaymentRequired } from "@/types/errors"
```

**Verification**:

- [ ] Remove the duplicate definition (lines 11-12)
- [ ] Add import at top of file
- [ ] Run `bun lint` - no errors
- [ ] Run `bun run build` - builds successfully

---

#### 2.2 Extract formatTimestamp to lib/time.ts

**Files**:

- `/Users/peyton/code/ditto/ditto-app/src/api/kg.ts` (lines 315-322)
- `/Users/peyton/code/ditto/ditto-app/src/api/memories.ts` (lines 170-177)
- `/Users/peyton/code/ditto/ditto-app/src/lib/time.ts` (add new function)

**Add to lib/time.ts**:

```typescript
/**
 * Format a timestamp string for display
 * Returns empty string if timestamp is null or invalid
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

**Update kg.ts**:

- Remove lines 314-322 (the local formatTimestamp function)
- Add import: `import { formatTimestamp } from "@/lib/time"`

**Update memories.ts**:

- Remove lines 169-177 (the local formatTimestamp function)
- Add import: `import { formatTimestamp } from "@/lib/time"`

**Verification**:

- [ ] Function added to lib/time.ts
- [ ] Both kg.ts and memories.ts import from lib/time.ts
- [ ] Local definitions removed from both files
- [ ] Run `bun lint` and `bun run build`

---

### WP-3: Consolidate Type Definitions

**Priority**: P2
**Workers**: 1
**Dependencies**: None

#### 3.1 Consolidate Memory/ContentV2 Types

**Primary File**: `/Users/peyton/code/ditto/ditto-app/src/api/memories.ts`
**File to Update**: `/Users/peyton/code/ditto/ditto-app/src/api/getMemories.ts`

**Approach**: Keep definitions in `memories.ts` (more complete with Zod schema), update `getMemories.ts` to re-export.

**Update getMemories.ts** - Replace type definitions with:

```typescript
// Re-export shared types from memories.ts
export {
  type ContentTypeV2,
  type ContentV2,
  type Memory,
  CreateImageResultSchema,
} from "./memories"

// Keep only the ToolCallData and ToolCallResponse exports if they differ
// After review: these are identical, so they should also be re-exported
export type { ToolCallData, ToolCallResponse } from "./memories"
```

**Note**: The `memories.ts` file uses interface syntax while keeping them non-exported. Update memories.ts to export the types:

**Update memories.ts** - Add exports:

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

export type ContentTypeV2 = StoredContentType
```

**Verification**:

- [ ] Types exported from memories.ts
- [ ] getMemories.ts re-exports from memories.ts
- [ ] All files importing from getMemories.ts still work
- [ ] Run `bun lint` and `bun run build`

---

#### 3.2 Consolidate Model Schema Definitions

**Files**:

- `/Users/peyton/code/ditto/ditto-app/src/api/services.ts` (lines 17-55)
- `/Users/peyton/code/ditto/ditto-app/src/api/modelServices.ts` (lines 8-62)

**Approach**: Create shared schema file, both files import from it.

**New File**: `/Users/peyton/code/ditto/ditto-app/src/api/schemas/model.ts`

```typescript
import { z } from "zod"
import { Model } from "@/types/llm"

// Base schema for common model capabilities (shared between image and LLM models)
export const BaseModelCapabilitiesSchema = z.object({
  name: z.string() as z.ZodType<Model>,
  displayName: z.string(),
  description: z.string(),
  version: z.string(),
  provider: z.string(),
  modelFamily: z.string(),
  modelFamilyDisplayName: z.string(),
  modelFlavor: z.string(),
  speedLevel: z.number(),
  intelligenceLevel: z.number(),
  creativityLevel: z.number(),
  staminaLevel: z.number(),
  characterClass: z.string(),
  personality: z.string(),
  specialAbility: z.string(),
  strengths: z.string(),
  weaknesses: z.string(),
  avatarStyle: z.string(),
  minimumTier: z.number().optional().default(0),
})

// Schema for image model capabilities
export const ImageModelSchema = BaseModelCapabilitiesSchema.extend({
  imageSize: z.string(),
  imageOrientation: z.string(),
  isDateTagged: z.boolean().optional(),
  isDisabled: z.boolean().optional(),
  cost: z.number(),
})

// Schema for LLM model capabilities
export const LLMModelSchema = BaseModelCapabilitiesSchema.extend({
  supportsTools: z.boolean(),
  isDateTagged: z.boolean(),
  isDisabled: z.boolean().optional(),
  attachableImageCount: z.number(),
  costPerMillionInputTokens: z.number(),
  costPerMillionOutputTokens: z.number(),
})

export type ImageModel = z.infer<typeof ImageModelSchema>
export type LLMModel = z.infer<typeof LLMModelSchema>
```

**Update services.ts**:

- Remove lines 17-58 (schema definitions)
- Add import: `import { LLMModelSchema, ImageModelSchema, LLMModel, ImageModel } from "./schemas/model"`

**Update modelServices.ts**:

- Remove lines 8-65 (schema definitions)
- Add import: `import { LLMModelSchema, ImageModelSchema, LLMModel } from "./schemas/model"`

**Verification**:

- [ ] New schemas/model.ts file created
- [ ] Both services.ts and modelServices.ts import from schemas/model.ts
- [ ] Run `bun lint` and `bun run build`

---

### WP-4: Apply API Helpers to Files

**Priority**: P1
**Workers**: 2-3 (can be parallelized by file)
**Dependencies**: WP-1 must be complete

This is the largest work package. Each sub-task updates one or more files to use the shared helpers.

#### 4.1 Files Using Result Type Pattern

These files return `Result<T>` and should use `checkAuthError`, `validateResponseAsResult`, and `handleCatchErrorAsResult`.

**Files**:

- `/Users/peyton/code/ditto/ditto-app/src/api/subscriptions.ts`
- `/Users/peyton/code/ditto/ditto-app/src/api/services.ts`
- `/Users/peyton/code/ditto/ditto-app/src/api/modelServices.ts`
- `/Users/peyton/code/ditto/ditto-app/src/api/kg.ts`
- `/Users/peyton/code/ditto/ditto-app/src/api/memories.ts`
- `/Users/peyton/code/ditto/ditto-app/src/api/getUser.ts`

**Pattern to Replace**:

```typescript
// BEFORE
if (response.status === 401) {
  return { err: "User not logged in" }
}

// AFTER
const authError = checkAuthError(response)
if (authError) return authError
```

**Catch Block Pattern**:

```typescript
// BEFORE
} catch (error) {
  console.error("Fetch error:", error)
  return { err: `functionName: Network error: ${error}` }
}

// AFTER
} catch (error) {
  return handleCatchErrorAsResult(error, "functionName")
}
```

---

#### 4.2 Files Using Error Return Pattern

These files return `Promise<T | Error>` and should use `checkAuthErrorAsError`, `checkPaymentError`, `buildErrorResponse`, `validateResponse`, and `handleCatchError`.

**Files**:

- `/Users/peyton/code/ditto/ditto-app/src/api/userPreferences.ts`
- `/Users/peyton/code/ditto/ditto-app/src/api/getSingleMemory.ts`
- `/Users/peyton/code/ditto/ditto-app/src/api/bucket.ts`
- `/Users/peyton/code/ditto/ditto-app/src/api/createUser.ts`
- `/Users/peyton/code/ditto/ditto-app/src/api/tos.ts`
- `/Users/peyton/code/ditto/ditto-app/src/api/updateUserName.ts`
- `/Users/peyton/code/ditto/ditto-app/src/api/appPreferences.ts`
- `/Users/peyton/code/ditto/ditto-app/src/api/userDrafts.ts`
- `/Users/peyton/code/ditto/ditto-app/src/api/userContent.ts`
- `/Users/peyton/code/ditto/ditto-app/src/api/personalitySync.ts`

**Example Refactor** (userPreferences.ts):

```typescript
// BEFORE
import { BASE_URL } from "@/firebaseConfig"
import { fetchWithDittoHeaders } from "@/lib/fetch"
// ... other imports

export const ErrorPaymentRequired = new Error("Payment required")

export async function updateUserPreferences(
  userID: string,
  preferences: UserPreferencesUpdate
): Promise<User | Error> {
  try {
    const response = await fetchWithDittoHeaders(...)

    if (response.status === 401) {
      return new Error("User not logged in")
    }

    if (response.status === 402) {
      return ErrorPaymentRequired
    }

    if (!response.ok) {
      const errorText = await response.text()
      return new Error(
        `Failed to update preferences: HTTP ${response.status} - ${errorText}`
      )
    }

    const data = await response.json()
    const validatedData = UserSchema.safeParse(data)
    if (!validatedData.success) {
      console.error("Validation error:", validatedData.error)
      return new Error("Invalid response from server")
    }

    return validatedData.data
  } catch (error) {
    console.error("Error updating user preferences:", error)
    return error instanceof Error ? error : new Error("Unknown error occurred")
  }
}

// AFTER
import { BASE_URL } from "@/firebaseConfig"
import { fetchWithDittoHeaders } from "@/lib/fetch"
import {
  checkAuthErrorAsError,
  checkPaymentError,
  buildErrorResponse,
  validateResponse,
  handleCatchError,
} from "@/lib/api-helpers"
// ... other imports

export async function updateUserPreferences(
  userID: string,
  preferences: UserPreferencesUpdate
): Promise<User | Error> {
  try {
    const response = await fetchWithDittoHeaders(...)

    const authError = checkAuthErrorAsError(response)
    if (authError) return authError

    const paymentError = checkPaymentError(response)
    if (paymentError) return paymentError

    if (!response.ok) {
      return buildErrorResponse(response, "update preferences")
    }

    const data = await response.json()
    return validateResponse(UserSchema, data, "updateUserPreferences")
  } catch (error) {
    return handleCatchError(error, "updating user preferences")
  }
}
```

**Verification per file**:

- [ ] Import api-helpers functions
- [ ] Replace 401 check with checkAuthErrorAsError
- [ ] Replace 402 check with checkPaymentError (if applicable)
- [ ] Replace error response building with buildErrorResponse
- [ ] Replace Zod validation with validateResponse
- [ ] Replace catch block with handleCatchError
- [ ] Run `bun lint` and `bun run build`

---

## Recommended Worker Assignment

| Worker   | Work Package    | Files                                                                |
| -------- | --------------- | -------------------------------------------------------------------- |
| Worker 1 | WP-1, WP-2      | api-helpers.ts, userPreferences.ts, kg.ts, memories.ts, time.ts      |
| Worker 2 | WP-3            | getMemories.ts, services.ts, modelServices.ts, schemas/model.ts      |
| Worker 3 | WP-4.1          | subscriptions.ts, services.ts, modelServices.ts, kg.ts               |
| Worker 4 | WP-4.2 (part 1) | bucket.ts, createUser.ts, tos.ts, updateUserName.ts                  |
| Worker 5 | WP-4.2 (part 2) | appPreferences.ts, userDrafts.ts, userContent.ts, personalitySync.ts |

**Recommended Total Workers**: 3-5

- **Minimum (3 workers)**: 1 for foundation (WP-1, WP-2), 1 for types (WP-3), 1 for API updates (WP-4)
- **Optimal (5 workers)**: Parallel execution as shown in table above
- **Maximum benefit cutoff**: 5 workers (beyond this, coordination overhead exceeds benefit)

---

## Execution Order

1. **Phase 1** (Parallel):
   - WP-1: Create api-helpers.ts (required by WP-4)
   - WP-2: Quick wins (independent)
   - WP-3: Type consolidation (independent)

2. **Phase 2** (After WP-1):
   - WP-4: Apply helpers to all API files

---

## Final Verification Checklist

- [ ] `bun lint` passes with no errors
- [ ] `bun run build` completes successfully
- [ ] All tests pass (if any exist for API layer)
- [ ] No TypeScript errors in IDE
- [ ] Verify removed code is not imported elsewhere (search for removed exports)

---

## Risk Assessment

| Risk                                        | Mitigation                                                    |
| ------------------------------------------- | ------------------------------------------------------------- |
| Breaking changes to exports                 | Search for all imports before removing/moving exports         |
| Type incompatibility after consolidation    | Ensure consolidated types match both original definitions     |
| Helper functions don't cover all edge cases | Review each file's specific error handling before refactoring |

---

## Notes

- The `src/api/CLAUDE.md` file documents the current pattern of returning `T | Error`. The helpers maintain this pattern.
- Some files (like `services.ts`) use `Result<T>` type from `@/types/common` while others return raw `Error`. The helpers support both patterns.
- The `ErrorPaymentRequired` constant in `types/errors.ts` has more metadata than the one in `userPreferences.ts`. Files should use the richer version.
