# Reactive-Alpha Audit Report: createSignal to createStore Analysis

**Auditor**: Reactive-Alpha
**Directory**: `src/hooks/`
**Date**: 2026-01-17
**Focus**: Identifying `createSignal` usages that would benefit from `createStore`

---

## Executive Summary

Analyzed 17 files in `src/hooks/` containing `createSignal` usage. Found **3 candidates** for migration to `createStore`, with **1 high-priority** recommendation. The majority of signals are correctly used for primitive values or wholesale object replacement.

---

## High Priority Findings

### 1. `useConversationHistory.tsx` - OptimisticMemory Signal

**File**: `/Users/peyton/code/ditto/ditto-app/src/hooks/useConversationHistory.tsx`
**Line**: 92-93

```typescript
const [optimisticMessage, setOptimisticMessage] =
  createSignal<OptimisticMemory | null>(null)
```

**Issue**: The `OptimisticMemory` object has nested `output` array that is frequently mutated property-by-property with complex spread operations:

```typescript
// Line 213-248 - updateOptimisticResponse
setOptimisticMessage((prev) => {
  if (!prev) return prev
  const currentOutput = prev.output || []
  // ... complex array manipulation with spreads
  return {
    ...prev,
    output: [
      ...currentOutput,
      { type: "text" as const, content: responseChunk },
    ],
  }
})

// Line 329-370 - setImagePartial
setOptimisticMessage((prev) => {
  // ... iterate through output array, find and update specific item
  const updatedOutput = [...currentOutput]
  for (let i = updatedOutput.length - 1; i >= 0; i--) {
    if (updatedOutput[i].type === "tool_result_image") {
      updatedOutput[i] = { ...updatedOutput[i], content: dataUrl }
      // ...
    }
  }
  return { ...prev, output: updatedOutput }
})
```

**Evidence**: The file contains **13 separate `setOptimisticMessage` calls** that create new object copies just to update specific nested properties in the `output` array.

**Recommendation**: **MIGRATE to createStore**. This is a prime candidate because:

1. The `output` array has individual items updated (not replaced wholesale)
2. Heavy use of spread operators to maintain immutability
3. Multiple functions update different nested properties
4. Fine-grained reactivity would reduce unnecessary re-renders

**Proposed Change**:

```typescript
const [optimisticMessage, setOptimisticMessage] = createStore<{
  value: OptimisticMemory | null
}>({ value: null })

// Then update with produce() for mutations:
setOptimisticMessage("value", "output", (output) => [
  ...output,
  { type: "text", content: responseChunk },
])
```

---

### 2. `useModal.tsx` - Modal Registry Object

**File**: `/Users/peyton/code/ditto/ditto-app/src/hooks/useModal.tsx`
**Line**: 51-53

```typescript
const [modals, setModals] = createSignal<{
  [key in ModalId]?: SingleModalState
}>({})
```

**Issue**: This is a dictionary/record type where individual modal entries are added/removed/updated:

```typescript
// Line 84-91 - Opening a modal
setModals((prev) => ({
  ...prev,
  [id]: {
    component: registration.component,
    zIndex: getMaxZIndex() + 1,
    initialTabId: tabId,
  },
}))

// Line 95-98 - Closing a modal
setModals((prev) => {
  const { [id]: _, ...rest } = prev
  return rest
})

// Line 101-123 - Bringing modal to front
setModals((prev) => ({
  ...prev,
  [id]: { ...currentModal, zIndex: maxZIndex + 1 },
}))
```

**Recommendation**: **CONSIDER migration**. The pattern shows property-by-property updates on a keyed object, which `createStore` handles more efficiently:

```typescript
const [modals, setModals] = createStore<Record<ModalId, SingleModalState>>({})

// Opening: setModals(id, { component, zIndex, initialTabId })
// Closing: setModals(id, undefined) or use reconcile
// Bring to front: setModals(id, "zIndex", newZIndex)
```

**Priority**: Medium - The current implementation works correctly, but `createStore` would be more idiomatic for SolidJS and enable fine-grained reactivity on individual modal states.

---

### 3. `useCameraAvailability.tsx` - CameraInfoData Object

**File**: `/Users/peyton/code/ditto/ditto-app/src/hooks/useCameraAvailability.tsx`
**Line**: 232-239

```typescript
const [info, setInfo] = createSignal<CameraInfoData>({
  hasCamera: false,
  cameraCount: 0,
  hasMultipleCameras: false,
  devices: [],
  categorized: { frontCameras: [], backCameras: [] },
  isLoading: true,
})
```

