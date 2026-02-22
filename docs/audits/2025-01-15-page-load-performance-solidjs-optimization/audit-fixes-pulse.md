# Fix Plan: Pulse's SolidJS Reactivity Findings

**Source Audit**: pulse-reactivity-audit.md
**Planner**: Planner-Pulse
**Date**: 2025-01-15

---

## Summary

| Severity | Findings | Files | Est. LOC Changes |
| -------- | -------- | ----- | ---------------- |
| Medium   | 3        | 3     | 35               |
| Low      | 2        | 2     | 16               |

**Total Files**: 5
**Total Est. LOC**: 51
**Recommended Workers**: 1 (changes are straightforward pattern fixes)

---

## Work Packages

### Package 1: Props Destructuring Fixes

**Files**:

- `src/components/WhatsNew/WhatsNew.tsx`
- `src/components/modals/PersonalityAssessments/components/BigFivePentagon.tsx`

**Severity**: Medium
**Risk**: Low - Pattern changes preserve behavior while fixing reactivity
**Dependencies**: None

---

#### Fix 1.1: Prop Destructuring in WhatsNew Component

**Location**: `/Users/peyton/code/ditto/ditto-app/src/components/WhatsNew/WhatsNew.tsx:105-124`

**Pattern Violated**: Anti-Pattern 3 - Destructuring Props

**Current Code**:

```typescript
const WhatsNew = ({ version = appVersion }: WhatsNewProps) => {
  // Find the component for the current version
  const VersionComponent = versionComponents[version]

  // If no component exists for this version, show a generic message
  const content = VersionComponent ? (
    <VersionComponent />
  ) : (
    <div class="whats-new-generic">
      <p>Welcome to Ditto version {version}!</p>
      <p>Check back later for detailed release notes.</p>
    </div>
  )

  return (
    <Modal id="whatsNew" title={`What's New in v${version}`}>
      <div class="whats-new-content">{content}</div>
    </Modal>
  )
}
```

**Fixed Code**:

```typescript
import { mergeProps, Show } from "solid-js"

const WhatsNew = (rawProps: WhatsNewProps) => {
  const props = mergeProps({ version: appVersion }, rawProps)

  // Use a getter function to maintain reactivity for dynamic component lookup
  const VersionComponent = () => versionComponents[props.version]

  return (
    <Modal id="whatsNew" title={`What's New in v${props.version}`}>
      <div class="whats-new-content">
        <Show
          when={VersionComponent()}
          fallback={
            <div class="whats-new-generic">
              <p>Welcome to Ditto version {props.version}!</p>
              <p>Check back later for detailed release notes.</p>
            </div>
          }
        >
          {(Comp) => {
            const Component = Comp()
            return <Component />
          }}
        </Show>
      </div>
    </Modal>
  )
}
```

**Changes Required**:

1. Add `mergeProps` and `Show` imports from "solid-js" (line 1)
2. Change function signature from destructuring to `rawProps` parameter (line 105)
3. Add `mergeProps` call to merge defaults (new line after signature)
4. Convert `VersionComponent` to getter function for reactive lookup
5. Replace ternary conditional with `<Show>` component
6. Update all `version` references to `props.version`

**Est. LOC**: 15 lines modified/added

**Verification**:

- [ ] Component updates when `version` prop changes dynamically
- [ ] Default version from `appVersion` still works when no prop provided
- [ ] Modal title reflects current version
- [ ] Build succeeds without TypeScript errors

---

#### Fix 1.2: Prop Destructuring in BigFivePentagon Component

**Location**: `/Users/peyton/code/ditto/ditto-app/src/components/modals/PersonalityAssessments/components/BigFivePentagon.tsx:9-49`

**Pattern Violated**: Anti-Pattern 3 - Destructuring Props

**Current Code**:

```typescript
export const BigFivePentagon = ({ results }: BigFivePentagonProps) => {
  const dimensions = Object.entries(results.dimension_scores || {})
  const size = 120
  const center = size / 2
  const radius = 35

  const getPolygonPoints = (scores: number[]) => {
    // ...
  }

  const getOutlinePoints = () => {
    // ...
  }

  const getDimensionLabel = (key: string) => {
    // ...
  }

  const scores = dimensions.map(([_, dim]) => dim.score)
  // ...
}
```

**Fixed Code**:

```typescript
export const BigFivePentagon = (props: BigFivePentagonProps) => {
  // Make dimensions reactive - recomputes when props.results changes
  const dimensions = () => Object.entries(props.results.dimension_scores || {})
  const size = 120
  const center = size / 2
  const radius = 35

  const getPolygonPoints = (scores: number[]) => {
    // ... (unchanged)
  }

  const getOutlinePoints = () => {
    // ... (unchanged)
  }

  const getDimensionLabel = (key: string) => {
    // ... (unchanged)
  }

  // Make scores reactive
  const scores = () => dimensions().map(([_, dim]) => dim.score)
  // ...
}
```

**Changes Required**:

1. Change function signature from `{ results }` to `props` (line 9)
2. Convert `dimensions` to getter function for reactivity (line 10)
3. Update `results` reference to `props.results` (line 10)
4. Convert `scores` to getter function (line 49)
5. Update all JSX usages to call functions:
   - Line 58: `dimensions.map(...)` -> `dimensions().map(...)`
   - Line 73: `getPolygonPoints(scores)` -> `getPolygonPoints(scores())`
   - Line 81: `<For each={dimensions}>` -> `<For each={dimensions()}>`
   - Line 107: `<For each={dimensions}>` -> `<For each={dimensions()}>`

**Est. LOC**: 8 lines modified

**Verification**:

- [ ] Pentagon updates when `results` prop changes (e.g., assessment recalculation)
- [ ] SVG polygon points recalculate reactively
- [ ] Badge scores update reactively
- [ ] Build succeeds without TypeScript errors

---

### Package 2: createSignal<Set> to createStore<Record> Migration

**Files**:

- `src/components/chat-message/SeedMemoriesDisplay.tsx`

**Severity**: Medium
**Risk**: Low - Behavior unchanged, only internal data structure modified
**Dependencies**: None

---

#### Fix 2.1: Replace createSignal<Set> with createStore<Record>

**Location**: `/Users/peyton/code/ditto/ditto-app/src/components/chat-message/SeedMemoriesDisplay.tsx:131, 163-173`

**Pattern Violated**: Anti-Pattern 2 - Using Set/Map with createSignal

**Current Code**:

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

**Also requires updating MemoryNode component interface and usage** (lines 40, 51, 214):

```typescript
// Current interface (line 40)
expandedNodes: Accessor<Set<string>>

