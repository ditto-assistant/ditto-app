# Ditto Desktop Hidden-View Lag Audit

Date: 2026-12-13
Repository: `ditto-assistant/ditto-app` (Ditto Desktop lives in `desktop/` for the Electron shell and `src/` for the SolidJS renderer; `ditto-assistant/ditto-desktop` is deprecated and archived per its `README.md`, tracking `DITTO-1606`).

## Executive Summary

1. **Top-level non-chat surfaces unmount cleanly** when hidden. `ChatFeed.tsx` switches between `FilesSurface`, `StudioEntrySurface`, `FriendsSurface`, `TemporaryChatSurface`, `AccountSurface` / `SettingsSurface`, `CodeSurface`, `AgentTasksSurface`, `MemoriesSurface`, `GroupChatSurface`, and `ConnectorChatSurface` inside a SolidJS `<Switch>` (`src/components/ChatFeed.tsx:2394-2560`). For example, switching from Code back to Chat unmounts `CodeSurface`.
2. **However, `ChatFeed` itself never unmounts.** `HomeScreen.tsx` keeps `<ChatFeed>` mounted at `src/components/HomeScreen.tsx:307-404` across every non-chat surface (`agent-tasks`/Code, `files`, `memories`, `settings`, `friends`, `studio`, `temporary`, `archived`).
3. **Single largest verified hidden-view cause:** While a non-chat view such as Code is active, `ChatFeed` continues running its chat-specific reactive projections (`displayMessages` at `src/components/ChatFeed.tsx:1625`, `collectedAttentionCards` at `src/components/ChatFeed.tsx:1831-1967`, and `JSON.stringify`/`JSON.parse` answer registration at `src/components/ChatFeed.tsx:1979-1992`) plus its chat queue REST query (`src/components/ChatFeed.tsx:963-982`) on every background chat/streaming update.
4. **Flagged fix shipped (off by default):** Added `FLAG_DEFER_HIDDEN_CHAT_FEED` (`defer_hidden_chat_feed`, off by default) in `src/api/features.ts` and `shouldDeferHiddenChatWork()` in `src/lib/chat/hiddenChatFeedGate.ts`, gating `displayMessages`, `collectedAttentionCards`, and the `chatQueue` query in `src/components/ChatFeed.tsx` when a non-chat surface is active.

## 1. Top-Level View Structure

| Top-level view                                      | Entry component                                                                                                                                                                                                     | Mount / unmount behavior                                                         | Subscriptions / timers while hidden                                                                                                                                                                                                                 |
| --------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Chat (`chat`, `new-chat`)                           | `HomeScreen` -> `Shell` -> `ChatFeed` (`src/components/HomeScreen.tsx:307`)                                                                                                                                         | **Stays mounted** across all other surfaces                                      | `useConversationHistory`, `useThreads`, `displayMessages`, `collectedAttentionCards`, `chatQueue` query, `CodeThreadStatusBar`, `useRemoteSession`                                                                                                  |
| Code (`agent-tasks`, `agentTasksView() === "code"`) | `CodeSurface` (`src/components/ChatFeed.tsx:2478`) + `CodeSidebarPanel` (`src/components/shell/StudioSidebar.tsx:357`)                                                                                              | **Unmounts** when switching away via `<Switch>` and `<Show when={codeActive()}>` | None after unmount; while mounted, `CodeSidebarPanel` runs a 60s `setInterval` (`CodeSidebarPanel.tsx:143`) and `CodeTaskBar` runs an 8s `setInterval` (`CodeTaskBar.tsx:199`)                                                                      |
| Files (`files`)                                     | `FilesSurface` (`src/components/ChatFeed.tsx:2416`), backed by `FilesDirectoryProvider` (`src/components/HomeScreen.tsx:275`)                                                                                       | `FilesSurface` **unmounts**, `FilesDirectoryProvider` **stays mounted**          | `FilesDirectoryProvider` already gates its queries (`useChatAgents`, `useHippiusStorage`, `useRecentArtifactsInfinite`, `useLibraryItems`, `useRecentProjects`) with `enabled: directoryActive` (`src/components/files/FilesDirectory.tsx:429-536`) |
| Memories (`memories`)                               | `MemoriesSurface` (`src/components/ChatFeed.tsx:2485`)                                                                                                                                                              | **Unmounts** via `<Switch>`                                                      | None after unmount                                                                                                                                                                                                                                  |
| Settings (`settings`)                               | `AccountSurface` / `SettingsSurface` (`src/components/ChatFeed.tsx:2444`)                                                                                                                                           | **Unmounts** via `<Switch>`                                                      | None after unmount                                                                                                                                                                                                                                  |
| Friends / Studio / Temporary / Archived             | `FriendsSurface`, `StudioEntrySurface`, `TemporaryChatSurface`, `ArchivedTabContent` (`src/components/ChatFeed.tsx:2420-2470`)                                                                                      | **Unmount** via `<Switch>`                                                       | None after unmount                                                                                                                                                                                                                                  |
| Desktop background controllers                      | `FullApp.tsx:805-900` (`DesktopComputerController`, `DesktopMusicController`, `DesktopObsidianController`, `DesktopChannelRelayController`, `DesktopComputerRelayController`, `DesktopSecurityKeyController`, etc.) | **Always mounted** at app root when Electron bridge capabilities exist           | Independent `setInterval` timers (30s reconnect/heartbeat loops, 25m token refresh)                                                                                                                                                                 |

