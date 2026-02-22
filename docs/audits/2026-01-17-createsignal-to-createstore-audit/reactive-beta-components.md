# Reactive-Beta Audit Report: createSignal to createStore Analysis

**Auditor**: Reactive-Beta (SolidJS State Primitive Auditor)
**Date**: 2026-01-17
**Directory**: `src/components/`
**Files Analyzed**: 68 files with createSignal usage

---

## Executive Summary

After analyzing 68 files in `src/components/` that use `createSignal`, I identified **6 potential candidates** where `createStore` might provide better fine-grained reactivity. Most createSignal usages are appropriate for their use cases (primitives, wholesale object replacement, UI state).

---

## Findings Summary

| Priority | File                         | Signal                 | Recommendation                        |
| -------- | ---------------------------- | ---------------------- | ------------------------------------- |
| HIGH     | SendMessage.tsx              | `uploadProgress`       | Consider createStore                  |
| MEDIUM   | MemoriesNetworkGraph.tsx     | `selectedNodeForModal` | Acceptable (wholesale replace)        |
| MEDIUM   | MemoriesDashboardContent.tsx | `searchState`          | Consider createStore                  |
| MEDIUM   | DesktopLayout.tsx            | `graphSearchState`     | Consider createStore                  |
| LOW      | Modal.tsx                    | `position`, `size`     | Acceptable (coordinate pairs)         |
| LOW      | ModelDetails.tsx             | `animatedValues`       | Acceptable (array replaced wholesale) |

---

## Detailed Analysis

### HIGH Priority: Consider Converting to createStore

#### 1. `SendMessage.tsx` - `uploadProgress` signal (lines 88-92)

```typescript
const [uploadProgress, setUploadProgress] = createSignal<{
  current: number
  total: number
  currentFile: string
} | null>(null)
```

**Current Update Pattern** (lines 237-249):

```typescript
setUploadProgress({ current: 0, total: totalFiles, currentFile: "" })
// ...
setUploadProgress({
  current: currentFileIndex,
  total: totalFiles,
  currentFile: isComplete ? "" : fileName,
})
```

**Analysis**: This object is updated frequently during file uploads with individual property changes. The `current` and `currentFile` properties change independently while `total` remains constant. Using `createStore` would allow more granular updates:

```typescript
// Potential improvement with createStore:
const [uploadProgress, setUploadProgress] = createStore<{
  current: number
  total: number
  currentFile: string
} | null>(null)

// Update individual properties:
setUploadProgress("current", (c) => c + 1)
setUploadProgress("currentFile", fileName)
```

**Verdict**: CONSIDER CONVERSION - Would provide finer-grained reactivity for progress updates.

---

### MEDIUM Priority: Borderline Cases

#### 2. `MemoriesDashboardContent.tsx` - `searchState` signal (lines 85-97)

```typescript
const [searchState, setSearchState] = createSignal<{
  isSearching: boolean
  searchTerm: string | null
  memories: Memory[]
  pairDetails: Record<string, ComprehensivePairDetails>
  error: string | null
}>({
  isSearching: false,
  searchTerm: null,
  memories: [],
  pairDetails: {},
  error: null,
})
```

**Current Update Pattern** (lines 162-185):

```typescript
setSearchState((prev) => ({
  ...prev,
  isSearching: true,
  searchTerm: term,
  error: null,
}))
// Later...
setSearchState({
  isSearching: false,
  searchTerm: term,
  memories,
  pairDetails: details,
  error: null,
})
```

**Analysis**: Multiple properties are updated together during search lifecycle. The spread pattern creates new objects for partial updates. `createStore` would allow targeted updates.

**Verdict**: CONSIDER CONVERSION - Search state has distinct phases where different properties change.

---

#### 3. `DesktopLayout.tsx` - `graphSearchState` signal (lines 103-115)

```typescript
const [graphSearchState, setGraphSearchState] = createSignal<{
  isSearching: boolean
  searchTerm: string | null
  memories: Memory[]
  pairDetails: Record<string, ComprehensivePairDetails>
  error: string | null
}>({...})
```

**Analysis**: Identical pattern to MemoriesDashboardContent.tsx. Same considerations apply.

**Verdict**: CONSIDER CONVERSION - Same reasoning as above.

---