// Current usage in MemoryNode (line 51)
const isNodeExpanded = () => props.expandedNodes().has(props.pairID)
```

**Fixed Code**:

```typescript
import { createStore } from "solid-js/store"

// Line 131 - Replace signal with store
const [expandedNodes, setExpandedNodes] = createStore<Record<string, boolean>>(
  {}
)

// Lines 163-173 - Simplified toggle function
const toggleNodeExpansion = (pairID: string) => {
  setExpandedNodes(pairID, (prev) => !prev)
}
```

**Update MemoryNodeProps interface** (line 40):

```typescript
// Before
expandedNodes: Accessor<Set<string>>

// After
expandedNodes: Record<string, boolean>
```

**Update MemoryNode isNodeExpanded** (line 51):

```typescript
// Before
const isNodeExpanded = () => props.expandedNodes().has(props.pairID)

// After
const isNodeExpanded = () => props.expandedNodes[props.pairID] === true
```

**Update prop passing** (lines 113, 214):

```typescript
// Before
expandedNodes={props.expandedNodes}  // line 113 (child nodes)
expandedNodes={expandedNodes}        // line 214 (root nodes)

// After - pass store directly (no function call needed)
expandedNodes={props.expandedNodes}  // line 113 (unchanged - already direct)
expandedNodes={expandedNodes}        // line 214 (unchanged - now store not signal)
```

**Changes Required**:

1. Add `createStore` import from "solid-js/store" (line 1)
2. Remove `Accessor` from imports if no longer needed elsewhere
3. Change `createSignal<Set<string>>` to `createStore<Record<string, boolean>>` (line 131)
4. Update `MemoryNodeProps.expandedNodes` type from `Accessor<Set<string>>` to `Record<string, boolean>` (line 40)
5. Simplify `toggleNodeExpansion` function (lines 163-173)
6. Update `isNodeExpanded` in MemoryNode from `.has()` to direct property access (line 51)

**Est. LOC**: 12 lines modified

**Performance Impact**:

- Before: Toggling ANY node caused ALL MemoryNode components to re-render (O(n))
- After: Toggling a node only re-renders THAT specific node (O(1))

**Verification**:

- [ ] Node expansion/collapse still works correctly
- [ ] Only the toggled node re-renders (verify with console.log or SolidJS devtools)
- [ ] Nested node expansion works correctly
- [ ] Build succeeds without TypeScript errors

---

### Package 3: JSX && to <Show> Migrations

**Files**:

- `src/components/ChatFeed.tsx`
- `src/components/SendMessage.tsx`

**Severity**: Low
**Risk**: Very Low - Pure refactor, identical runtime behavior
**Dependencies**: None

---

#### Fix 3.1: Replace JSX && with <Show> in ChatFeed (Scroll Button)

**Location**: `/Users/peyton/code/ditto/ditto-app/src/components/ChatFeed.tsx:763-808`

**Pattern**: JSX `&&` conditional instead of `<Show>`

**Current Code**:

```typescript
{showScrollToBottom() && (
  <button
    ref={scrollButtonRef}
    class={`follow-button ${
      streamingTimeoutRef && !userScrollingManualRef
        ? "streaming-interrupted"
        : ""
    }`}
    onClick={(e) => {
      // ... handler
    }}
    // ... more props
  >
    <ChevronDown size={18} />
    <span id="scroll-to-bottom-description" class="sr-only">
      {/* ... */}
    </span>
  </button>
)}
```

**Fixed Code**:

```typescript
<Show when={showScrollToBottom()}>
  <button
    ref={scrollButtonRef}
    class={`follow-button ${
      streamingTimeoutRef && !userScrollingManualRef
        ? "streaming-interrupted"
        : ""
    }`}
    onClick={(e) => {
      // ... handler (unchanged)
    }}
    // ... more props (unchanged)
  >
    <ChevronDown size={18} />
    <span id="scroll-to-bottom-description" class="sr-only">
      {/* ... */}
    </span>
  </button>
