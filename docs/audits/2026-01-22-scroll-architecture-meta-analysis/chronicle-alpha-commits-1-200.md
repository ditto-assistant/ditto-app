# Chronicle-Alpha: Scroll Architecture Commits Analysis (1-200)

**Date:** 2026-01-22  
**Branch:** `claude/react-to-solidjs-migration-kAo2L`  
**Analyst:** Chronicle-Alpha (Git Historian)

---

## Executive Summary

Analysis of the 200 most recent commits reveals a significant evolution in scroll architecture, culminating in a ChatGPT-style scrolling system. The development timeline shows iterative refinement from basic scroll fixes through a complete architectural overhaul.

---

## Key Scroll-Related Commits (Chronological, newest first)

### Phase 5: Optimization & Polish (Jan 21-22)

| Hash       | Date       | Summary                                                                                                                                                                                  |
| ---------- | ---------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `f7705f36` | 2026-01-21 | **optimize new scrolling architecture** - ChatFeed.tsx refactored from 208 lines changed, introduced ChatMessageSkeleton.tsx, ConversationSkeleton.tsx                                   |
| `104f7075` | 2026-01-21 | **nicest scroll system + immediate uploadData backup** - Major ChatFeed.tsx rewrite (464 lines), CustomScrollToBottom.tsx refactored (110 lines), useConversationHistory.tsx (317 lines) |

### Phase 4: ChatGPT-Style Implementation (Jan 18-20)

| Hash       | Date       | Summary                                                                                                                                                     |
| ---------- | ---------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `f4ef41e5` | 2026-01-20 | **optimistic messages 2** - Layout shift fix, 155 lines ChatFeed changes, audit document created                                                            |
| `f0cc608c` | 2026-01-20 | **scrolling fine tuned** - Massive refactor: 1405 lines removed from ChatFeed.tsx, new CustomScrollToBottom.tsx (212 lines), scroll-preservation.ts updates |
| `c275eb91` | 2026-01-19 | **snap to bottom of user message for maximum space for LLM stream response** - 219 lines ChatFeed changes                                                   |
| `088ed257` | 2026-01-19 | snap to bottom of user message, not the top                                                                                                                 |
| `3fd74a51` | 2026-01-18 | snap to bottom, not top of message                                                                                                                          |
| `83e2da2a` | 2026-01-18 | **implement chatgpt style scrolling** - 552 lines ChatFeed refactor, new constants.ts, global.css scroll styles                                             |

### Phase 3: Audit & Preservation (Jan 18)

| Hash       | Date       | Summary                                                                                                             |
| ---------- | ---------- | ------------------------------------------------------------------------------------------------------------------- |
| `23070e11` | 2026-01-18 | audit findings fixed                                                                                                |
| `bbaf5bd0` | 2026-01-18 | **lints and scroll preservation** - Created `src/lib/scroll-preservation.ts` (93 lines), DesktopLayout scroll fixes |
| `9443f0b9` | 2026-01-18 | stop button implementation (scroll interaction impact)                                                              |

### Phase 2: Pagination Scroll Preservation (Jan 11-12)

| Hash       | Date       | Summary                                                                                                                           |
| ---------- | ---------- | --------------------------------------------------------------------------------------------------------------------------------- |
| `f901a099` | 2026-01-12 | **scrolling fixed** - 294 lines ChatFeed changes, created suspense-boundaries.md architecture doc                                 |
| `53d2a140` | 2026-01-12 | **fix: use module-level state for pagination scroll preservation** - Critical fix for component remounting losing scroll position |
| `fddec4f5` | 2026-01-12 | scroll fix attempt 1                                                                                                              |
| `2e1ac2ac` | 2026-01-11 | scroll fixes - 190 lines ChatFeed changes                                                                                         |

### Phase 1: iOS/Mobile Scroll Fixes (Jan 7-10)

| Hash       | Date       | Summary                                                                                                                                   |
| ---------- | ---------- | ----------------------------------------------------------------------------------------------------------------------------------------- |
| `0234be38` | 2026-01-10 | **fix sidebar scroll using double RAF** - Double requestAnimationFrame pattern                                                            |
| `4b4d6eee` | 2026-01-10 | fix: phantom scrollbar ios                                                                                                                |
| `04541882` | 2026-01-08 | **Fix iOS/mobile scrolling by constraining chat-feed-container height** - Root cause: flex:1 caused container to grow instead of overflow |
| `8c0864bb` | 2026-01-08 | **Add platform-specific viewport height handling for iOS vs Android** - dvh vs vh strategy                                                |
| `fc1c8526` | 2026-01-08 | fix ios keyboard                                                                                                                          |
| `3164302e` | 2026-01-08 | **fix: iOS scrolling broken in ChatFeed** - Nested scrollable containers confusing iOS Safari                                             |
| `0f2bf4aa` | 2026-01-08 | **fix: scrolling, layout shift, and SolidJS reactivity bugs** - overscroll-behavior:none, Portal-based overlay                            |
| `cf9b1de6` | 2026-01-08 | fix: iOS keyboard, light mode, UI improvements - visualViewport-based detection                                                           |
| `97a572d5` | 2026-01-08 | possible fix for viewheight on update                                                                                                     |
| `bb968e20` | 2026-01-07 | fix scrolling and subscriptions                                                                                                           |

