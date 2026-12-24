# Mobile Cloud Browser (`mobile_cloud_browser`)

`MobileCloudBrowser` (`src/components/MobileCloudBrowser.tsx`) provides a mobile-first experience for Ditto's cloud browser (`computer_browser`) inside `BrowserSurface` (`src/components/BrowserSurface.tsx`).

## Feature Flag

- Key: `FLAG_MOBILE_CLOUD_BROWSER` (`"mobile_cloud_browser"`) in `src/api/features.ts`
- Default state: **OFF** globally, fails closed while unresolved via `useFeature(FLAG_MOBILE_CLOUD_BROWSER)`.
- Activation condition: `mobileCloudBrowserEnabled() && isCompactViewport() && !localComputer()`.
- When the flag is OFF, or on desktop viewports (`>= 768px`), or when viewing a local Mac (`LocalComputerLiveView`), `BrowserSurface` renders its unchanged floating window.

## Mobile Experience

When active and not minimized, `BrowserSurface` expands into a safe-area-aware full-screen sheet hosting `MobileCloudBrowser`:

1. **Navigation and Mode Header**:
   - Tappable page title / host pill that opens an inline URL bar (`action: "open"`).
   - One-tap **Back**, **Forward**, and **Reload** controls (`POST /api/v5/browser/sessions/current/action`).
   - Collapsible tab pill when multiple Chromium tabs are open.
   - Two-way mode switcher between **Reader** (default) and **Live View**.
2. **Reader and Tap-to-Act View**:
   - Separates **Page text** (readable typography, scroll controls, `Load more text` pagination, and a compact Quick Actions rail) from **Controls (N)** (full-height searchable tap-to-act element chips) so page text and controls never compete for screen space.
   - Tapping a reversible button or link chip runs immediately and refreshes the snapshot.
   - Tapping a text input chip targets the docked Type Bar. Password and OTP/2FA fields are marked `isSensitive`, masked as `type="password"`, cleared immediately on send, never displayed in plain text, and offer a one-tap **Use Live View** switch.
   - Tapping a `<select>` chip reveals one-tap option chips inline.
3. **Approval-Gated Consequential Actions**:
   - Any action that submits a form, sends, pays, purchases, posts, or deletes returns `status: "awaiting_confirmation"` from the backend with a single-use `confirmationToken`.
   - `MobileCloudBrowser` renders an inline confirmation sheet showing the action and target label with explicit **Confirm** and **Cancel** buttons. Nothing executes until confirmed.
4. **Sized and Zoomable Live Stream**:
   - Keeps the single-use-ticket live view `<iframe>` mounted across Reader <-> Live View mode switches and minimize/restore cycles.
   - Passes `mobile=1` to the desktop stream URL so the embedded viewer enables native pinch-to-zoom (`100%` to `300%`) and drag-pan with accurate tap coordinates, synchronized with the mobile Zoom/Pan toolbar via `ditto-desktop-control` / `ditto-desktop-zoom` `postMessage` events.
   - Retains the existing user-initiated `Paste` and `Copy` clipboard bridge without rendering or logging clipboard contents.
5. **Compact Type Bar and One-Tap Takeover Handoff**:
   - Collapsible bottom Type Bar with quick keys (`Enter`, `Tab`, `Esc`, `Backspace`, `PgUp`, `PgDn`) and a native text input.
   - Prominent thumb-reachable **Hand back to Ditto** footer button that checkpoints the session via `suspendBrowserSession` and returns control to Ditto.

## Tests

- `src/components/MobileCloudBrowser.test.tsx`: covers mobile layout gating (flag off vs on, desktop vs compact viewport), Reader vs Controls separation, one-tap Back/Forward/Reload/URL navigation, reversible tap-to-act, consequential action confirmation (confirm and cancel), protected password input handling, Live View zoom/pan `postMessage` bridge and iframe preservation, and one-tap takeover handoff.
- `src/components/BrowserSurface.test.tsx`: verifies all existing desktop, minimized mobile keyboard, clipboard, tab, and local-computer behaviors stay intact.
