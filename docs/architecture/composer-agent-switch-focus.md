# Composer Focus on Sidebar Agent Switch

When the `composer_focus_on_agent_switch` feature flag is enabled (off by default), clicking a different agent in `BotSidebar` moves keyboard focus to the chat composer once the target agent's thread view is mounted.

## Behavior

- **Agent switch**: `BotSidebar` checks `!isActive(agent)` before opening the target agent, then calls `compose.focusMainInput()` after `surfaces.openMainAgent()` or `surfaces.openThread(...)`.
- **Mount-safe delivery**: `ComposeContext` queues a pending focus request if no composer return-focus callback is registered yet and delivers it as soon as `SendMessage` registers its callback on mount.
- **No focus stealing**: `SendMessage.scheduleTextareaFocusForExplicitRequest()` bails out if `document.activeElement` is another editable element, so typing in search or another input is never interrupted.
- **Same-agent click**: Re-clicking the currently active agent does not reset the draft or re-trigger composer focus.
- **Direct URL refresh**: Refreshing directly on an agent thread URL continues to focus the composer via `scheduleInitialTextareaFocus()` in `SendMessage.tsx`.
