# Reactive-Gamma Audit Report: createSignal to createStore Analysis

**Auditor**: Reactive-Gamma
**Date**: 2026-01-17
**Scope**: `src/screens/`, `src/control/`, `src/lib/` directories (Note: These directories do not exist in current structure; audit expanded to cover hooks, components, and contexts)
**Total Files Analyzed**: 84 files containing createSignal usage

---

## Executive Summary

After comprehensive analysis of the codebase, I found that **the current createSignal usage is generally appropriate**. Most signals handle primitive values, wholesale object replacements, or arrays that are replaced entirely rather than mutated. However, there are **2 moderate-priority findings** and **3 low-priority findings** where createStore could improve reactivity granularity.

---

## Findings Summary

| Priority | Location                       | Current Pattern                                                             | Recommendation                                  |
| -------- | ------------------------------ | --------------------------------------------------------------------------- | ----------------------------------------------- |
| Moderate | `useConversationHistory.tsx`   | `createSignal<OptimisticMemory \| null>` with nested output array mutations | Consider createStore for `output` array updates |
| Moderate | `MemoriesNetworkGraph.tsx`     | Multiple signals for modal/selection state                                  | Consider consolidating into createStore         |
| Low      | `useModal.tsx`                 | `createSignal<{[key: ModalId]?: SingleModalState}>`                         | Could use createStore for per-modal updates     |
| Low      | `SendMessage.tsx`              | Multiple array signals for attachments                                      | Fine as-is; arrays replaced wholesale           |
| Low      | `MemoriesDashboardContent.tsx` | `searchState` signal with nested object                                     | Could benefit from createStore                  |

---

## Detailed Analysis

### 1. MODERATE: `useConversationHistory.tsx` - Optimistic Message Updates

**File**: `/Users/peyton/code/ditto/ditto-app/src/hooks/useConversationHistory.tsx`
**Lines**: 92-93, 212-248

**Current Pattern**:

```typescript
const [optimisticMessage, setOptimisticMessage] =
  createSignal<OptimisticMemory | null>(null)

// Mutation pattern - creates new object copies for nested array updates
const updateOptimisticResponse = (responseChunk: string) => {
  setOptimisticMessage((prev) => {
    if (!prev) return prev
    const currentOutput = prev.output || []
    // ... creates new arrays and objects for each update
    return {
      ...prev,
      output: updatedOutput,
    }
  })
}
```

**Issue**: The optimistic message has deeply nested `output` array that gets frequently updated during streaming. Each update creates new objects for the entire message structure, even when only appending to the last text element.

**Recommendation**: Consider using `createStore` for the optimistic message:

```typescript
const [optimisticMessage, setOptimisticMessage] =
  createStore<OptimisticMemory | null>(null)

// With reconcile for wholesale updates
setOptimisticMessage(reconcile(newOptimisticMessage))

// With produce for targeted mutations
setOptimisticMessage(
  produce((draft) => {
    if (!draft) return
    const lastOutput = draft.output[draft.output.length - 1]
    if (lastOutput?.type === "text") {
      lastOutput.content += responseChunk
    }
  })
)
```

**Impact**: High frequency updates during streaming would benefit from fine-grained reactivity. Components could subscribe to specific output parts without re-rendering on every chunk.

**Verdict**: Fine as-is for now since the pattern works correctly, but worth considering for performance optimization in high-frequency streaming scenarios.

---

### 2. MODERATE: `MemoriesNetworkGraph.tsx` - Multiple Selection State Signals

**File**: `/Users/peyton/code/ditto/ditto-app/src/components/modals/MemoriesDashboard/MemoriesNetworkGraph.tsx`
**Lines**: 162-178

**Current Pattern**:

```typescript
const [selectedNodeForModal, setSelectedNodeForModal] = createSignal<{
  memory: Memory | null
  position: { x: number; y: number }
} | null>(null)
const [selectedKeySubject, setSelectedKeySubject] = createSignal<{
  subject: PairSubject
  position: { x: number; y: number }
} | null>(null)
const [showChatMessage, setShowChatMessage] = createSignal<{
  memory: Memory
  position: { x: number; y: number }
} | null>(null)
const [isAnimatingBack, setIsAnimatingBack] = createSignal(false)
const [previousNodeStats, setPreviousNodeStats] = createSignal<{
  memory: Memory | null
  position: { x: number; y: number }
} | null>(null)
```

**Issue**: Multiple related signals manage modal/selection state. These could be consolidated into a single store with discriminated union types.

**Recommendation**: Consider consolidating:

```typescript
type SelectionState =
  | { type: "none" }
  | { type: "memory"; memory: Memory; position: { x: number; y: number } }
  | {
      type: "subject"
      subject: PairSubject
      position: { x: number; y: number }
    }
  | {
      type: "chat"
      memory: Memory
      position: { x: number; y: number }
      previousState?: SelectionState
    }

const [selectionState, setSelectionState] = createStore<SelectionState>({
  type: "none",
})
```

