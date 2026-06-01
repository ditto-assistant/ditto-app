---
name: chatfeed-scroll-stability
description: Use when touching Ditto ChatFeed scrolling, conversation history cache updates, streaming buffer layout, sidebar/files/task surfaces, image attachment rendering, or simulator scroll tests. Prevents the recurring scroll-to-top regression with anchor-preserving fixes and simulator browser coverage.
---

# ChatFeed Scroll Stability

## Required Files

Read these together before editing ChatFeed scroll behavior:

- `src/components/ChatFeed.tsx`
- `src/components/CustomScrollToBottom.tsx`
- `src/hooks/useConversationHistory.tsx`
- `src/lib/chat-scroll.ts`
- `src/lib/scroll-preservation.ts`
- `scripts/tests/simulator-scroll-harness.ts`
- `src/simulator/mockFetchDittoAPI.ts`

## Rules

- Key chat rows by stable message IDs, not `Memory` object references.
- Preserve a visible message anchor for mid-history readers across layout, streaming-finalization, pagination, image, and query-cache mutations.
- Pin bottom-pinned users during animated buffer collapse.
- Do not rely on `overflow-anchor` as the only ChatFeed scroll protection.
- Add simulator mocks for new ChatFeed-adjacent queries so the scroll harness never falls through to a real backend.
- Keep image geometry reserved on wrappers such as `data-chat-image-frame`.

## Validation

Run the focused unit test for helper changes:

```bash
bun run test src/lib/chat-scroll.test.ts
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
