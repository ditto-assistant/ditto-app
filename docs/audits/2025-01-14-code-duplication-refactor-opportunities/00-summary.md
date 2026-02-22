# Audit Summary: Code Duplication Refactor Opportunities

**Lead Auditor**: Claude (Coordinator)
**Date**: 2025-01-14
**Audit Type**: Code Quality - Duplication Detection
**Scope**: Full-stack codebase (Frontend: ditto-app/src/, Backend: backend/)

---

## Audit Team

| Auditor               | Specialty             | Status          | Key Findings             |
| --------------------- | --------------------- | --------------- | ------------------------ |
| 📐 Codex (Components) | Frontend Components   | ⚠️ Issues Found | 4 high priority patterns |
| 📐 Codex (Hooks)      | React/SolidJS Hooks   | ⚠️ Issues Found | 5 high priority patterns |
| 📐 Codex (API/Utils)  | API Layer & Utilities | ⚠️ Issues Found | 8 high priority patterns |
| 📐 Codex (Screens)    | Page Components       | ⚠️ Issues Found | 3 high priority patterns |
| 📐 Codex (Control)    | Agent/Orchestration   | ⚠️ Issues Found | 6 high priority patterns |
| 📐 Codex (Backend)    | Go Backend            | ⚠️ Issues Found | 6 high priority patterns |

---

## Executive Summary

This audit identified **32+ distinct code duplication patterns** across the Ditto codebase representing approximately **800-1000 lines** of duplicated or near-duplicated code. The most impactful opportunities are:

1. **Frontend**: Repeated memory fetching logic, vendor icon utilities, and skeleton animations
2. **Hooks**: Identical pagination query patterns and context provider boilerplate
3. **API Layer**: Duplicated error handling patterns (401 checks, validation, catch blocks)
4. **Backend**: Identical SSE streaming logic across LLM providers

All identified refactors are **low to medium risk** with **minimal breaking change potential**. Most involve extracting shared utilities or creating factory functions.

**Overall Status**: ⚠️ Needs Attention - Multiple easy wins available

---

## Finding Summary

| Severity            | Count | Primary Sources  |
| ------------------- | ----- | ---------------- |
| 🟠 High (Easy Wins) | 32    | All areas        |
| 🟡 Medium           | 8     | Backend, API     |
| 🟢 Low              | 6     | Screens, Control |

---

## Top 10 Quick Wins (Highest Impact, Lowest Effort)

### 1. Extract `formatTimestamp` to shared utility

**Files**: `src/api/memories.ts`, `src/api/kg.ts`
**Effort**: 5 minutes | **Lines saved**: ~15

### 2. Remove duplicate `ErrorPaymentRequired`

**Files**: `src/api/userPreferences.ts` (use `@/types/errors` instead)
**Effort**: 2 minutes | **Lines saved**: ~5

### 3. Create `useMemoryViewer` hook

**Files**: `MemoryResultCard.tsx`, `SeedMemoriesDisplay.tsx`, `MarkdownRenderer.tsx`
**Effort**: 15 minutes | **Lines saved**: ~60

### 4. Extract `getVendorIcon` and `VENDOR_COLORS`

**Files**: `ModelCard.tsx`, `ModelRow.tsx`, `SelectedModel.tsx`
**Effort**: 10 minutes | **Lines saved**: ~50

### 5. Create `formatTime` utility for audio/video

**Files**: `AudioControlsOverlay.tsx`, `MessagePartsRenderer.tsx`, `ImageViewer.tsx`
**Effort**: 5 minutes | **Lines saved**: ~15

### 6. Refactor `useReducedMotion` to use `useMediaQuery`

**Files**: `src/hooks/useReducedMotion.tsx`
**Effort**: 5 minutes | **Lines saved**: ~40

### 7. Create paginated query factory function

**Files**: `src/hooks/useServices.tsx`
**Effort**: 15 minutes | **Lines saved**: ~30

### 8. Extract Memory/ContentV2 types to shared location

**Files**: `src/api/getMemories.ts`, `src/api/memories.ts`
**Effort**: 10 minutes | **Lines saved**: ~70

### 9. Create `WriteJSON` helper (Backend)

**Files**: 15+ API handlers
**Effort**: 10 minutes | **Lines saved**: ~30

### 10. Extract SSE streaming logic (Backend)

**Files**: `mistral.go`, `llama.go`, `cerebras.go`
**Effort**: 30 minutes | **Lines saved**: ~120

---

## Consolidated Recommendations by Area

### Frontend Components

1. [ ] Create `useMemoryViewer` hook for memory fetching logic
2. [ ] Extract `getVendorIcon` + `VENDOR_COLORS` to `vendor-utils.tsx`
3. [ ] Move `formatTime` to `src/lib/time-utils.ts`
4. [ ] Add `animate-skeleton-pulse` Tailwind class or `<SkeletonBox>` component

### Hooks

1. [ ] Create `createPaginatedQuery` factory in `useServices.tsx`
2. [ ] Refactor `useReducedMotion` to use `useMediaQuery`
3. [ ] Consider `createContextHook` factory for boilerplate reduction
4. [ ] Centralize cache duration constants

### API Layer

1. [ ] Remove duplicate `ErrorPaymentRequired` in userPreferences.ts
2. [ ] Extract `formatTimestamp` to `src/lib/time.ts`
3. [ ] Consolidate Memory/ContentV2 types to `src/types/memory.ts`
4. [ ] Create `src/lib/api-helpers.ts` with error handling utilities

### Backend (Go)

1. [ ] Extract SSE streaming logic to shared `llm.StreamOpenAICompatible()`
2. [ ] Create `WriteJSON`/`WriteJSONWithCache` response helpers
3. [ ] Create `WithUserID` middleware wrapper
4. [ ] Extract `LazyAPIKey` utility for thread-safe API key initialization

---

## Estimated Impact

| Area                | Files Affected | Lines Reducible | Effort        |
| ------------------- | -------------- | --------------- | ------------- |
| Frontend Components | 10+            | ~150            | 2 hours       |
| Hooks               | 8+             | ~120            | 1.5 hours     |
| API Layer           | 15+            | ~400            | 3 hours       |
| Backend             | 15+            | ~310            | 2 hours       |
| **Total**           | **48+**        | **~980**        | **8.5 hours** |

---

## Individual Reports

- [📐 Codex - Frontend Components](./codex-components.md)
- [📐 Codex - Hooks](./codex-hooks.md)
- [📐 Codex - API & Utils](./codex-api-utils.md)
- [📐 Codex - Screens](./codex-screens.md)
- [📐 Codex - Control/Agent](./codex-control.md)
- [📐 Codex - Backend](./codex-backend.md)

---

## Notes

- **CLAUDE.md Update Needed**: The file references `src/control/` which no longer exists in the codebase
- All refactors can be done incrementally without requiring coordinated changes
- Priority should be given to high-frequency patterns (API error handling, context providers)

---

_Audit coordinated by Claude - Lead Auditor_