</Show>
```

**Changes Required**:

1. Replace `{showScrollToBottom() && (` with `<Show when={showScrollToBottom()}>`
2. Replace closing `)}` with `</Show>`

**Est. LOC**: 2 lines modified

**Note**: `Show` should already be imported in ChatFeed.tsx given the audit found 152 uses across the codebase.

**Verification**:

- [ ] Scroll-to-bottom button appears/disappears correctly
- [ ] Button instance preserved when remaining visible (minor optimization)
- [ ] Build succeeds

---

#### Fix 3.2: Replace JSX && with <Show> in SendMessage (Camera Button)

**Location**: `/Users/peyton/code/ditto/ditto-app/src/components/SendMessage.tsx:952-972`

**Pattern**: JSX `&&` conditional instead of `<Show>`

**Current Code**:

```typescript
{/* Camera button - only shown if camera is available */}
{hasCamera() && (
  <Tooltip>
    <TooltipTrigger asChild>
      <Button
        variant="ghost"
        size="icon"
        onClick={() => props.onCameraOpen()}
        disabled={isUploading()}
        aria-label="Open camera"
        class="h-10 w-10 rounded-full bg-white dark:bg-background ring-1 ring-blue-500/70 shadow-sm shadow-blue-500/50 hover:scale-110 hover:ring-blue-500 hover:shadow-md hover:shadow-blue-500/80 transition-all disabled:opacity-50 disabled:cursor-not-allowed disabled:hover:scale-100"
        onPointerDown={vibrateLight}
      >
        <Camera class="h-5 w-5" />
      </Button>
    </TooltipTrigger>
    <TooltipContent>
      {isUploading() ? "Uploading files..." : "Camera"}
    </TooltipContent>
  </Tooltip>
)}
```

**Fixed Code**:

```typescript
{/* Camera button - only shown if camera is available */}
<Show when={hasCamera()}>
  <Tooltip>
    <TooltipTrigger asChild>
      <Button
        variant="ghost"
        size="icon"
        onClick={() => props.onCameraOpen()}
        disabled={isUploading()}
        aria-label="Open camera"
        class="h-10 w-10 rounded-full bg-white dark:bg-background ring-1 ring-blue-500/70 shadow-sm shadow-blue-500/50 hover:scale-110 hover:ring-blue-500 hover:shadow-md hover:shadow-blue-500/80 transition-all disabled:opacity-50 disabled:cursor-not-allowed disabled:hover:scale-100"
        onPointerDown={vibrateLight}
      >
        <Camera class="h-5 w-5" />
      </Button>
    </TooltipTrigger>
    <TooltipContent>
      {isUploading() ? "Uploading files..." : "Camera"}
    </TooltipContent>
  </Tooltip>
