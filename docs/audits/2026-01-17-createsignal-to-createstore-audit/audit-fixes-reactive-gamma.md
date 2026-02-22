# Fix Plan: Reactive-Gamma's Findings

**Source Audit**: reactive-gamma-screens-control-lib.md
**Planner**: Planner-ReactiveGamma
**Date**: 2026-01-17

---

## Summary

| Severity | Findings | Files | Est. LOC Changes |
| -------- | -------- | ----- | ---------------- |
| Moderate | 1        | 1     | ~80              |
| Low      | 0        | 0     | 0                |

**Total Files**: 1
**Total Est. LOC**: ~80
**Recommended Workers**: 1 (single file, cohesive change)

---

## Work Packages

### Package 1: Consolidate Modal Selection State (Moderate Priority)

**Assigned To**: Worker-1
**Files**:

- `/Users/peyton/code/ditto/ditto-app/src/components/modals/MemoriesDashboard/MemoriesNetworkGraph.tsx` (~80 LOC changes)

**Fixes**:

#### 1. **Multiple Selection State Signals** (Moderate)

**Location**: `MemoriesNetworkGraph.tsx:162-178`

**Current Code**:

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

**Issue**: Multiple related signals manage modal/selection state. This creates:

1. Coordination overhead (see cleanup effects at lines 407-435)
2. Potential for impossible states (multiple modals open simultaneously)
3. Difficulty reasoning about current modal state

**Fix**: Consolidate into a single store with discriminated union types:

```typescript
import { createStore } from "solid-js/store"

// Type definitions for modal state
type Position = { x: number; y: number }

type ModalState =
  | { type: "none" }
  | { type: "memory"; memory: Memory; position: Position }
  | { type: "subject"; subject: PairSubject; position: Position }
  | {
      type: "chat"
      memory: Memory
      position: Position
      previousMemory?: { memory: Memory; position: Position }
      isAnimatingBack?: boolean
    }

// Replace the 5 signals with single store
const [modalState, setModalState] = createStore<ModalState>({ type: "none" })
```

**Migration of setters**:

```typescript
// Before: setSelectedNodeForModal({ memory, position: { x, y } })
// After:
setModalState({ type: "memory", memory, position: { x, y } })

// Before: setSelectedKeySubject({ subject, position: { x, y } })
// After:
setModalState({ type: "subject", subject, position: { x, y } })

// Before: Multiple calls for chat message transition:
//   setPreviousNodeStats(currentModal)
//   setShowChatMessage({ memory, position })
//   setSelectedNodeForModal(null)
// After (single atomic update):
setModalState({
  type: "chat",
  memory,
  position,
  previousMemory:
    modalState.type === "memory"
      ? { memory: modalState.memory, position: modalState.position }
      : undefined,
  isAnimatingBack: false,
})

// Before: setIsAnimatingBack(true)
// After:
setModalState("isAnimatingBack", true)

// Before: Clear all modals:
//   setShowChatMessage(null)
//   setSelectedNodeForModal(null)
//   setSelectedKeySubject(null)
//   setIsAnimatingBack(false)
// After:
setModalState({ type: "none" })
```

**Migration of getters in JSX**:

```typescript
// Before: <Show when={selectedNodeForModal() && selectedNodeForModal()!.memory}>
// After:
<Show when={modalState.type === "memory" && modalState.memory}>

// Before: <Show when={selectedKeySubject()}>
// After:
<Show when={modalState.type === "subject"}>

// Before: <Show when={showChatMessage()}>
// After:
<Show when={modalState.type === "chat"}>

// Before: isAnimatingBack()
// After:
modalState.type === "chat" && modalState.isAnimatingBack

// Before: previousNodeStats()
// After:
modalState.type === "chat" ? modalState.previousMemory : undefined
```

**Cleanup effects simplification**:

Lines 407-435 can be simplified because:

- The discriminated union ensures only one modal type is active at a time
- No need for separate cleanup of multiple signals
- Animation state is scoped to the chat modal type

```typescript
// Before (lines 407-415):
createEffect(() => {
  if (!showChatMessage() && !selectedNodeForModal() && !selectedKeySubject()) {
    setIsAnimatingBack(false)
  }
})

// After: Not needed - isAnimatingBack is scoped to chat type

// Before (lines 418-426):
createEffect(() => {
  if (viewMode() === "cards") {
    setShowChatMessage(null)
    setSelectedNodeForModal(null)
    setSelectedKeySubject(null)
    setIsAnimatingBack(false)
  }
})

// After:
createEffect(() => {
  if (viewMode() === "cards") {
    setModalState({ type: "none" })
  }
})

// Before (lines 429-435):
createEffect(() => {
  setShowChatMessage(null)
  setSelectedNodeForModal(null)
  setSelectedKeySubject(null)
  setIsAnimatingBack(false)
})

// After:
createEffect(() => {
  // Track memories to reset modal when memories change
  props.memories
  setModalState({ type: "none" })
})
```

**Verification**:

1. Test memory node click opens memory modal
2. Test key subject click opens subject modal
3. Test "View Chat" from memory modal opens chat with back button
4. Test back button returns to memory modal with animation
5. Test clicking outside modal closes it
6. Test view mode toggle clears modal
7. Test memories change clears modal
8. Verify no TypeScript errors
9. Run `bun lint` to check for linting issues
10. Run `bun run build` to verify build succeeds