**Impact**: Would reduce state coordination complexity and prevent impossible states (e.g., multiple modals open simultaneously).

**Verdict**: Current pattern works but creates coordination overhead. The cleanup effects at lines 407-435 suggest the multiple-signal pattern is causing complexity.

---

### 3. LOW: `useModal.tsx` - Modal Registry State

**File**: `/Users/peyton/code/ditto/ditto-app/src/hooks/useModal.tsx`
**Lines**: 51-53

**Current Pattern**:

```typescript
const [modals, setModals] = createSignal<{
  [key in ModalId]?: SingleModalState
}>({})
```

**Issue**: Object signal where individual modal states could be updated independently.

**Analysis**: The current usage replaces/removes entire modal entries wholesale:

```typescript
setModals((prev) => ({
  ...prev,
  [id]: {
    /* new state */
  },
}))
// or
setModals((prev) => {
  const { [id]: _, ...rest } = prev
  return rest
})
```

**Verdict**: Fine as-is. The pattern is correct since individual modal states aren't being partially updated - they're created or destroyed as units.

---

### 4. LOW: `SendMessage.tsx` - Attachment Arrays

**File**: `/Users/peyton/code/ditto/ditto-app/src/components/SendMessage.tsx`
**Lines**: 84-86

**Current Pattern**:

```typescript
const [images, setImages] = createSignal<Array<string | File>>([])
const [documents, setDocuments] = createSignal<File[]>([])
const [audios, setAudios] = createSignal<File[]>([])
```

**Analysis**: These arrays are:

1. Appended to: `setImages((prev) => [...prev, ...validFiles])`
2. Filtered from: `setImages((prev) => prev.filter((_, i) => i !== idx))`
3. Cleared: `setImages([])`

All operations replace the array wholesale, which is the correct pattern for signals.

**Verdict**: Fine as-is. No individual item mutations occur.

---

### 5. LOW: `MemoriesDashboardContent.tsx` - Search State

**File**: `/Users/peyton/code/ditto/ditto-app/src/components/modals/MemoriesDashboard/MemoriesDashboardContent.tsx`
**Lines**: 85-97

**Current Pattern**:

```typescript
const [searchState, setSearchState] = createSignal<{
  isSearching: boolean
  searchTerm: string | null
  memories: Memory[]
  pairDetails: Record<string, ComprehensivePairDetails>
  error: string | null
}>({
  /* initial state */
})
```

**Issue**: Object signal with multiple properties that could be updated independently.

**Analysis**: Updates typically set multiple properties together:

```typescript
setSearchState({
  isSearching: false,
  searchTerm: term,
  memories,
  pairDetails: details,
  error: null,
})
```

**Verdict**: Fine as-is. The state transitions are atomic - all properties change together during search operations.

---

## Patterns Correctly Using createSignal

### Primitive Values (Correct)

- `const [isReady, setIsReady] = createSignal(false)` - boolean
- `const [isModelSwitchOpen, setIsModelSwitchOpen] = createSignal(false)` - boolean
- `const [searchExpanded, setSearchExpanded] = createSignal(false)` - boolean
- `const [currentCardIndex, setCurrentCardIndex] = createSignal(0)` - number
- `const [searchQuery, setSearchQuery] = createSignal("")` - string
- `const [editingText, setEditingText] = createSignal("")` - string

### Wholesale Object Replacement (Correct)

- `createSignal<User | null>(null)` in useAuth - Firebase User is replaced entirely
- `createSignal<Memory | null>(null)` - Memory objects are replaced, not mutated
- `uploadProgress` signal with `{ current, total, currentFile }` - replaced atomically

### Arrays Replaced Entirely (Correct)

- All attachment arrays in SendMessage.tsx
- `searchResults` in SubjectsManagementView.tsx - replaced on search

---

## Non-Applicable Directories

The originally assigned directories do not exist in the current codebase structure:

- `src/screens/` - Does not exist
- `src/control/` - Does not exist
- `src/lib/` - Contains no createSignal usage

The audit was expanded to cover equivalent areas: hooks, components, and contexts.

---

## Recommendations Summary

1. **useConversationHistory.tsx**: Consider `createStore` for `optimisticMessage` if streaming performance becomes an issue. The current implementation works correctly but could benefit from fine-grained updates.

2. **MemoriesNetworkGraph.tsx**: Consider consolidating modal selection signals into a single discriminated union store to reduce coordination complexity.

3. **General**: No urgent changes required. The codebase demonstrates good understanding of when to use signals vs when stores would be beneficial.

---

## Conclusion

The codebase shows appropriate use of `createSignal` in the vast majority of cases. The identified moderate-priority items are optimizations rather than correctness issues. The development team has correctly identified that:

- Primitive values should use signals
- Wholesale object replacements should use signals
- Fine-grained nested mutations benefit from stores

Current implementation score: **8/10** - Well-designed with minor optimization opportunities.