## 2. Repeatable Measurement Harness and Baseline Numbers

Harness: `scripts/tests/simulator-hidden-views-audit.ts` (headless Chromium at `1440x900` against `bun run build:simulator` + `vite preview`, using `PerformanceObserver` for `longtask` >= 50 ms, `MutationObserver`, and CDP `Performance.getMetrics`).

### Baseline Simulator Measurements (Flag OFF, 2026-12-13T19:14:15Z)

| View             | Switch time (ms) | Long tasks >= 50 ms (switch) | Max long task (ms) | Long tasks >= 50 ms (idle 2.5s) | DOM mutations (idle) | Style recalcs / Layouts (idle) | JS Heap Used (MB) | DOM Nodes | JS Event Listeners | Mounted `[data-main-surface]` |
| ---------------- | ---------------: | ---------------------------: | -----------------: | ------------------------------: | -------------------: | -----------------------------: | ----------------: | --------: | -----------------: | ----------------------------- |
| Chat (initial)   |              502 |                            0 |                  0 |                               0 |                    6 |                          6 / 6 |              40.3 |      6134 |                584 | (chat default)                |
| Code             |              497 |                            0 |                  0 |                               0 |                    6 |                          2 / 0 |              51.8 |      6925 |                646 | `code(display:grid)`          |
| Chat (from Code) |              863 |                            1 |                 99 |                               0 |                    9 |                      151 / 148 |              62.6 |      8666 |                798 | (chat default)                |
| Settings         |             1645 |                            3 |                 71 |                               0 |                    9 |                          3 / 0 |              48.4 |      8586 |                476 | `account(display:flex)`       |
| Chat (return)    |              790 |                            1 |                 58 |                               0 |                    9 |                          3 / 0 |              63.6 |     10011 |                614 | `settings(display:flex)`      |

### Before vs After: Hidden ChatFeed Work During Streaming Updates on Code Tab

Measured by `src/lib/chat/hiddenChatFeedGate.test.ts` (200 simulated streaming updates on a 100-message thread while `mainSurface() === "agent-tasks"` / Code):

| Metric                                        | Before (flag OFF, default) | After (flag `defer_hidden_chat_feed` ON) |
| --------------------------------------------- | -------------------------: | ---------------------------------------: |
| `displayMessages` recomputations while hidden |                        201 |                                        0 |
| `collectedAttentionCards` scans while hidden  |                        201 |                                        0 |
| `chatQueue` REST query enabled while hidden   |                        Yes |                                       No |