**Analysis**: While this is a complex object with nested arrays, it's **always replaced wholesale**:

```typescript
// Line 264-271
setInfo({
  hasCamera: count > 0,
  cameraCount: count,
  hasMultipleCameras: count > 1,
  devices: videoDevices,
  categorized,
  isLoading: false,
})
```

**Recommendation**: **KEEP as createSignal**. The object is replaced entirely after camera enumeration, not mutated property-by-property. This is the correct use of `createSignal`.

---

## Correctly Used Signals (No Action Needed)

The following signals are **correctly implemented** as `createSignal`:

### Primitive Values

| File                                      | Signal                                 | Type                                  | Reason                                   |
| ----------------------------------------- | -------------------------------------- | ------------------------------------- | ---------------------------------------- | ------------------- |
| `useConversationHistory.tsx:133`          | `visiblePageCount`                     | `number`                              | Primitive counter                        |
| `useAuth.tsx:40-42`                       | `user`, `isLoading`, `error`           | primitives/objects replaced wholesale | Firebase auth state                      |
| `useReadAloud.tsx:45-55`                  | Multiple playback signals              | primitives                            | Audio state (booleans, numbers, strings) |
| `useFontSize.tsx:21`                      | `fontSize`                             | `FontSize` (enum)                     | Simple string preference                 |
| `useTOSCheck.tsx:19`                      | `showTOS`                              | `boolean`                             | Simple toggle                            |
| `useWhatsNew.tsx:27`                      | `currentVersion`                       | `string                               | null`                                    | Simple string value |
| `useLazyLoadErrorHandler.tsx:31-32,87-88` | `hasError`, `isOutdated`, `error`      | booleans/object                       | Error flags                              |
| `useConfirmationDialog.tsx:40-43`         | `config`, `open`                       | object/boolean                        | Config replaced wholesale                |
| `useImageViewer.tsx:18`                   | `mediaUrl`                             | `string`                              | Simple URL string                        |
| `useMemoryNetwork.tsx:48-53`              | `loadingOverride`, `currentRootMemory` | boolean/object                        | Replaced wholesale                       |

### Objects Replaced Wholesale

| File                            | Signal                       | Reason                                                      |
| ------------------------------- | ---------------------------- | ----------------------------------------------------------- |
| `useMemoryNodeViewer.tsx:50-53` | `nodeData`, `onDelete`       | Memory object replaced entirely when viewing different node |
| `useAllServices.tsx:80-86`      | `promptFilters`              | FilterValues replaced via setter, not mutated               |
| `useMemoriesSearch.ts:51-54`    | `currentQuery`, `searchTerm` | Arrays/strings replaced entirely                            |

---

## Files Already Using createStore Correctly

**Notable**: `useMemoryNodeViewer.tsx` (lines 22-25) already demonstrates correct `createStore` usage for the shared memory link state:

```typescript
const [memoryLinkStore, setMemoryLinkStore] = createStore<MemoryLinkStore>({
  pendingMemory: null,
  nodeData: null,
})
```

This shows the team understands the pattern - the high-priority finding in `useConversationHistory.tsx` is an outlier.

---

## Summary Table

| Finding                    | File                         | Priority | Action                 |
| -------------------------- | ---------------------------- | -------- | ---------------------- |
| OptimisticMemory mutations | `useConversationHistory.tsx` | **HIGH** | Migrate to createStore |
| Modal registry             | `useModal.tsx`               | Medium   | Consider migration     |
| CameraInfoData             | `useCameraAvailability.tsx`  | None     | Keep as createSignal   |
| 14 other signals           | Various                      | None     | Correctly implemented  |

---

## Implementation Notes

For the high-priority migration (`useConversationHistory.tsx`), consider using SolidJS `produce()` from `solid-js/store`:

```typescript
import { createStore, produce } from "solid-js/store"

const [optimisticMessage, setOptimisticMessage] = createStore<{
  current: OptimisticMemory | null
}>({ current: null })

// Example: Update streaming response
setOptimisticMessage(
  produce((state) => {
    if (!state.current) return
    const output = state.current.output || []
    const lastItem = output[output.length - 1]
    if (lastItem?.type === "text") {
      lastItem.content += responseChunk
    } else {
      output.push({ type: "text", content: responseChunk })
    }
  })
)
```

This provides:

1. **Fine-grained reactivity**: Only components depending on specific output items re-render
2. **Cleaner mutation syntax**: No manual spread operations
3. **Better performance**: Fewer object allocations during streaming

---

_Report generated by Reactive-Alpha_
