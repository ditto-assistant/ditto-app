---
name: chatfeed-scroll-stability
description: Use when debugging or fixing "the scroll bug" — ChatFeed jumping to top on sidebar toggle, tab switch, task selection, streaming, pagination, or any layout change. Covers anchor preservation, scroll guards, and simulator browser coverage.
---

# ChatFeed Scroll Stability

## Architecture Overview

The chat scroll system has three layers:

1. **`chat-scroll.ts`** — Low-level primitives: snapshot capture (scrollTop, anchor element, ratio), restore modes (ratio, anchor-only, prepend), gesture buffer expand/collapse for streaming.
2. **`scroll-preservation.ts`** — Layout-change wrappers that capture before and restore after. Two variants:
   - `withScrollPreservation()` — Async: captures after 2 RAFs, restores after 3 more. Use for non-CSS-transition actions.
   - `withScrollPreservationSync()` — Sync: saves raw `scrollTop` before the action, then guards it on every animation frame for 400ms. Use for anything that triggers a CSS width transition or `<Show>` mount/unmount.
3. **`scroll-reset-guard.ts`** — Persistent per-element guard (MutationObserver + ResizeObserver) that fights programmatic scrollTop resets. Currently only used in Settings.

### Key scroll container

The chat messages live in `.messages-scroll-view` (a div inside `CustomScrollToBottom`). Its `scrollTop` is the value being preserved.

## Common Scroll Bug Patterns

### 1. Sidebar open/close/fullscreen (CSS width transition)

**Symptom**: Chat jumps to top when toggling the right sidebar (briefcase).

**Root cause**: The sidebar has a 300ms CSS width transition (`transition: width 0.3s ease-in-out`). During the transition, the chat area continuously reflows — `scrollHeight` changes on every frame as text wraps differently. Ratio-based restore (`fractionFromTop * newMaxScroll`) fails because `newMaxScroll` is unstable.

**Fix**: Use `withScrollPreservationSync()` which saves raw `scrollTop` and guards it on every frame for 400ms. All sidebar toggle call sites in `DesktopLayout.tsx`, `TopBar.tsx`, `useArtifactViewer.ts`, and `simulatorControls.ts` must use this variant.

### 2. Sidebar tab switch (Files ↔ Agent Tasks)

**Symptom**: Chat jumps to top when switching between Files and Agent Tasks tabs in the right sidebar.

**Root cause**: `<Show>` conditionals unmount/remount `ArtifactsWorkspace` and `AgentJobsList`. The DOM churn causes layout recalculation that can reset `scrollTop`. Even though the chat area width doesn't change, Solid's reactive unmount/mount can trigger cascading effects.

**Fix**: Wrap `setRightPaneTab()` calls with `withScrollPreservationSync()`.

### 3. Agent task selection/deselection

**Symptom**: Chat jumps to top when clicking an agent task card or pressing Back.

**Root cause**: Same `<Show>` mount/unmount issue — `AgentJobsList` swaps between `JobListView` and `AgentJobDetail`.

**Fix**: Wrap `setSelectedJobId()` calls with `withScrollPreservationSync()`.

### 4. Streaming scroll (gesture buffer)

**Symptom**: Chat jumps during or after streaming.

**Root cause**: The gesture buffer (extra padding below messages during streaming) expands/collapses, changing `scrollHeight`. Mid-history readers who scrolled up during streaming need anchor preservation.

**Fix**: `MessagesList` in `ChatFeed.tsx` tracks `streamReaderSnapshot` via user scroll events and restores via `restoreReaderScrollAfterLayout()`. The buffer collapse in `chat-scroll.ts` has both instant (anchor-preserve) and animated (bottom-pin) modes.

## Required Files

Read these together before editing ChatFeed scroll behavior:

- `src/components/ChatFeed.tsx` — Main component, streaming effects, gesture buffer
- `src/components/CustomScrollToBottom.tsx` — Scroll container, scrollOnReady, overflow detection
- `src/components/DesktopLayout.tsx` — Sidebar toggle, tab switch, scroll preservation call sites
- `src/hooks/useConversationHistory.tsx` — Query cache updates that affect message list
- `src/lib/chat-scroll.ts` — Snapshot capture/restore, gesture buffer, anchor finding
- `src/lib/scroll-preservation.ts` — `withScrollPreservation` and `withScrollPreservationSync`
- `src/lib/scroll-reset-guard.ts` — Persistent scroll guard (Settings only, but useful reference)
- `src/lib/message-height-preservation.ts` — Height freezing during width transitions
- `src/components/agent-tasks/AgentJobsList.tsx` — Task select/deselect scroll preservation
- `src/simulator/mockFetchDittoAPI.ts` — Simulator mocks; add coverage for new ChatFeed-adjacent queries

## Debugging Approach

When the scroll bug appears:

1. **Identify the trigger**: What user action causes the jump? (sidebar toggle, tab switch, task click, streaming end, pagination, thread switch)
2. **Check if it's a width transition**: Does the chat area width change? If yes, `withScrollPreservationSync` is needed.
3. **Check if it's a `<Show>` mount/unmount**: Does Solid unmount/remount DOM in a sibling container? This can cause layout thrash that resets `scrollTop` even without a width change.
4. **Check `scrollOnReady`**: Could `CustomScrollToBottom`'s one-shot scroll-to-bottom be re-firing? Check if `feedReadyLatch` or `resetKey` changed.
5. **Check the restore mode**: `ratio` mode fails when `scrollHeight` is unstable. `anchor-only` fails when the anchor element is missing. Raw `scrollTop` guard is the most robust fallback.
6. **Add console logging**: Temporarily add `console.log('scrollTop', container.scrollTop)` in a RAF loop to see if something is actively resetting it.

### Key principle

**The simpler the guard, the more robust it is.** The raw `scrollTop` guard in `withScrollPreservationSync` works by:

1. Save `scrollTop` before the action
2. Run the action
3. On every frame for 400ms: if `scrollTop` was yanked to near-0 but shouldn't have been, restore it

This beats ratio-based and anchor-based approaches because it doesn't depend on `scrollHeight` stability or anchor element existence.

## Validation

Run the focused unit test for helper changes:

```bash
bun run test src/lib/chat-scroll.test.ts
bun run test src/lib/scroll-preservation.test.ts
```

Run the browser harness for ChatFeed-adjacent changes:

```bash
bun run simulator --host 127.0.0.1 --port 3001
bun run test:simulator-scroll
```

For a tight loop, filter the harness:

```bash
SCROLL_HARNESS_VIEWPORTS=desktop SCROLL_HARNESS_SCENARIOS=sidebar-open-while-streaming bun run test:simulator-scroll
```

## Rules

- Key chat rows by stable message IDs, not `Memory` object references.
- All sidebar/panel toggle call sites must use `withScrollPreservationSync()`, not the async variant.
- Preserve a visible message anchor for mid-history readers across layout, streaming-finalization, pagination, image, and query-cache mutations.
- Pin bottom-pinned users during animated buffer collapse.
- Do not rely on `overflow-anchor` as the only ChatFeed scroll protection.
- Add simulator mocks for new ChatFeed-adjacent queries so the scroll harness never falls through to a real backend.
- Keep image geometry reserved on wrappers such as `data-chat-image-frame`.
