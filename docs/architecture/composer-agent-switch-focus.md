# Composer Focus on Sidebar Agent Click

Clicking an agent in the sidebar, or in the collapsed rail, puts the caret in the chat composer so the person can type right away. This includes the agent that is already open.

## Behavior

- **Mouse and trackpad only**: `clickMovesFocusToComposer()` decides from the click. Enter, Space and screen readers keep their place in the list. Touch screens are left alone because focus would open the keyboard over the chat.
- **Mount-safe delivery**: `openBot` calls `compose.focusMainInput()` after it opens the thread. `ComposeContext` queues the request if no composer return-focus callback is registered yet and delivers it when `SendMessage` registers one on mount.
- **No focus stealing**: `SendMessage.scheduleTextareaFocusForExplicitRequest()` bails out if `document.activeElement` is another editable element, so typing in search or another input is never interrupted.
- **Drafts**: Clicking the open agent never resets its draft.
- **Direct URL refresh**: Refreshing directly on an agent thread URL continues to focus the composer via `scheduleInitialTextareaFocus()` in `SendMessage.tsx`.
