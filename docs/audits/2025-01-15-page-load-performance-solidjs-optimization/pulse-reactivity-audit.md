# Pulse's SolidJS Reactivity Audit Report

**Auditor**: Pulse
**Specialty**: SolidJS Reactivity & Anti-Patterns
**Date**: 2025-01-15
**Scope**: Signal tracking, For/Show usage, props handling, state primitives

---

## Executive Summary

The codebase demonstrates excellent adoption of SolidJS patterns overall. Critical path components like `ChatFeed.tsx` and `ChatMessage.tsx` use `<For>` for list rendering, `<Show>` for conditionals, and proper reactive accessors. I found 3 medium-priority issues: prop destructuring in 2 components that breaks reactivity, one instance of `createSignal<Set>` that causes unnecessary re-renders, and 2 JSX conditional patterns that should use `<Show>`. Effect cleanup is well-implemented across the board.

**Status**: Issues Found

---

## Findings

### Critical

_No critical issues found._

### High

_No high-priority issues found._

### Medium

#### 1. Prop Destructuring in WhatsNew Component

**File**: `/Users/peyton/code/ditto/ditto-app/src/components/WhatsNew/WhatsNew.tsx`
**Line**: 105

**Pattern Violated**: Anti-Pattern 3 - Destructuring Props

```typescript
const WhatsNew = ({ version = appVersion }: WhatsNewProps) => {
  // Find the component for the current version
  const VersionComponent = versionComponents[version]
```

**Impact**: If `version` prop changes after initial render, the component will not update because the prop value was captured during destructuring at component creation time.

**Recommendation**: Use `props` object with accessor pattern:

```typescript
const WhatsNew = (props: WhatsNewProps) => {
  const merged = mergeProps({ version: appVersion }, props)
  const VersionComponent = () => versionComponents[merged.version]
  // ...
}
```

---

#### 2. Prop Destructuring in BigFivePentagon Component

**File**: `/Users/peyton/code/ditto/ditto-app/src/components/modals/PersonalityAssessments/components/BigFivePentagon.tsx`
**Line**: 9

**Pattern Violated**: Anti-Pattern 3 - Destructuring Props

```typescript
export const BigFivePentagon = ({ results }: BigFivePentagonProps) => {
  const dimensions = Object.entries(results.dimension_scores || {})
```

**Impact**: If `results` prop updates (e.g., during assessment recalculation), the component will display stale data because `results` was captured once at component creation.

**Recommendation**:

```typescript
export const BigFivePentagon = (props: BigFivePentagonProps) => {
  const dimensions = () => Object.entries(props.results.dimension_scores || {})
  // Use dimensions() in reactive contexts
}
```

---

#### 3. Using Set with createSignal (SeedMemoriesDisplay)

**File**: `/Users/peyton/code/ditto/ditto-app/src/components/chat-message/SeedMemoriesDisplay.tsx`
**Line**: 131

**Pattern Violated**: Anti-Pattern 2 - Using Set/Map with createSignal

```typescript
const [expandedNodes, setExpandedNodes] = createSignal<Set<string>>(new Set())

const toggleNodeExpansion = (pairID: string) => {
  setExpandedNodes((prev) => {
    const next = new Set(prev)
    if (next.has(pairID)) {
      next.delete(pairID)
    } else {
      next.add(pairID)
    }
    return next
  })
}
```

**Impact**: When ANY node is toggled, ALL components subscribing to `expandedNodes()` will re-render, even if their specific node's state didn't change. This causes O(n) re-renders when only O(1) is needed.

**Recommendation**: Use `createStore<Record<string, boolean>>` for fine-grained per-node reactivity:

```typescript
import { createStore } from "solid-js/store"

const [expandedNodes, setExpandedNodes] = createStore<Record<string, boolean>>({})

const toggleNodeExpansion = (pairID: string) => {
  setExpandedNodes(pairID, (prev) => !prev)
}

// In JSX: expandedNodes[pairID] only triggers update for that specific node
```

---

### Low

#### 4. JSX Conditional Pattern in ChatFeed (Scroll Button)

**File**: `/Users/peyton/code/ditto/ditto-app/src/components/ChatFeed.tsx`
**Line**: 763

**Pattern Observed**: JSX `&&` conditional instead of `<Show>`

```typescript
{showScrollToBottom() && (
  <button
    ref={scrollButtonRef}
    class={`follow-button ...`}
    // ...
  >
```

**Impact**: Minor - the button element will be recreated each time visibility toggles. For a simple button this is low impact, but `<Show>` would preserve the element instance.

**Recommendation**: Use `<Show>` for consistency and slight optimization:

```typescript
<Show when={showScrollToBottom()}>
  <button ref={scrollButtonRef} ...>
```

---

#### 5. JSX Conditional Pattern in SendMessage (Camera Button)

**File**: `/Users/peyton/code/ditto/ditto-app/src/components/SendMessage.tsx`
**Line**: 953

**Pattern Observed**: JSX `&&` conditional instead of `<Show>`

