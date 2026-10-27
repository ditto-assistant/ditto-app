---
name: chatfeed-scroll-stability
description: Use for Ditto ChatFeed scroll-to-top bugs, conversation cache updates, streaming buffer layout, sidebar/files/task transitions, image attachments, pagination, and simulator scroll tests. Requires stable rows, anchor/scroll guards, and browser regression coverage.
---

# ChatFeed Scroll Stability

## Read the regression surface together

- `src/components/ChatFeed.tsx`: MessagesList, stream reader snapshot, boundaries.
- `src/components/CustomScrollToBottom.tsx`: `.messages-scroll-view`,
  scrollOnReady, overflow, resetKey, readiness latch.
- `src/hooks/useConversationHistory.tsx`: message cache/transport updates.
- `src/lib/chat-scroll.ts`: capture scrollTop/anchor/ratio; restore modes
  (ratio, anchor-only, prepend); gesture buffer expand/collapse.
- `src/lib/scroll-preservation.ts`: layout-change wrappers.
- `src/lib/scroll-reset-guard.ts`: persistent per-element MutationObserver +
  ResizeObserver guard, used by Settings; reference, not a universal chat fix.
- `src/lib/message-height-preservation.ts`: freeze height during width changes.
- `src/components/chat-message/MessagePartsRenderer.tsx` and `ImageCarousel.tsx`.
- `src/components/agent-tasks/AgentJobsList.tsx`, `src/hooks/useArtifactViewer.ts`.
- `scripts/tests/simulator-scroll-harness.ts`,
  `src/simulator/mockFetchDittoAPI.ts`, `mockChatState.ts`, `simulatorControls.ts`.

## Match preservation to the trigger

- **Sidebar open/close/fullscreen:** width transitions continuously change
  wrapping and scrollHeight; ratio restoration against unstable geometry fails.
  `withScrollPreservationSync(action, options?)` captures raw scrollTop before
  the action, then guards near-zero resets each RAF (default 400ms, covering
  the historical 300ms sidebar transition). It also coordinates height freezing.
  Use it at sidebar/panel toggle call sites, including artifact viewer and
  simulator controls; locate current shell callers rather than relying on the
  removed DesktopLayout/TopBar component names.
- **Files ↔ tasks tab or task selection/Back:** sibling `Show` mount/unmount can
  churn layout even without width changes. Guard these setters with the sync
  wrapper. Preserve task detail selection/deselection paths too.
- **Non-transition action:** `withScrollPreservation` is asynchronous (capture
  after two RAFs, restore after three more); do not substitute it for the sync
  wrapper on width transitions or sibling mount/unmount.
- **Streaming/finalization:** `MessagesList` tracks `streamReaderSnapshot` from
  user scroll and uses `restoreReaderScrollAfterLayout`. Mid-history readers
  need instant buffer collapse plus visible-anchor restoration. Bottom-pinned
  users need pinning throughout animated collapse.
- **Images, pagination, cache/layout changes:** capture the visible message
  anchor before mutation and restore afterward. Reserve image wrapper geometry
  (`data-chat-image-frame`) before decode; do not let late images set row height.

Raw scrollTop guards are a robust fallback for unexpected near-zero resets,
not a replacement for semantic anchors. Ratio needs stable scrollHeight;
anchor-only needs a surviving anchor node. Browser `overflow-anchor` alone
cannot cover streaming, sidebar, and image changes.

## Solid 2 lifetime rules

Read [ditto.md](../solidjs-patterns/rules/ditto.md) for helper contracts.

- Use `For keyed={message => message.id}` for stable message IDs. With an
  explicit key both item and index are accessors; default `For` keys by object
  reference and `keyed={false}` keys slots. Never key by fresh Memory objects.
- `Loading` retains stale content on refetch. Keep local route/panel boundaries
  and composer/scroll container identity; do not add background spinners that
  remove settled rows. Use `queryData(q)` for optional data. Disabled empty
  `.data`, `isFetching`, and `isLoading` reads can suspend in Query v6 rc.5.
- Query data proxies retain identity across key changes/refetches. Compare
  scope/key or snapshot content, not reference equality; snapshot old values.
- Ref callbacks are unowned. Capture the element; attach listeners/observers
  in `onSettled` with returned cleanup, or an owned ref factory.
- Effects are pure compute + untracked apply; return cleanup. Declare compute
  dependencies first (compute runs immediately). Cancel timers/RAFs on dispose.
- Setters are deferred. Use new local values in scroll math, not immediate
  signal rereads; use `flush()` only where a deliberate imperative boundary
  needs committed state. In tests, advance RAF/timers then flush or await DOM.

## Debugging checklist

1. Identify the exact trigger: sidebar/tab/task, streaming end, pagination,
   thread switch, or cache reset. Check width animation and sibling DOM churn.
2. Check `scrollOnReady` and whether the readiness latch or `resetKey` changed;
   an unintended one-shot bottom scroll can look like failed preservation.
3. Inspect node identity and `#main-content` removal, not just final scrollTop.
   Local Loading retains content; independent gate/Show branches can remove it.
4. Log scrollTop per RAF temporarily to identify an active reset; inspect the
   restoration mode and whether the anchor survived. Remove diagnostic logging.
5. Add simulator mocks for every adjacent query/surface; real-backend fallthrough
   or retries invalidate the evidence.

## Validation

```bash
bun run test src/lib/chat-scroll.test.ts
bun run test src/lib/scroll-preservation.test.ts
bun run simulator --host 127.0.0.1 --port 3001
bun run test:simulator-scroll
```

Tight reproduction loop:

```bash
SCROLL_HARNESS_VIEWPORTS=desktop SCROLL_HARNESS_SCENARIOS=sidebar-open-while-streaming bun run test:simulator-scroll
```

For ChatFeed/conversation/image/sidebar/streaming/simulator-visible changes,
run the browser harness before declaring completion. Keep
`bun run test:simulator-scroll:ci` usable (override `SIMULATOR_PORT` if busy).
Automatic CI validation is paused; run locally, preserve retained workflow
coverage, and never remove scenarios without replacing their coverage.