#### 4. `MemoriesNetworkGraph.tsx` - Multiple object signals (lines 162-178)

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
```

**Current Update Pattern** (lines 476-513):

```typescript
setSelectedKeySubject({
  subject: foundSubject,
  position: { x: screenX, y: screenY },
})
// ... replaced wholesale, not partial updates
```

**Analysis**: These signals are set to entirely new objects or null. They are not partially updated property-by-property. The position and data are always set together.

**Verdict**: ACCEPTABLE AS-IS - Wholesale replacement pattern is appropriate for createSignal.

---

### LOW Priority: Fine as createSignal

#### 5. `Modal.tsx` - Position/Size signals (lines 86-93)

```typescript
const [position, setPosition] = createSignal({ x: 100, y: 100 })
const [size, setSize] = createSignal({ width: 250, height: 400 })
const [localTransform, setLocalTransform] = createSignal({ x: 0, y: 0 })
const [resizeStart, setResizeStart] = createSignal({ x: 0, y: 0 })
const [dragOffset, setDragOffset] = createSignal({ x: 0, y: 0 })
```

**Analysis**: These are coordinate-pair objects where x and y always change together during drag/resize operations. This is exactly the pattern described in CLAUDE.md as "Fine as createSignal":

> "Simple `{ x, y }` coordinate-style objects updated together"

**Verdict**: ACCEPTABLE AS-IS - Coordinate pairs updated atomically.

---

#### 6. `ModelDetails.tsx` - `animatedValues` signal (lines 75-77)

```typescript
const [animatedValues, setAnimatedValues] = createSignal<number[]>([0, 0, 0, 0])
```

**Current Update Pattern** (lines 96-100):

```typescript
setAnimatedValues((prev) => {
  const newValues = [...prev]
  newValues[index] = stat.value
  return newValues
})
```

**Analysis**: While this does update individual array indices, the pattern creates a new array copy. However, this is animation state that triggers CSS transitions. The overhead of creating new arrays here is negligible and the reactivity behavior is correct.

**Verdict**: ACCEPTABLE AS-IS - Animation state with minimal update frequency.

---

### Signals Correctly Using createSignal (No Change Needed)

The following patterns are correctly using createSignal:

| File                         | Signal                                                                                                  | Type                  | Reason                                         |
| ---------------------------- | ------------------------------------------------------------------------------------------------------- | --------------------- | ---------------------------------------------- |
| `ChatFeed.tsx`               | `showScrollToBottom`, `isScrolledToBottom`, `isPaginationBlocked`, `isPaginatingNow`, `messagesVisible` | boolean               | Primitives                                     |
| `SendMessage.tsx`            | `images`, `documents`, `audios`                                                                         | File[]                | Replaced wholesale, not item-by-item mutations |
| `SendMessage.tsx`            | `isUploading`, `isModelSwitchOpen`, `paymentError`, `autoScroll`, `isLocalStreamActive`                 | boolean               | Primitives                                     |
| `Modal.tsx`                  | `isDragging`, `isFullscreen`, `isResizing`, `activeTabId`                                               | boolean/string        | Primitives                                     |
| `SubjectsManagementView.tsx` | `searchResults`, `searchQuery`, `isSearching`, `editingSubjectId`, `editingText`, `saving`              | array/string/boolean  | Arrays replaced wholesale, primitives          |
| `CameraModal.tsx`            | `facingMode`, `error`, `zoomLevel`, `showZoomIndicator`                                                 | string/boolean/number | Primitives                                     |
| `ImageCarousel.tsx`          | `currentIndex`                                                                                          | number                | Primitive                                      |
| `HomeScreen.tsx`             | `isCameraOpen`                                                                                          | boolean               | Primitive                                      |
| `MessageActions.tsx`         | `copied`                                                                                                | boolean               | Primitive                                      |

---

## Recommendations

### Immediate Actions (HIGH Priority)

1. **SendMessage.tsx - `uploadProgress`**: Consider converting to createStore for more granular progress tracking updates. This would eliminate object recreation during the upload progress loop.

### Near-term Actions (MEDIUM Priority)

2. **MemoriesDashboardContent.tsx & DesktopLayout.tsx - `searchState`/`graphSearchState`**: These share identical patterns. Consider:
   - Creating a shared store type/hook for search state management
   - Converting to createStore for cleaner partial updates

### No Action Required (LOW Priority)

3. The remaining signals in Modal.tsx, ModelDetails.tsx, and elsewhere are correctly using createSignal for their use cases.

---

## Pattern Observations

### Good Patterns Found

1. **Separation of boolean states** in `SendMessage.tsx` (lines 139-142):

   ```typescript
   // Track if THIS device has an active SSE stream from /v1/prompt
   // Different from isWaitingForResponse which is UI state
   const [isLocalStreamActive, setIsLocalStreamActive] = createSignal(false)
   ```

   This follows the CLAUDE.md guidance on not merging distinct boolean states.

2. **Primitive signals for UI state**: Boolean flags like `isCollapsed`, `isResizing`, `showLegend` are correctly kept as separate signals.

### Anti-Patterns to Avoid

1. **Spread operator for partial updates**: Multiple files use `setSignal((prev) => ({ ...prev, someProperty: newValue }))`. While functional, this creates unnecessary object allocations. When this pattern appears frequently, it's a sign that createStore would be more appropriate.

---

## Conclusion

The `src/components/` directory shows generally good practices with createSignal usage. Most complex objects are replaced wholesale rather than mutated property-by-property, which is the correct pattern for createSignal.

The primary candidate for conversion is `uploadProgress` in SendMessage.tsx, where individual properties (current, currentFile) are updated independently during the upload loop.

The searchState patterns in MemoriesDashboardContent.tsx and DesktopLayout.tsx are borderline - they would benefit from createStore but the current implementation is not incorrect.

**Total High Priority Issues**: 1
**Total Medium Priority Issues**: 3
**Total Low Priority Issues**: 2
**Signals Correctly Using createSignal**: 60+