With the feature flag OFF (default), simulator behavior remains unchanged (verified by rebuilding the simulator and re-running `scripts/tests/simulator-hidden-views-audit.ts`).

## 3. Ranked Causes by Evidence

1. **Always-mounted `ChatFeed` reactive projections and queue query while hidden (Fixed behind `defer_hidden_chat_feed`)**
   - **Location:** `src/components/ChatFeed.tsx:963-982` (`chatQueue` query), `src/components/ChatFeed.tsx:1625-1627` (`displayMessages`), `src/components/ChatFeed.tsx:1831-1992` (`collectedAttentionCards` + `JSON.stringify`/`JSON.parse` effect).
   - **Measured cost:** 201 hidden recomputations and 201 full message-list attention scans across 200 streaming updates on a 100-message thread while Code is active, plus an active `chatQueue` query observer.
   - **Fix:** Gate `displayMessages`, `collectedAttentionCards`, and `chatQueue` `enabled` with `shouldDeferHiddenChatWork(mainSurface(), deferHiddenChatFeed())` behind `FLAG_DEFER_HIDDEN_CHAT_FEED` (off by default).
2. **Route-switch long tasks and post-switch layout churn on Chat <-> Code and Settings transitions**
   - **Location:** `src/components/ChatFeed.tsx:2394-2560`, `src/components/shell/Shell.tsx:1352-1436`.
   - **Measured cost:** Switching from Code back to Chat produced a 99 ms long task plus 151 style recalculations and 148 layouts during the 2.5s settle window; opening Settings produced 3 long tasks (max 71 ms).
   - **Proposed fix:** Defer non-critical post-mount work (such as scroll-anchor re-measurement and secondary sidebar queries) across animation frames using `createDeferredOpen` or `requestIdleCallback`.
3. **Heap and DOM node growth across view switches**
   - **Location:** `src/components/HomeScreen.tsx:275-410` and surface-level query/DOM retention.
   - **Measured cost:** JS heap grew from 40.3 MB (Chat initial) to 51.8 MB (Code), 62.6 MB (Chat from Code), and 63.6 MB (return), while DOM nodes grew from 6134 to 10011.
   - **Proposed fix:** Audit detached DOM references and query cache retention limits across surface switches.
4. **Chat-only hooks mounted above `<Switch>` in `HomeScreen.tsx`**
   - **Location:** `src/components/HomeScreen.tsx:104` (`useRemoteSession`), `src/components/HomeScreen.tsx:280-282` (`CodeThreadStatusBar`).
   - **Measured cost:** Stay mounted and subscribed to active thread state even when `mainSurface()` is `files`, `memories`, or `settings`.
   - **Proposed fix:** Gate `CodeThreadStatusBar` and `remoteTarget` on `isChatSurfaceActive(mainSurface())`.
5. **12 desktop background controllers with independent `setInterval` loops at app root**
   - **Location:** `src/FullApp.tsx:805-900` (`src/desktop/Desktop*Controller.tsx`).
   - **Measured cost:** Multiple 30s timers wake the renderer independently even when idle.
   - **Proposed fix:** Coalesce desktop relay/status heartbeats into a single shared scheduler or pause non-essential UI polling when `document.visibilityState === "hidden"`.

## 4. Mac GUI Check and Unverified Scope

- **Mac GUI check:** Not run. No online Mac computer was available in `list_computers` (no computer-control tool or online Mac mini was reachable in this session). Per instructions, no offline Mac was woken and the audit was completed using the simulator and codebase.
- **Unverified scope:**
  - Live Electron desktop binary CPU/GPU compositing and native IPC overhead on macOS (measured in headless Chromium simulator instead).
  - Full-repo `tsgo -p .` typecheck OOMed (exit 137) on the 8 GB Boat `default` builder; Vitest (`src/lib/chat/hiddenChatFeedGate.test.ts`), `oxlint` on all touched files (0 errors, 0 warnings), and `bun run build:simulator` all passed.
  - Real production backend rollout of `defer_hidden_chat_feed` (flag ships off by default).