</Show>
```

**Changes Required**:

1. Ensure `Show` is imported from "solid-js" (verify existing imports)
2. Replace `{hasCamera() && (` with `<Show when={hasCamera()}>`
3. Replace closing `)}` with `</Show>`

**Est. LOC**: 2 lines modified

**Verification**:

- [ ] Camera button appears when camera is available
- [ ] Camera button hidden when no camera
- [ ] Build succeeds

---

## Implementation Order

1. **Package 1** (Props Destructuring) - Should be done first as these are the highest-impact reactivity fixes
2. **Package 2** (createStore migration) - Can be done in parallel with Package 1
3. **Package 3** (JSX && to Show) - Lowest priority, can be done last

---

## Verification Checklist

### Post-Implementation Verification

- [ ] No prop destructuring in fixed components (WhatsNew, BigFivePentagon)
- [ ] SeedMemoriesDisplay uses `createStore<Record<string, boolean>>` instead of `createSignal<Set<string>>`
- [ ] JSX `&&` patterns replaced with `<Show>` in ChatFeed.tsx and SendMessage.tsx
- [ ] Build succeeds: `bun run build`
- [ ] Lint passes: `bun lint`
- [ ] Manual testing:
  - [ ] WhatsNew modal displays correctly
  - [ ] BigFivePentagon renders personality scores correctly
  - [ ] Seed memories expand/collapse correctly with tree structure
  - [ ] Scroll-to-bottom button appears/disappears in chat
  - [ ] Camera button shows/hides based on device capability

### Regression Testing

- [ ] No console errors in browser dev tools
- [ ] No TypeScript compilation errors
- [ ] Component interactivity preserved (buttons, collapsibles work)

---

## Risk Assessment

| Fix                       | Risk Level | Rationale                                                              |
| ------------------------- | ---------- | ---------------------------------------------------------------------- |
| WhatsNew props            | Low        | Modal rarely receives dynamic version changes; mostly static usage     |
| BigFivePentagon props     | Low        | Assessment results typically don't change while viewing; defensive fix |
| SeedMemoriesDisplay store | Low        | Internal state change only; external API unchanged                     |
| ChatFeed Show             | Very Low   | Pure JSX structure change; identical behavior                          |
| SendMessage Show          | Very Low   | Pure JSX structure change; identical behavior                          |

**Overall Risk**: Low - All changes are well-documented SolidJS patterns with clear before/after code.

---

_Plan created by Planner-Pulse_

---

## Review Results

**Reviewer**: Reviewer-Pulse
**Date**: 2025-01-15
**Overall Status**: All Fixed

### Finding Status

| Finding                               | Severity | Status | Notes                                                                             |
| ------------------------------------- | -------- | ------ | --------------------------------------------------------------------------------- |
| WhatsNew props destructuring          | Medium   | Fixed  | Uses `rawProps` parameter with `mergeProps`, accesses `props.version` reactively  |
| BigFivePentagon props destructuring   | Medium   | Fixed  | Uses `props` parameter, `dimensions()` and `scores()` are getter functions        |
| SeedMemoriesDisplay createSignal<Set> | Medium   | Fixed  | Uses `createStore<Record<string, boolean>>`, interface updated, path-based setter |
| ChatFeed JSX &&                       | Low      | Fixed  | Line 763 uses `<Show when={showScrollToBottom()}>`                                |
| SendMessage JSX &&                    | Low      | Fixed  | Line 964 uses `<Show when={hasCamera()}>`                                         |

### Pattern Verification

**WhatsNew.tsx**:

- [x] Uses `mergeProps` for default props (line 106: `const props = mergeProps({ version: appVersion }, rawProps)`)
- [x] Uses `props.version` not destructured `version` (lines 109, 112, 118)
- [x] Uses `<Show>` for conditional rendering (line 114)

**BigFivePentagon.tsx**:

- [x] Uses `props.results` not destructured `results` (line 11: `props.results.dimension_scores`)
- [x] `dimensions` is a getter function (line 11: `const dimensions = () => Object.entries(props.results.dimension_scores || {})`)
- [x] `scores` is a getter function (line 51: `const scores = () => dimensions().map(([_, dim]) => dim.score)`)
- [x] JSX calls functions correctly: `dimensions()` on lines 60, 83, 109; `scores()` on line 75

**SeedMemoriesDisplay.tsx**:

- [x] Uses `createStore<Record<string, boolean>>` not `createSignal<Set>` (line 131)
- [x] Interface uses `Record<string, boolean>` (line 40: `expandedNodes: Record<string, boolean>`)
- [x] Toggle uses path syntax (line 164: `setExpandedNodes(pairID, (prev) => !prev)`)
- [x] Direct property access in reactive context (line 51: `props.expandedNodes[props.pairID] === true`)

**ChatFeed.tsx**:

- [x] Scroll button uses `<Show when={showScrollToBottom()}>` not JSX `&&` (line 763)

**SendMessage.tsx**:

- [x] Camera button uses `<Show when={hasCamera()}>` not JSX `&&` (line 964)

### Verification Tests Run

- Lint: `bun lint` -> PASS (268 files checked, no issues)
- Build: `bun run build` -> PASS (built in 4.78s, no TypeScript errors)

### Regressions Detected

None

### Additional Observations

1. **WhatsNew.tsx**: The implementation uses a slightly different `<Show>` callback pattern than the fix plan suggested. The fix plan used `{(Comp) => { const Component = Comp(); return <Component /> }}` but the actual implementation uses the cleaner `{(Component) => <Component />}`. Both are valid - the implementation avoids an unnecessary intermediate variable.

2. **SeedMemoriesDisplay.tsx**: The implementation correctly removed the `Accessor` import since it's no longer needed. The interface properly reflects the store type.

3. **BigFivePentagon.tsx**: All four JSX usages of `dimensions()` call it as a function, maintaining proper reactivity.

---

_Reviewed by Reviewer-Pulse_
