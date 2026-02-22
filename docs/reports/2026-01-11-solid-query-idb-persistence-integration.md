# Solid Query IndexedDB Persistence Integration & Tooling Upgrade

**Author**: Peyton-Spencer\
**Date**: 2026-01-11\
**Topics Covered**: SolidJS migration, IndexedDB persistence, Solid Query, dependency cleanup, knip configuration, CI fixes, audio MIME types, tooling modernization, dead code cleanup

---

## Table of Contents

- [Executive Summary](#executive-summary)
- [Key Accomplishments](#key-accomplishments)
- [Technical Changes](#technical-changes)
- [Code References](#code-references)
- [Challenges & Solutions](#challenges--solutions)
- [Decisions Made](#decisions-made)
- [Testing & Iteration](#testing--iteration)
- [Dependencies & Breaking Changes](#dependencies--breaking-changes)
- [Next Steps](#next-steps)
- [Appendix: Verifying IndexedDB Persistence](#appendix-verifying-indexeddb-persistence)

---

## Executive Summary

This report covers three phases of work on the SolidJS migration branch (now practically complete, in final polish phase):

**Phase 1**: Re-integrated IndexedDB persistence for Solid Query. The `queryClient.ts` file was previously unused in the SolidJS branch but contained valuable persistence logic from the main branch. This integration enables client-side caching of query data, providing users with fast loading times even after closing and reopening the app.

**Phase 2**: Fixed 3 failing CI checks on PR #641 and modernized the tooling stack:

- Fixed test mock export name mismatch
- Added missing audio MIME types to content type definitions
- Replaced `depcheck` + `ts-prune` with `knip` (single unified tool)
- Centralized audio MIME type definitions into a single source of truth

**Phase 3**: Dead code cleanup using ts-prune analysis:

- Deleted 3 entirely unused files
- Removed dead function from API module
- Made internal functions non-exported in updateService
- Fixed pre-existing audio MIME type mismatches caught by tsgo

[back to top](#table-of-contents)

---

## Key Accomplishments

### Phase 1: IndexedDB Persistence

- Integrated `PersistQueryClientProvider` from `@tanstack/solid-query-persist-client` into App.tsx
- Enabled IndexedDB persistence for Solid Query cache with 1-hour TTL
- Removed `caniuse-lite` as a direct dependency (it's a transitive dependency of autoprefixer)
- Added missing `@vitest/coverage-v8` to devDependencies
- Cleaned up `knip.json` configuration

### Phase 2: CI Fixes & Tooling Upgrade

- Fixed test mock to use correct export name (`getComprehensivePairDetails` instead of `getComprehensivePairDetailsV1`)
- Added 8 missing audio MIME types to `PromptV2ContentType` and `ContentTypeV2`
- Replaced `depcheck` + `ts-prune` with `knip` for unified dependency/dead code checking
- Created `src/types/content.ts` as single source of truth for audio MIME types
- Updated CI workflow to use single `knip` job instead of separate `depcheck`/`dead-code-check` jobs
- Removed `.depcheckrc` in favor of `knip.json` configuration

### Phase 3: Dead Code Cleanup

- Deleted `src/api/memoryStats.ts` - entirely unused file
- Deleted `src/hooks/useRewardNotification.tsx` - entirely unused hook
- Deleted `src/components/ui/RewardNotification.tsx` - orphaned component
- Removed `getMemories` function from `src/api/getMemories.ts` (kept type exports)
- Made `validateVersion` and `compareVersions` internal in `src/lib/updateService.ts`
- Removed unused `UPDATE_AVAILABLE` constant and `UpdateStatus` type from updateService

[back to top](#table-of-contents)

---

## Technical Changes

### IndexedDB Persistence Integration

The existing `queryClient.ts` file provides:

- IndexedDB persister using `idb-keyval` library
- JSON serialization to strip non-serializable data (functions, symbols, etc.)
- 1-hour cache lifetime with automatic garbage collection
- Cache buster for invalidating caches on deploy
- Only successful queries are persisted (not pending/error states)

**Before**: App.tsx created a basic inline QueryClient with no persistence

```typescript
const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      retry: 1,
      staleTime: 5 * 60 * 1000,
    },
  },
})
// Used with <QueryClientProvider client={queryClient}>
```

**After**: App.tsx uses the configured queryClient with persistence

```typescript
import { persistOptions, queryClient } from "./lib/queryClient"
// Used with <PersistQueryClientProvider client={queryClient} persistOptions={persistOptions}>
```

### Centralized Audio MIME Types

Created a new shared types file to eliminate duplication across 4 files:

```typescript
// src/types/content.ts
export type AudioMimeType =
  | "audio/aac"
  | "audio/flac"
  | "audio/m4a"
  | "audio/mp3"
  | "audio/mp4"
  | "audio/mpeg"
  | "audio/mpga"
  | "audio/ogg"
  | "audio/pcm"
  | "audio/wav"
  | "audio/webm"
  | "audio/x-aac"
  | "audio/x-m4a"
  | "audio/x-wav"

export type PromptContentType =
  | "text"
  | "image"
  | "application/pdf"
  | AudioMimeType

export type StoredContentType =
  | PromptContentType
  | "tool_call"
  | "tool_result"
  | "tool_result_image"
  | "reasoning"
  | "seed_memories"
```

### Tooling Modernization: depcheck + ts-prune → knip

Replaced two separate tools with `knip`, which provides:

- Unused dependency detection (like depcheck)
- Dead code/export detection (like ts-prune)
- Unused file detection
- Duplicate export detection
- Configuration hints

**CI workflow change**:

```yaml
# Before: Two separate jobs
depcheck:
  - run: ./scripts/run-tool.ts depcheck
dead-code-check:
  - run: ./scripts/run-tool.ts ts-prune

# After: Single unified job
knip:
  - run: ./scripts/run-tool.ts knip
```

### Dependency Cleanup

| Dependency                             | Status                    | Reason                         |
| -------------------------------------- | ------------------------- | ------------------------------ |
| `@tanstack/solid-query-persist-client` | Now used                  | Integrated into App.tsx        |
| `idb-keyval`                           | Now used                  | Used by queryClient.ts         |
| `caniuse-lite`                         | Removed from package.json | Transitive dep of autoprefixer |
| `@vitest/coverage-v8`                  | Added to package.json     | Was used but unlisted          |
| `depcheck`                             | Removed                   | Replaced by knip               |
| `ts-prune`                             | Removed                   | Replaced by knip               |
| `knip`                                 | Added                     | Unified replacement            |

### Dead Code Cleanup (Phase 3)

Used `ts-prune` (via `bun find-dead-code`) to identify unused exports, then investigated each with subagents to determine if truly dead.

**Files deleted:**
| File | Reason |
|------|--------|
| `src/api/memoryStats.ts` | Exported `fetchMemoryStats` never imported anywhere |
| `src/hooks/useRewardNotification.tsx` | Hook never used in any component |
| `src/components/ui/RewardNotification.tsx` | Only imported by deleted hook |

**Code removed from existing files:**
| File | Change |
|------|--------|
| `src/api/getMemories.ts` | Removed `getMemories` function (types kept) |
| `src/lib/updateService.ts` | Removed `export` from `validateVersion`, `compareVersions` |
| `src/lib/updateService.ts` | Deleted `UPDATE_AVAILABLE` constant (never used) |
| `src/lib/updateService.ts` | Deleted `UpdateStatus` type (superseded by `UpdateServiceState` in common.ts) |

[back to top](#table-of-contents)

---

## Code References

### Phase 1: Persistence Integration

- Frontend: [`src/App.tsx`](../../src/App.tsx) - Replaced QueryClientProvider with PersistQueryClientProvider
- Frontend: [`src/lib/queryClient.ts`](../../src/lib/queryClient.ts) - IndexedDB persister and QueryClient configuration (now used)

### Phase 2: CI Fixes & Tooling

- Types: [`src/types/content.ts`](../../src/types/content.ts) - New centralized audio MIME types
- API: [`src/api/LLM.ts`](../../src/api/LLM.ts) - Updated to use PromptContentType
- API: [`src/api/memories.ts`](../../src/api/memories.ts) - Updated to use StoredContentType
- API: [`src/api/getMemories.ts`](../../src/api/getMemories.ts) - Updated to use StoredContentType
- Components: [`src/components/SendMessage.tsx`](../../src/components/SendMessage.tsx) - Updated to use AudioMimeType
- Tests: [`src/hooks/useMemoriesSearch.test.tsx`](../../src/hooks/useMemoriesSearch.test.tsx) - Fixed mock export name
- CI: [`.github/workflows/ci.yml`](../../.github/workflows/ci.yml) - Consolidated to single knip job
- Scripts: [`scripts/run-tool.ts`](../../scripts/run-tool.ts) - Updated tool mappings
- Config: [`knip.json`](../../knip.json) - Knip configuration
- Config: [`package.json`](../../package.json) - Dependency updates

### Phase 3: Dead Code Cleanup

- API: [`src/api/getMemories.ts`](../../src/api/getMemories.ts) - Removed dead `getMemories` function
- Lib: [`src/lib/updateService.ts`](../../src/lib/updateService.ts) - Made internal functions non-exported, removed dead exports

### Removed Files

- `.depcheckrc` - No longer needed with knip
- `src/api/memoryStats.ts` - Entirely unused
- `src/hooks/useRewardNotification.tsx` - Entirely unused
- `src/components/ui/RewardNotification.tsx` - Orphaned component

[back to top](#table-of-contents)

---

## Challenges & Solutions

### Challenge 1: Identifying Truly Unused Dependencies

**Problem**: The `knip.json` file had several dependencies in `ignoreDependencies` but it wasn't clear which were actually needed vs. which were just silencing false positives.

**Solution**: Removed all `ignoreDependencies` entries and ran knip to see what it reported:

- `caniuse-lite` - Marked as unused (transitive dep, safe to remove from package.json)
- `tw-animate-css` - Marked as unused (CSS import, knip can't trace, needs ignore)
- `vite-env` - Marked as unused (types package, implicit usage, needs ignore)
- `@vitest/coverage-v8` - Marked as "unlisted" (used but not in package.json, needed to add)

### Challenge 2: Test Mock Export Name Mismatch

**Problem**: The test file `useMemoriesSearch.test.tsx` was mocking `getComprehensivePairDetailsV1` but the actual export was `getComprehensivePairDetails`.

**Solution**: Updated the mock to use the correct export name. This was caught by tsgo (TypeScript Go) which is stricter than the previous TypeScript version.

### Challenge 3: Audio MIME Type Duplication

**Problem**: Audio MIME types were duplicated in 4 different files (`LLM.ts`, `memories.ts`, `getMemories.ts`, `SendMessage.tsx`), leading to inconsistencies when new types were added.

**Solution**: Created `src/types/content.ts` as a single source of truth with hierarchical type definitions:

- `AudioMimeType` - 14 supported audio formats
- `PromptContentType` - For LLM API requests (text, image, pdf, audio)
- `StoredContentType` - For memories/conversations (adds tool call types)

### Challenge 4: Knip Finding Legitimate Dead Code

**Problem**: Knip correctly identified `src/lib/queryClient.ts` and its dependencies as unused, which would break CI.

**Solution**: After Phase 1 integrated queryClient.ts, these dependencies became legitimately used. The remaining unused dependencies (`@tanstack/solid-query-persist-client`, `idb-keyval`) were added to ignoreDependencies temporarily to match previous behavior.

### Challenge 5: Distinguishing Dead Code from False Positives

**Problem**: ts-prune reports all unused exports, but many are intentionally exported (types for external use, module re-exports, shadcn components with unused variants).

**Solution**: Used subagents to investigate each potentially dead export:

- Checked if the export was imported anywhere in the codebase
- Verified if it was a type that might be used externally
- Confirmed component usage patterns before deletion

This prevented accidental deletion of legitimately used code while identifying truly dead code.

[back to top](#table-of-contents)

---

## Decisions Made

### Phase 1: Persistence

1. **Use PersistQueryClientProvider instead of custom persistence logic** - The tanstack library provides a well-tested solution that integrates directly with Solid Query

2. **1-hour cache TTL** - Balanced between freshness and performance; matches the existing configuration in queryClient.ts

### Phase 2: Tooling

3. **Replace depcheck + ts-prune with knip** - Single tool that does both, actively maintained, more comprehensive

4. **Centralize audio types in src/types/content.ts** - Eliminates duplication, easier to maintain, clear hierarchy of types

5. **Disable knip's file/export checks initially** - Focus on dependency checking first (matching previous behavior), can enable gradually

6. **Keep some dependencies in ignoreDependencies** - `tw-animate-css` and `vite-env` are legitimately used but knip can't trace CSS imports or implicit type usage

### Phase 3: Dead Code

7. **Keep type exports even when functions are dead** - `getMemories.ts` exports useful types (`ContentTypeV2`, `Memory`, etc.) even though the function was unused

8. **Make internal functions non-exported rather than deleting** - `validateVersion` and `compareVersions` are used internally by updateService, just shouldn't be exported

9. **Use subagents for investigation** - Running 5 parallel subagents to investigate different potentially-dead exports was more efficient than sequential investigation

[back to top](#table-of-contents)

---

## Testing & Iteration

### Tests Performed

- **Unit Tests**: All 57 tests passing across 4 test files
  - `src/lib/formatNumber.test.ts` - 14 tests ✅
  - `src/lib/utils.test.ts` - 14 tests ✅
  - `src/hooks/useMediaQuery.test.tsx` - 8 tests ✅
  - `src/hooks/useMemoriesSearch.test.tsx` - 21 tests ✅
- **Typecheck**: tsgo passes with no errors
- **Knip Analysis**: Clean output with only configuration hints
- **Depcheck**: No issues (before removal)

### Iteration Cycles

| Iteration | Focus                           | Changes                                                        | Result             |
| --------- | ------------------------------- | -------------------------------------------------------------- | ------------------ |
| 1         | Initial persistence integration | Added PersistQueryClientProvider, imported from queryClient.ts | Success            |
| 2         | Dependency audit                | Removed all ignoreDependencies to test                         | Found 4 issues     |
| 3         | Cleanup                         | Restored needed ignores, fixed package.json                    | Clean knip output  |
| 4         | CI fix - test mock              | Fixed getComprehensivePairDetails mock name                    | Tests pass         |
| 5         | CI fix - audio types            | Added missing audio MIME types                                 | Typecheck passes   |
| 6         | Tooling upgrade                 | Replaced depcheck + ts-prune with knip                         | CI passes          |
| 7         | Audio type refactor             | Created src/types/content.ts                                   | All checks pass    |
| 8         | Dead code analysis              | Ran ts-prune, launched 5 subagents                             | Identified 5 areas |
| 9         | Delete dead files               | Removed memoryStats, useRewardNotification, RewardNotification | Clean              |
| 10        | Clean updateService             | Made internal functions non-exported, removed dead exports     | Typecheck passes   |

[back to top](#table-of-contents)

---

## Dependencies & Breaking Changes

### Dependencies Added

- `knip` - `^5.80.2` - Unified dependency/dead code checker (replaces depcheck + ts-prune)
- `@vitest/coverage-v8` - `^4.0.16` - Was used in vite.config.ts but not listed in package.json

### Dependencies Removed

- `depcheck` - `1.4.7` - Replaced by knip
- `ts-prune` - `0.10.3` - Replaced by knip
- `caniuse-lite` - Transitive dependency of autoprefixer, no need for direct dependency

### No Breaking Changes

All changes are backward-compatible:

- Persistence integration is additive
- Audio MIME type changes are type-level only
- Tooling changes only affect CI

[back to top](#table-of-contents)

---

## Next Steps

1. ~~**Run `bun install`** to update lockfile with dependency changes~~ ✅ Done
2. **Consider extending cache TTL** - Current 1-hour may be too short for better offline support
3. **Monitor IndexedDB storage** - Ensure cache doesn't grow unbounded
4. **Enable more knip checks gradually** - Currently `files`, `exports`, `types`, `enumMembers`, `duplicates` are disabled; can enable as dead code is cleaned up
5. ~~**Clean up identified dead code**~~ ✅ Done - Deleted memoryStats.ts, useRewardNotification.tsx, RewardNotification.tsx; cleaned updateService.ts
6. **Final SolidJS polish** - Migration is practically complete, just polishing remaining details
7. **Continue dead code cleanup** - ts-prune still reports many unused exports; most are shadcn components or intentional type exports, but some may be legitimately dead

> **Note on cache buster**: No need to increment `CACHE_BUSTER` from `v1` since SolidJS uses a different IndexedDB key (`ditto-solid-query`) than the old React version. Users migrating will start with a fresh cache automatically.

[back to top](#table-of-contents)

---

## Appendix: Verifying IndexedDB Persistence

To verify that query caching is working correctly:

### Chrome DevTools

1. Open DevTools (`F12` or `Cmd+Option+I`)
2. Go to **Application** tab
3. In the left sidebar, expand **Storage > IndexedDB**
4. Look for **keyval-store** database
5. Click on **keyval** object store
6. Find the key `ditto-solid-query`

### What to Look For

- **Key exists**: Cache is being written successfully
- **Value structure**: Should contain serialized query data with:
  - `clientState.queries` - Array of cached queries
  - `timestamp` - When the cache was last updated
  - `buster` - Should match `CACHE_BUSTER` value (`v1`)

### Testing Persistence

1. Load the app and make some queries (view conversations, etc.)
2. Check IndexedDB - data should appear
3. Close the browser completely
4. Reopen the app
5. Data should load instantly from cache (before network requests complete)

### Clearing the Cache

To force a fresh start:

- DevTools > Application > IndexedDB > keyval-store > Right-click > Delete database
- Or increment `CACHE_BUSTER` in `src/lib/queryClient.ts`

[back to top](#table-of-contents)
