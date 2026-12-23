# Mobile Menu Layering and Clearance

This document records the breakpoint, stacking, and layout clearance rules for mobile menus and action-sheet overlays in `ditto-app` (updated for FB-132).

## Breakpoints and Owning Components

- **Phone action sheet (`max-width: 767px`)**:
  - `src/components/chat-message/ChatMessage.tsx` opens `MessageActionSheet` (`src/components/chat-message/MessageActionSheet.tsx`, `MessageActionSheet.css`) on touch long-press.
  - `MessageActions` (`src/components/chat-message/MessageActions.tsx`) renders the message overflow control (`aria-label="More actions"`) inside the sheet on phones and inline on tablet/desktop.
- **Mobile shell, header drawers, and Mobile Home (`max-width: 1023px`, narrow overrides at `max-width: 700px` and `max-width: 360px`)**:
  - `src/components/shell/Shell.tsx` and `StudioShell.css` own `.shell-header`, `.header-context-drawer`, `.header-notifications-drawer`, and `#mobile-sidebar`.
  - `src/components/shell/MobileAgentMenu.tsx` owns the mobile chat header overflow trigger (`.mobile-agent-menu-trigger`) and its dropdown menu (`.mobile-agent-menu-content`).
  - `src/components/shell/StudioSidebar.tsx`, `Launcher.tsx`, and `Launcher.css` own the Mobile Home top bar menus (`Launcher` and compact `StudioAccount`) above `.mobile-home__search-dock`.
  - `src/components/composer/ComposerAttachMenu.tsx` owns the composer `+` menu (`.composer-action-menu`) above `.composer-shell-root`.

## Portal Layering and Nested Menu Contract

Top-drawer dialogs and `MessageActionSheet` portal into `#v2-top-drawer-root`, which establishes a stacking context at `z-index: 4000` (`src/components/shell/app.css`). Standard dropdowns default to `#toast-root` (`z-index: 50`) when `useDialogOverlayMount()` returns `undefined`.

Any modal sheet or dialog that mounts directly into `getTopDrawerPortalRoot()` must wrap its children in:

```tsx
<EnclosingDialogContext value={{ mount: getTopDrawerPortalRoot, close }}>
  {children}
</EnclosingDialogContext>
```

Without `EnclosingDialogContext`, a nested `DropdownMenuContent` (such as `More actions` inside `MessageActionSheet`) mounts in `#toast-root` behind the `z-index: 4000` sheet and backdrop, making taps appear unresponsive and hiding the menu from the dialog's accessibility scope.

`MessageActionSheet`'s `onFocusOut` guard must also avoid reclaiming focus when focus transitions to an open nested menu (`[data-slot="dropdown-menu-content"], [role="menu"], [role="dialog"]`).

## Pressed and Expanded States

- `.message-action-sheet-actions .response-actions > button` matches `.message-action-sheet-item` with `:active`, `:focus-visible`, `[aria-expanded="true"]`, and `[data-expanded]` background feedback (`var(--app-raised)`).
- Inline/tablet `More actions` buttons (`MessageActions.tsx`) provide `active:` and `data-[expanded]:` surface feedback.
- `.mobile-agent-menu-trigger` provides visible `:active`, `[aria-expanded="true"]`, and `[data-expanded]` feedback both inside the shared Live Mode glass capsule and when rendered standalone without `.header-live-mode`.

## Overlap and Clearance Rules

1. **Composer `+` menu (`ComposerAttachMenu`)**:
   - Uses `placement="top-start"` with `gutter={14}` so `.composer-action-menu` clears the outer `.composer-shell-root` container rather than overlapping its top edge.
   - `.composer-action-menu` keeps `overflow-y: auto` so menus on short or keyboard-open viewports scroll instead of clipping.
2. **Mobile Home top-bar menus (`Launcher` and compact `StudioAccount`)**:
   - Menus opened from `.is-mobile-home` carry `.is-mobile-home-menu`, capping `max-height` to `calc(100dvh - 168px - env(safe-area-inset-top, 0px) - env(safe-area-inset-bottom, 0px))` (bounded by `--kb-popper-content-available-height`) so they scroll cleanly above `.mobile-home__search-dock` even on 320x568 and keyboard-open viewports.
3. **Mobile header drawers (`.header-context-drawer` and `.header-notifications-drawer`)**:
   - `Shell.tsx` measures `.composer-shell-root` on mobile while either drawer is active and writes `--app-header-drawer-max-height` onto `.shell-header`, stopping `.header-context-drawer` 12px above a bottom-docked composer (except fullscreen or file-preview sheets).
   - `src/lib/topDrawer.ts` (`observeTopDrawerGeometry`) also observes `.composer-shell-root` and clamps `--drawer-available-height` on `#v2-top-drawer-root` 12px above a bottom-docked composer so portaled top drawers (such as `.header-notifications-drawer` / `.top-drawer-history`) stay clear of the composer on short or keyboard-open viewports.
4. **Mobile chat actions menu (`MobileAgentMenu`)**:
   - Uses `gutter={6}`, `floating-menu portal-scope mobile-agent-menu-content`, and a mobile `max-height` cap so it clears the header and stays above the composer on short viewports.

## Verification

- Unit tests: `src/components/chat-message/MessageActionSheet.test.tsx`, `src/components/shell/MobileAgentMenu.test.tsx`, `src/components/shell/Launcher.test.tsx`, `src/components/shell/Shell.test.tsx`.
- Real-browser Playwright verification: `scripts/tests/simulator-action-sheet.ts` and `scripts/tests/simulator-mobile-menus-layout.ts` across `320x568`, `360x800`, `390x844`, `390x420` (short/keyboard-open), and `768x1024`.
