# SolidJS Store and Signal Access Audit Report

**Date:** 2026-01-12
**Scope:** `/Users/peyton/code/ditto/ditto-app/src`
**Category:** Store/Signal Access Patterns

---

## Executive Summary

The Ditto codebase demonstrates **strong SolidJS practices overall**. The identified anti-patterns are **minor and low-impact**, primarily relating to unnecessary helper function indirection rather than fundamental reactivity breaks.

**Overall Assessment:** GOOD (7.5/10)

---

## Issues Found

### Issue 1: Helper Functions Wrapping Signal/Computed State

**File:** `src/components/model-preferences/ModelFilters.tsx`
**Lines:** 75-76, 131-133
**Severity:** MEDIUM

```typescript
// ANTI-PATTERN: Helper function accessing props inside For loop
{(provider) => {
  const isSelected = () =>
    props.activeFilters.vendor === provider.id ||
    props.activeFilters.provider === provider.id
  return (
    <button data-selected={isSelected() ? "" : undefined}>
```

**Problem:** Creates getter inside `For` loop for each item. While reactivity is maintained (called in JSX), the pattern is verbose.

**Recommended Fix:**

```typescript
{(provider) => (
  <button
    data-selected={
      (props.activeFilters.vendor === provider.id ||
       props.activeFilters.provider === provider.id)
        ? "" : undefined
    }
```

---

### Issue 2: Helper Functions in TokenModal.tsx

**File:** `src/components/modals/TokenModal.tsx`
**Line:** 115
**Severity:** MEDIUM

```typescript
{({ price, tokens, bonus }, index) => {
  const isSelected = () => price === amount()
  return (
    <div class={cn(isSelected() && "bg-gradient-to-r...")}>
```

**Problem:** Unnecessary indirection for simple signal comparison.

**Recommended Fix:**

```typescript
class={cn(price === amount() && "bg-gradient-to-r...")}
```

---

### Issue 3: Multiple Conditional Accessors

**File:** `src/components/ui/TermsOfServiceDialog.tsx`
**Lines:** 35-46
**Severity:** LOW

```typescript
const isOpen = () =>
  typeof props.open === "function" ? props.open() : props.open

const content = () =>
  props.tosContent || (tosService.tos ? tosService.tos.content : "")
const isLoading = () => tosService.tosLoading || tosService.statusLoading
```

**Status:** Actually CORRECT for the use case - maintaining reactivity through getters.

---

### Issue 4: Missing createMemo for Derived Signals

**File:** `src/components/modals/MemoriesDashboard/SubjectsManagementView.tsx`
**Lines:** 60-62
**Severity:** MEDIUM

```typescript
// Current - works but could be optimized
const subjects = () => searchResults() ?? topSubjectsQuery.subjects()
const loading = () =>
  topSubjectsQuery.isLoading() || (isSearching() && subjects().length === 0)
```

**Problem:** `subjects()` called repeatedly; `loading()` triggers double access.

**Recommended Fix:**

```typescript
const subjects = createMemo(
  () => searchResults() ?? topSubjectsQuery.subjects()
)
const loading = createMemo(
  () =>
    topSubjectsQuery.isLoading() || (isSearching() && subjects().length === 0)
)
```

---

## Good Patterns Found

### Pattern 1: Correct createStore Usage

**File:** `src/components/modals/PersonalityAssessments/PersonalityAssessmentOverlay.tsx`
**Lines:** 80-86

```typescript
// Using createStore for fine-grained reactivity per card
const [expandedCards, setExpandedCards] = createStore<boolean[]>([])

const toggleCard = (index: number) => {
  setExpandedCards(index, (prev) => !prev)
}
```

**Assessment:** GOOD - Proper use of `createStore<boolean[]>` for per-index reactivity.

---

### Pattern 2: Proper Getter Pattern

**File:** `src/components/ReadAloudButton.tsx`
**Lines:** 38-48

```typescript
const target = () => props.target ?? "response"
const size = () => props.size ?? "sm"

const isThisAudioPlaying = () =>
  currentPairId() === props.pairID &&
  currentTarget() === target() &&
  isPlaying()
```

**Assessment:** CORRECT - Getters properly used and called in reactive contexts.

---

### Pattern 3: Excellent createMemo Usage

**File:** `src/components/modals/MemoriesDashboardContent.tsx`
**Lines:** 99-134

```typescript
// Excellent use of createMemo for derived network state
const networkState = createMemo(() => {
  // Complex derived state logic
})
```

---

## Summary Table

| Pattern                                    | Count | Status       | Files                                                               |
| ------------------------------------------ | ----- | ------------ | ------------------------------------------------------------------- |
| Helper getters wrapping simple prop access | 2     | ANTI-PATTERN | ModelFilters.tsx, TokenModal.tsx                                    |
| Helper functions with signal access        | 3     | CAUTION      | SubjectsManagementView.tsx, ModelList.tsx, TermsOfServiceDialog.tsx |
| Correct createStore usage                  | 1     | GOOD         | PersonalityAssessmentOverlay.tsx                                    |
| Proper getter patterns                     | 8+    | GOOD         | ReadAloudButton.tsx, ModelDetails.tsx, MemoryCard.tsx               |

---

## Recommended Actions

### Priority 1

- **ModelFilters.tsx** - Replace helper getter with direct expression
- **TokenModal.tsx** - Inline the signal comparison

### Priority 2

- **SubjectsManagementView.tsx** - Wrap derived signals in `createMemo`

---

## Conclusion

The codebase shows good understanding of:

- createMemo for derived state
- createStore for fine-grained reactivity
- Signal access in reactive contexts
- Avoiding destructuring to maintain getter reactivity
- Proper use of effects and cleanup
