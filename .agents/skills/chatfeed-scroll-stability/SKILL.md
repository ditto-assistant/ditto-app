---
name: chatfeed-scroll-stability
description: Use when touching Ditto ChatFeed scrolling, conversation history cache updates, streaming buffer layout, sidebar/files/task surfaces, image attachment rendering, or simulator scroll tests. Prevents the recurring scroll-to-top regression by requiring anchor-preserving fixes and simulator browser coverage.
---

# ChatFeed Scroll Stability

This repo has repeatedly regressed by recreating chat rows, changing message geometry, or trusting browser anchoring during layout changes. Treat scroll behavior as a product invariant, not a cosmetic detail.

## Required Context

Inspect these files together before editing:

- `src/components/ChatFeed.tsx`
- `src/components/CustomScrollToBottom.tsx`
- `src/hooks/useConversationHistory.tsx`
- `src/lib/chat-scroll.ts`
- `src/lib/scroll-preservation.ts`
- `src/components/chat-message/MessagePartsRenderer.tsx`
- `src/components/chat-message/ImageCarousel.tsx`
- `scripts/tests/simulator-scroll-harness.ts`
- `src/simulator/mockFetchDittoAPI.ts`
- `src/simulator/mockChatState.ts`

## Guardrails

- Keep `<For>` row identity tied to stable message IDs. Do not key rows by `Memory` object identity; background refetches create fresh objects and can remount the whole list.
- Capture and restore a visible message anchor when a mid-history reader is exposed to layout, streaming-finalization, image, pagination, or query-cache mutations.
- Bottom-pinned users may be imperatively pinned during animated layout collapse. Mid-history readers should get instant collapse plus anchor restoration.
- Do not use `overflow-anchor` as the only protection for ChatFeed. It is useful, but it is not a complete regression fix.
- Preserve image geometry on wrappers such as `data-chat-image-frame`; do not let late image decode decide chat row height.
- Every new ChatFeed-adjacent query or surface needs simulator mock coverage. A missing mock that retries a real backend invalidates browser scroll evidence.

## Validation

For narrow helper changes, run the focused unit test first:

```bash
bun run test src/lib/chat-scroll.test.ts
```

For any ChatFeed, conversation, image, sidebar, streaming, or simulator-visible change, run the browser harness:

```bash
bun run simulator --host 127.0.0.1 --port 3001
bun run test:simulator-scroll
```

Use filters for a tight reproduction loop:

```bash
SCROLL_HARNESS_VIEWPORTS=desktop SCROLL_HARNESS_SCENARIOS=sidebar-open-while-streaming bun run test:simulator-scroll
```

Before calling the fix done, make sure CI still runs `bun run test:simulator-scroll:ci` and do not remove scenarios without replacing their coverage.