---

## Fix Dependencies

None - this is a self-contained refactor within a single file.

---

## Risk Assessment

**Risk Level**: Low-Medium

**Rationale**:

- The change is a refactor, not a bug fix - current code works correctly
- The discriminated union pattern is well-established in TypeScript
- All modal state transitions are tested through existing UI interactions
- No external API changes

**Mitigation**:

- Test all modal flows thoroughly after implementation
- Keep the change atomic - don't mix with other refactors

---

## Notes for Implementation

1. **Import `createStore`**: Add to the import from `solid-js/store`

2. **Type guards for JSX**: The discriminated union allows TypeScript to narrow types automatically:

   ```typescript
   <Show when={modalState.type === "memory"}>
     {/* modalState is narrowed to memory type here */}
     <MemoryCard memory={modalState.memory} ... />
   </Show>
   ```

3. **Consider helper functions**: For complex state transitions like the chat modal opening with previous state, a helper function can improve readability:

   ```typescript
   const openChatFromMemory = (memory: Memory) => {
     const prev =
       modalState.type === "memory"
         ? { memory: modalState.memory, position: modalState.position }
         : undefined
     setModalState({
       type: "chat",
       memory,
       position: prev?.position ?? { x: 0, y: 0 },
       previousMemory: prev,
       isAnimatingBack: false,
     })
   }
   ```

4. **Alternative approach**: If the team prefers to keep signals for simplicity, an incremental improvement would be to add a single `activeModal` signal that acts as a discriminator:
   ```typescript
   const [activeModal, setActiveModal] = createSignal<
     "none" | "memory" | "subject" | "chat"
   >("none")
   ```
   This would at least prevent impossible states while keeping the existing signals.

---

## Verification Checklist

- [ ] All moderate fixes implemented
- [ ] Tests pass: `bun test`
- [ ] Lint passes: `bun lint`
- [ ] Build succeeds: `bun run build`
- [ ] Manual testing of all modal flows completed

---

_Plan created by Planner-ReactiveGamma_

---

## Review Results

**Reviewer**: Reviewer-ReactiveGamma
**Review Date**: 2026-01-17

### Finding 1: Multiple Selection State Signals - **Grade: ✅ Fixed**

**Verification Details**:

1. **Signals consolidated into discriminated union store** - ✅ Complete
   - Lines 163-177 define the `ModalState` discriminated union type with four variants: `none`, `memory`, `subject`, and `chat`
   - Line 177: `const [modalState, setModalState] = createStore<ModalState>({ type: "none" })`
   - The 5 original signals (`selectedNodeForModal`, `selectedKeySubject`, `showChatMessage`, `isAnimatingBack`, `previousNodeStats`) are now fully replaced

2. **Setters updated to new store pattern** - ✅ Complete
   - Line 411: `setModalState({ type: "none" })` for view mode change cleanup
   - Line 419: `setModalState({ type: "none" })` for memories change cleanup
   - Lines 461-465: Subject modal opening uses `setModalState({ type: "subject", ... })`
   - Lines 495-499: Memory modal opening uses `setModalState({ type: "memory", ... })`
   - Lines 1576, 1599-1605, 1779-1784, 1789-1795: Chat modal transitions use proper store updates
   - Animation state updates on line 1784 preserve the full chat state structure

3. **JSX `<Show>` blocks updated with type checks** - ✅ Complete
   - Line 1526: `<Show when={modalState.type === "memory"}>`
   - Line 1614: `<Show when={modalState.type === "subject"}>`
   - Line 1718: `<Show when={modalState.type === "chat"}>`
   - Lines 1726-1728: Animation check properly uses `modalState.type === "chat" && modalState.isAnimatingBack`

4. **Cleanup effects simplified** - ✅ Complete
   - Line 405: Comment documents that animation cleanup is no longer needed
   - Lines 407-413: View mode change cleanup simplified to single `setModalState({ type: "none" })`
   - Lines 415-420: Memories change cleanup simplified to single `setModalState({ type: "none" })`
   - The original 3 separate cleanup effects (lines 407-435 in the old code) have been reduced to 2 simple effects

**Additional Observations**:

- The `createStore` import was properly added at line 27
- Type assertions are used in JSX when accessing modal state properties (e.g., lines 1547-1553), which is necessary because SolidJS's `<Show>` doesn't narrow the store type like it does with signals
- The back button animation transition (lines 1776-1803) properly preserves and restores the previous memory state

### Summary

| Finding                          | Status   | Notes                                                            |
| -------------------------------- | -------- | ---------------------------------------------------------------- |
| Multiple Selection State Signals | ✅ Fixed | All 5 signals consolidated into single discriminated union store |

**Overall Assessment**: The fix has been fully implemented according to the plan. The discriminated union pattern prevents impossible states (multiple modals open simultaneously), simplifies cleanup logic, and improves type safety. The implementation follows all recommended patterns from the fix plan.

### Updated Verification Checklist

- [x] All moderate fixes implemented
- [ ] Tests pass: `bun test` (not verified in this review)
- [ ] Lint passes: `bun lint` (not verified in this review)
- [ ] Build succeeds: `bun run build` (not verified in this review)
- [ ] Manual testing of all modal flows completed (not verified in this review)

---

_Review completed by Reviewer-ReactiveGamma_