---

## Major Architectural Changes Identified

### 1. Scroll Container Strategy Evolution

**Before (Phase 1):**

- Nested scrollable containers caused iOS Safari confusion
- Used `overflow-y: auto` on multiple levels
- Flex containers growing instead of constraining

**After (Phase 5):**

- Single scroll container with proper constraints
- `height: 100%` and `max-height: 100%` on `.chat-feed-container`
- `overflow-hidden` on wrapper elements
- Platform-specific CSS (dvh for iOS, vh for Android)

### 2. Module-Level State Pattern (Phase 2)

**Problem:** Component remounting during pagination lost scroll position captured in local variables.

**Solution (commit `53d2a140`):**

```typescript
// Module-level state persists across component remounts
let capturedScrollPosition: ScrollPosition | null = null
```

### 3. ChatGPT-Style Scroll Anchoring (Phase 4)

**Key Implementation (commit `83e2da2a`):**

- New `CustomScrollToBottom.tsx` component
- Snap-to-bottom behavior during streaming
- User scroll interruption detection
- Constants separated to `ChatFeed/constants.ts`

**Refinements:**

- Snap to **bottom** of user message (not top) for maximum LLM response space
- Optimistic message handling to prevent layout shift
- Spacer-based approach for streaming content

### 4. Scroll Preservation Utility (Phase 3)

**New file `src/lib/scroll-preservation.ts`:**

- Centralized scroll position capture/restore
- Used across DesktopLayout and ChatFeed
- Handles pagination edge cases

### 5. iOS-Specific Fixes

**Key patterns established:**

- `-webkit-overflow-scrolling: touch` always (not just keyboard open)
- `touch-action: pan-y` on scroll containers
- `overscroll-behavior: none` to prevent viewport bounce
- Platform detection with `applyPlatformClasses()`

---

## Notable Patterns & Decisions

### 1. Double RAF Pattern

Commit `0234be38` introduced double `requestAnimationFrame` for sidebar scroll:

```typescript
requestAnimationFrame(() => {
  requestAnimationFrame(() => {
    // Scroll operation here
  })
})
```

**Rationale:** Ensures DOM has fully painted before measuring/scrolling.

### 2. Streaming vs Polling State Separation

From CLAUDE.md:

```typescript
// Separate states for different sources
const [isLocalStreamActive, setIsLocalStreamActive] = createSignal(false)
const [isWaitingForResponse, setIsWaitingForResponse] = createSignal(false)
```

### 3. Scroll Position Capture Timing

Must capture before pagination triggers re-render, restore after new content loads.

### 4. Layout Shift Prevention

- Optimistic messages rendered immediately
- Skeleton loading states match final content dimensions
- Spacers maintain scroll position during streaming

---

## Related Audit Documents Created

1. `docs/audits/2026-01-18-chatfeed-scroll-anchoring-cleanup/`
2. `docs/audits/2026-01-18-desktop-scroll-suspense-architecture/`
3. `docs/audits/2026-01-20-chatgpt-scroll-flow-architecture/`
4. `docs/reports/2026-01-12-pagination-scroll-preservation-fix.md`
5. `docs/reports/2026-01-19-chatgpt-style-scroll-anchoring.md`
6. `docs/reports/2026-01-19-ditto-scroll-v2-analysis.md`
7. `docs/reports/2026-01-19-ditto-vs-chatgpt-scroll-analysis.md`
8. `docs/reports/2026-01-20-optimistic-message-layout-shift-fix.md`
9. `docs/reports/2026-01-21-chatfeed-skeleton-scroll-refactor.md`

---

## File Change Frequency (Scroll-Related)

| File                                      | Commits Touching It | Notes                   |
| ----------------------------------------- | ------------------- | ----------------------- |
| `src/components/ChatFeed.tsx`             | 15+                 | Core scroll component   |
| `src/components/ChatFeed/constants.ts`    | 4                   | Scroll timing constants |
| `src/components/ChatFeed/types.ts`        | 5                   | Scroll state types      |
| `src/components/CustomScrollToBottom.tsx` | 3                   | New in Phase 4          |
| `src/lib/scroll-preservation.ts`          | 2                   | New in Phase 3          |
| `src/hooks/useConversationHistory.tsx`    | 4                   | Pagination scroll       |
| `src/styles/platform/ios.css`             | 6                   | iOS scroll fixes        |
| `src/components/DesktopLayout.tsx`        | 3                   | Scroll preservation     |
| `src/components/WidescreenLayout.tsx`     | 4                   | Mobile scroll           |

---

## Recommendations for Future Work

1. **Consolidate scroll logic** - Consider extracting scroll behavior into a dedicated hook
2. **Document scroll constants** - The values in `constants.ts` need explanation
3. **Test coverage** - Add Maestro tests specifically for scroll behavior
4. **Platform abstraction** - Consider a unified scroll API that handles iOS/Android differences

---

_Chronicle-Alpha analysis complete. For deeper analysis of specific commits, consult the related audit documents listed above._
