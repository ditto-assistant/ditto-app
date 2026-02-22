# Audit Summary: createSignal to createStore Analysis

**Lead Auditor**: Claude (Coordinator)
**Date**: 2026-01-17
**Audit Type**: SolidJS State Primitive Analysis
**Scope**: Identify `createSignal` usages that would benefit from `createStore`

---

## Audit Team

| Auditor           | Specialty            | Status          | Findings          |
| ----------------- | -------------------- | --------------- | ----------------- |
| ⚡ Reactive-Alpha | Hooks directory      | ⚠️ Issues Found | 1 high, 1 medium  |
| ⚡ Reactive-Beta  | Components directory | ⚠️ Issues Found | 1 high, 3 medium  |
| ⚡ Reactive-Gamma | Screens/Control/Lib  | ✅ Minor Issues | 2 moderate, 3 low |

---

## Executive Summary

The codebase demonstrates **generally good practices** with createSignal usage. Out of 85+ files analyzed containing createSignal, the vast majority correctly use signals for primitive values, wholesale object replacements, or arrays replaced entirely.

**2 high-priority candidates** were identified where createStore would provide meaningful improvements. The useConversationHistory.tsx optimisticMessage pattern is the most impactful opportunity, as it handles high-frequency streaming updates with nested array mutations.

**Overall Status**: ⚠️ Needs Attention (2 high-priority refactoring opportunities)

---

## Finding Summary

| Severity   | Count | Primary Source                                                                          |
| ---------- | ----- | --------------------------------------------------------------------------------------- |
| 🔴 High    | 2     | useConversationHistory.tsx, SendMessage.tsx                                             |
| 🟠 Medium  | 4     | useModal.tsx, MemoriesDashboardContent.tsx, DesktopLayout.tsx, MemoriesNetworkGraph.tsx |
| 🟡 Low     | 3     | Various (acceptable as-is)                                                              |
| ✅ Correct | 75+   | All auditors                                                                            |

---

## High Priority Items

### 1. `useConversationHistory.tsx` - optimisticMessage

**Location**: `src/hooks/useConversationHistory.tsx:92-93`
**Pattern**: `createSignal<OptimisticMemory | null>` with nested `output` array mutations

The `OptimisticMemory` object has a nested `output` array that is frequently mutated during streaming with **13 separate setter calls** that create new object copies just to update specific nested properties.

**Recommendation**: Migrate to `createStore` with `produce()`:

```typescript
const [optimisticMessage, setOptimisticMessage] = createStore<{
  current: OptimisticMemory | null
}>({ current: null })

// Use produce for targeted mutations
setOptimisticMessage(
  produce((state) => {
    if (!state.current) return
    const lastItem = state.current.output[state.current.output.length - 1]
    if (lastItem?.type === "text") {
      lastItem.content += responseChunk
    }
  })
)
```

### 2. `SendMessage.tsx` - uploadProgress

**Location**: `src/components/SendMessage.tsx:88-92`
**Pattern**: Object with `current`, `total`, `currentFile` properties updated independently during uploads

**Recommendation**: Convert to createStore for granular property updates:

```typescript
const [uploadProgress, setUploadProgress] = createStore<{...} | null>(null)
setUploadProgress("current", c => c + 1)
```

---

## Medium Priority Items

| File                                 | Signal                     | Issue                                                                 |
| ------------------------------------ | -------------------------- | --------------------------------------------------------------------- |
| `useModal.tsx:51-53`                 | `modals`                   | Keyed object with individual modal entries added/removed              |
| `MemoriesDashboardContent.tsx:85-97` | `searchState`              | Object with multiple properties updated at different lifecycle phases |
| `DesktopLayout.tsx:103-115`          | `graphSearchState`         | Same pattern as MemoriesDashboardContent                              |
| `MemoriesNetworkGraph.tsx:162-178`   | Multiple selection signals | Could consolidate into discriminated union store                      |

---

## Consolidated Recommendations

### Immediate Actions (High Priority)

1. [ ] **Migrate `optimisticMessage` to createStore** - _via Reactive-Alpha_ - High-frequency streaming updates would benefit from fine-grained reactivity
2. [ ] **Convert `uploadProgress` to createStore** - _via Reactive-Beta_ - Eliminates object recreation during upload loop

### Short-Term (Medium Priority)

3. [ ] **Consolidate search state patterns** - _via Reactive-Beta_ - MemoriesDashboardContent and DesktopLayout share identical patterns; consider shared hook with createStore
4. [ ] **Refactor modal registry** - _via Reactive-Alpha_ - `useModal.tsx` would be more idiomatic with createStore

### No Action Required

5. Coordinate-pair signals (`{ x, y }`) - correctly using createSignal
6. Primitive values (boolean, number, string) - correctly using createSignal
7. Arrays replaced wholesale - correctly using createSignal

---

## Individual Reports

- [⚡ Reactive-Alpha's Hooks Report](./reactive-alpha-hooks.md)
- [⚡ Reactive-Beta's Components Report](./reactive-beta-components.md)
- [⚡ Reactive-Gamma's Screens/Control/Lib Report](./reactive-gamma-screens-control-lib.md)

---

_Audit coordinated by Claude - Lead Auditor_