```typescript
{hasCamera() && (
  // Camera button JSX
)}
```

**Impact**: Minor - camera availability is unlikely to change frequently, so recreation impact is minimal.

**Recommendation**: Use `<Show>` for consistency:

```typescript
<Show when={hasCamera()}>
  {/* Camera button JSX */}
</Show>
```

---

### Info

#### 6. Plain Refs for Scroll State (ChatFeed)

**File**: `/Users/peyton/code/ditto/ditto-app/src/components/ChatFeed.tsx`
**Lines**: 72-100

**Pattern Observed**: Multiple plain refs used for timing-sensitive state

```typescript
let userScrollingImageRef = false
let userScrollingKeyboardRef = false
let userScrollingManualRef = false
let persistentManualScrollDuringStreamRef = false
let isDetachedFromBottomRef = false
```

**Context**: The codebase has CORRECTLY identified and fixed the critical instance of this pattern - `isPaginationBlocked` at line 85 uses `createSignal` with a comment explaining why:

```typescript
// Pagination scroll-block: Use a SIGNAL (not plain ref) so effects always read current value
// Plain refs get captured in closures at scheduling time, signals are read at execution time
const [isPaginationBlocked, setIsPaginationBlocked] = createSignal(false)
```

**Assessment**: The remaining refs appear to be used within synchronous contexts (event handlers, imperative scroll logic) where closure capture is acceptable. The critical async/timeout case has been properly handled with a signal. No change needed, but worth noting this pattern requires careful analysis.

---

#### 7. VersionTemplate FeatureItem Props Destructuring

**File**: `/Users/peyton/code/ditto/ditto-app/src/components/WhatsNew/versions/VersionTemplate.tsx`
**Line**: 37

```typescript
const FeatureItem = (props: Feature) => (
  <li class={`whats-new-feature-item feature-${props.type}`}>
```

**Assessment**: Although `FeatureIcon` at line 20 uses destructuring (`{ type }`), it's used with `Switch/Match` which handles the static prop correctly. `FeatureItem` correctly uses `props.type` syntax. The `FeatureIcon` is a simple static component that won't receive prop updates in practice (version features don't change dynamically).

---

## Positive Observations

- **Excellent `<For>` Usage**: The critical `ChatFeed.tsx` component correctly uses `<For each={reversedMessages()}>` (line 1165) instead of `.map()` for message rendering. This prevents mass remounts during pagination - exactly what the skill guide warns about.

- **Proper Memo Usage**: `reversedMessages` is correctly wrapped in `createMemo()` (line 834) to prevent unnecessary array recreation:
  ```typescript
  const reversedMessages = createMemo(() => {
    return [...messages()].reverse()
  })
  ```

- **Widespread `<Show>` Adoption**: Found 152 uses of `<Show>` across 46 files vs only 2 instances of JSX `&&` conditionals. The codebase strongly prefers the SolidJS-native approach.

- **Proper `mergeProps` Usage**: `ChatMessage.tsx` correctly uses `mergeProps` for default props (line 42):
  ```typescript
  const props = mergeProps(
    { isOptimistic: false, hideActions: {} },
    rawProps
  )
  ```

- **Extensive `splitProps` Usage**: Found in 15 UI component files, showing proper separation of local vs forwarded props.

- **Thorough Effect Cleanup**: Found 55 files using `onCleanup`, and event listeners are consistently cleaned up (35+ instances of `removeEventListener` paired with their `addEventListener` calls).

- **Correct Accessor Patterns in MessagePartsRenderer**: Functions like `getToolCallOpen()`, `getImageOpen()`, `getReasoningOpen()` are defined as getters to maintain reactivity when accessing signal state:
  ```typescript
  const getToolCallOpen = () =>
    collapsedStates()[toolCallKey] !== undefined
      ? collapsedStates()[toolCallKey]
      : isStreaming
  ```

- **Smart Context Access in SeedMemoriesDisplay**: The `MemoryNode` component correctly accesses signals inside reactive expressions:
  ```typescript
  const isNodeExpanded = () => props.expandedNodes().has(props.pairID)
  ```

---

## Recommendations

1. [ ] **Priority**: Fix prop destructuring in `WhatsNew.tsx` and `BigFivePentagon.tsx` - these could cause stale UI if props update
2. [ ] **Priority**: Refactor `expandedNodes` in `SeedMemoriesDisplay.tsx` from `createSignal<Set>` to `createStore<Record>` for fine-grained reactivity
3. [ ] **Nice-to-have**: Replace remaining JSX `&&` patterns with `<Show>` in `ChatFeed.tsx` (line 763) and `SendMessage.tsx` (line 953) for consistency
4. [ ] **Documentation**: Consider adding a comment in `ChatFeed.tsx` explaining why some refs are plain JS variables while `isPaginationBlocked` is a signal - this is a subtle but important distinction that could confuse future maintainers

---

_Report by Pulse - "If it re-renders, I feel it."_
