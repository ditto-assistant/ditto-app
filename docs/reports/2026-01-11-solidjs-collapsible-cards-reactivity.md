# SolidJS Collapsible Cards Reactivity Fix

**Author**: Peyton-Spencer\
**Date**: 2026-01-11\
**Topics Covered**: SolidJS reactivity, createStore, collapsible UI components, state management patterns

---

## Table of Contents

- [Executive Summary](#executive-summary)
- [Key Accomplishments](#key-accomplishments)
- [Technical Changes](#technical-changes)
- [Code References](#code-references)
- [Challenges & Solutions](#challenges--solutions)
- [Decisions Made](#decisions-made)
- [Testing & Iteration](#testing--iteration)
- [Next Steps](#next-steps)

---

## Executive Summary

This report documents the implementation and debugging of independently collapsible personality assessment cards in the Ditto app. The initial implementation had a reactivity bug where clicking one card would expand all three cards. After multiple iterations exploring different SolidJS state management approaches, the solution was found using `createStore` with a `boolean[]` type and array index-based keys.

This report is particularly valuable for future reference when implementing similar collapsible/expandable UI patterns in SolidJS applications.

[back to top](#table-of-contents)

---

## Key Accomplishments

- Implemented collapsible personality assessment cards that expand/collapse independently
- Fixed reactivity bug where all cards expanded together when clicking one
- Used proper SolidJS state management patterns with `createStore`
- Added smooth CSS Grid animation for expand/collapse transitions
- Added keyboard accessibility (Enter/Space) and ARIA attributes
- Separated toggle action from navigation ("View Full Details" button)

[back to top](#table-of-contents)

---

## Technical Changes

### State Management Evolution

The implementation went through several iterations before finding the correct approach:

#### Attempt 1: createSignal with Set (Failed)

```typescript
// BROKEN: Sets don't work well with SolidJS fine-grained reactivity
const [expandedCards, setExpandedCards] = createSignal<Set<string>>(new Set())
```

**Result**: All cards expanded together

#### Attempt 2: createSignal with Record (Failed)

```typescript
// BROKEN: Signal updates trigger all subscribers regardless of key
const [expandedCards, setExpandedCards] = createSignal<Record<string, boolean>>(
  {}
)
```

**Result**: All cards expanded together

#### Attempt 3: createStore with Record (Failed)

```typescript
// BROKEN: Using assessment_id as key - but API returned duplicate/missing IDs
const [expandedCards, setExpandedCards] = createStore<Record<string, boolean>>(
  {}
)
```

**Result**: All cards expanded together (due to duplicate keys from API data)

#### Attempt 4: createStore with boolean[] (Success)

```typescript
// WORKING: Array with numeric index ensures unique keys
const [expandedCards, setExpandedCards] = createStore<boolean[]>([])

const toggleCard = (index: number) => {
  setExpandedCards(index, (prev) => !prev)
}
```

**Result**: Each card expands/collapses independently

### UI Structure

The card structure uses a button wrapper for the header (accessibility) and CSS Grid for smooth animations:

```tsx
<For each={sortedAssessments()}>
  {(assessment, index) => (
    <Card>
      {/* Header - clickable to toggle */}
      <button onClick={() => toggleCard(index())}>
        <CardHeader>{/* Title, description, chevron icon */}</CardHeader>
      </button>

      {/* Collapsible Content with CSS Grid animation */}
      <div
        class={cn(
          "grid transition-all duration-300",
          expandedCards[index()]
            ? "grid-rows-[1fr] opacity-100"
            : "grid-rows-[0fr] opacity-0"
        )}
      >
        <div class="overflow-hidden">{/* Card content */}</div>
      </div>
    </Card>
  )}
</For>
```

[back to top](#table-of-contents)

---

## Code References

- [`src/components/modals/PersonalityAssessments/PersonalityAssessmentOverlay.tsx`](../../src/components/modals/PersonalityAssessments/PersonalityAssessmentOverlay.tsx) - Main component with collapsible cards implementation
- [`src/components/modals/PersonalityAssessments/PersonalityAssessmentOverlay.test.tsx`](../../src/components/modals/PersonalityAssessments/PersonalityAssessmentOverlay.test.tsx) - Unit tests for collapsible state pattern (11 tests)
- [`.claude/skills/solidjs-patterns/`](../../.claude/skills/solidjs-patterns/) - SolidJS patterns skill documentation
  - [`SKILL.md`](../../.claude/skills/solidjs-patterns/SKILL.md) - Skill overview
  - [`reactivity.md`](../../.claude/skills/solidjs-patterns/reactivity.md) - Reactivity fundamentals
  - [`state-patterns.md`](../../.claude/skills/solidjs-patterns/state-patterns.md) - State management patterns
  - [`anti-patterns.md`](../../.claude/skills/solidjs-patterns/anti-patterns.md) - Common anti-patterns to avoid
  - [`testing.md`](../../.claude/skills/solidjs-patterns/testing.md) - Testing guide

### Key Imports

```typescript
import { createStore } from "solid-js/store"
```

[back to top](#table-of-contents)

---

## Challenges & Solutions

### Challenge 1: SolidJS Reactivity with Sets

**Problem**: Initial implementation used `createSignal<Set<string>>` to track expanded cards. Clicking any card caused all cards to expand/collapse together.

**Root Cause**: SolidJS's fine-grained reactivity doesn't work well with Set mutations. When a new Set is created (even with different contents), all subscribers update because the reference changes.

**Solution**: Don't use Set for fine-grained UI state in SolidJS.

### Challenge 2: createSignal with Record Not Reactive Per-Key

**Problem**: Changed to `createSignal<Record<string, boolean>>` but still had the same issue.

**Root Cause**: `createSignal` tracks the entire object reference. When any key changes, all components reading any key from that signal re-render.

**Solution**: Use `createStore` instead, which provides proxy-based fine-grained reactivity at the property level.

### Challenge 3: Duplicate Keys from API Data

**Problem**: Using `assessment.assessment_id` as the key, but the API was returning data where all assessments had the same or missing IDs.

**Root Cause**: The API was in a degraded state returning placeholder data with identical `assessment_id` values.

**Solution**: Use array index instead of `assessment_id` as the key. This guarantees uniqueness regardless of API data quality.

### Challenge 4: Function Call Breaking Reactive Tracking

**Problem**: Helper function `isCardExpanded(id)` wasn't creating reactive subscriptions.

**Root Cause**: In SolidJS, store property access must happen directly in JSX to create reactive tracking. Accessing through a function call happens outside the reactive context.

**Solution**: Access store directly in JSX: `expandedCards[index()]` instead of `isCardExpanded(index())`.

[back to top](#table-of-contents)

---

## Decisions Made

1. **Use array index instead of data ID**: Even when the API is fixed, using array index is more robust because:
   - Guarantees uniqueness
   - No dependency on API data quality
   - Simpler type (`boolean[]` vs `Record<string, boolean>`)

2. **Use `createStore` for fine-grained reactivity**: SolidJS stores provide per-property reactivity, essential for lists where individual items change state.

3. **CSS Grid animation pattern**: Using `grid-rows-[1fr]` / `grid-rows-[0fr]` with `overflow-hidden` provides smooth height animations without JavaScript.

4. **Direct store access in JSX**: Avoid helper functions for store access to maintain reactive tracking.

5. **Path-based setters**: Use `setExpandedCards(index, fn)` pattern which is cleaner with arrays than `produce()`.

[back to top](#table-of-contents)

---

## Testing & Iteration

### Tests Performed

- **Manual Browser Testing**: Verified in Chrome via Claude-in-Chrome MCP
  - Click first card → only first card expands ✅
  - Click second card → both first and second expanded ✅
  - Click first card again → only first collapses, second stays expanded ✅
  - Click third card → third expands independently ✅

- **TypeScript Compilation**: `bun run typecheck` ✅
- **Production Build**: `bun run build` ✅

### Iteration Cycles

| Iteration | Focus                    | Changes                                            | Result                                     |
| --------- | ------------------------ | -------------------------------------------------- | ------------------------------------------ |
| 1         | Set-based state          | `createSignal<Set<string>>`                        | All cards expand together                  |
| 2         | Record-based state       | `createSignal<Record<string, boolean>>`            | All cards expand together                  |
| 3         | createStore with Record  | `createStore<Record<string, boolean>>`             | All cards expand together (duplicate keys) |
| 4         | createStore with produce | Added `produce()` for immutable updates            | Still broken                               |
| 5         | Array index keys         | Changed to `createStore<boolean[]>` with `index()` | Working correctly                          |
| 6         | Code cleanup             | Removed `String()` conversions, simplified types   | Clean implementation                       |

[back to top](#table-of-contents)

---

## Next Steps

### Completed

- Collapsible cards working with independent state
- All cards start collapsed by default
- Toggle only expands/collapses (doesn't navigate)
- "View Full Details" button for navigation
- Unit tests added (`PersonalityAssessmentOverlay.test.tsx`) - 11 tests passing
- SolidJS patterns skill created (`.claude/skills/solidjs-patterns/`)

### Codebase Audit Results

Searched for similar reactivity issues across the codebase. Findings:

- **SeedMemoriesDisplay.tsx**: Uses `Set<string>` but correctly creates new Sets (immutable pattern) ✅
- **useMemorySync.tsx**: Uses `Map` but correctly creates new Maps (immutable pattern) ✅
- **SendMessage.tsx, MemoriesNetworkGraph.tsx**: Use `.push()` on local arrays being built, not on signal values ✅

No additional fixes required - existing code follows correct immutable patterns.

### Future Considerations

- When API is fixed, consider whether to switch back to `assessment_id` as keys
- Could add "Expand All" / "Collapse All" functionality
- Animation timing could be adjusted for user preference

### Reference Pattern for Similar Features

When implementing collapsible/expandable lists in SolidJS:

```typescript
// 1. Use createStore with boolean array
const [expanded, setExpanded] = createStore<boolean[]>([])

// 2. Toggle with path-based setter
const toggle = (i: number) => setExpanded(i, (prev) => !prev)

// 3. Access directly in JSX (not through helper function)
<For each={items()}>
  {(item, index) => (
    <div class={expanded[index()] ? "open" : "closed"}>
      <button onClick={() => toggle(index())}>Toggle</button>
    </div>
  )}
</For>
```

[back to top](#table-of-contents)
