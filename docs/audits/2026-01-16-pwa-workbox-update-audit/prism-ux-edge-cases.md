# Prism's UX & Edge Cases Audit Report

**Auditor**: Prism
**Specialty**: UX & Edge Cases
**Date**: 2026-01-16
**Scope**: Update UX, offline behavior, error recovery, edge cases

---

## Executive Summary

The update system provides a reasonable user experience with prompt-based updates, "What's New" modals, and chunk error detection. However, there are several accessibility gaps in the UpdateNotification component, the "Later" dismiss behavior leaves users in an ambiguous state with no re-prompt mechanism, and iOS Safari PWA has known quirks that may not be fully handled.

**Status**: Issues Found

---

## Findings

### Critical

None

### High

#### H1: UpdateNotification Lacks Accessibility Attributes

**File**: `/Users/peyton/code/ditto/ditto-app/src/components/UpdateNotification.tsx`

**Issue**: The notification component has zero ARIA attributes, no `role`, no `aria-live` announcements, and no keyboard focus management.

```tsx
// Lines 97-126 - No accessibility attributes present
<div
  class={cn(
    "fixed z-150 rounded-lg shadow-lg transition-all",
    updateState().status === "outdated"
      ? "inset-x-0 bg-background/95 backdrop-blur-md"
      : "bottom-4 right-4 bg-background"
  )}
  style={{ ... }}
>
  <div class="flex items-center justify-between px-4 py-3 space-x-4">
    <div class="text-xl">
      {updateState().status === "outdated" ? "emoji" : "emoji"}
    </div>
    ...
  </div>
</div>
```

**Impact**: Screen reader users will not be notified of available updates. The notification appears visually but has no programmatic announcement.

**Recommendations**:

- Add `role="alertdialog"` or `role="alert"` to the container
- Add `aria-live="polite"` (or `assertive` for critical updates)
- Add `aria-label` describing the notification purpose
- Focus the "Update Now" button when notification appears
- Add `aria-describedby` linking to the message text

#### H2: "Later" Dismiss Has No Re-prompt Mechanism

**File**: `/Users/peyton/code/ditto/ditto-app/src/components/UpdateNotification.tsx`

**Issue**: When users click "Later", the notification is dismissed by setting `visible` to false (line 72), but there's no mechanism to re-show it. Users may forget about the update entirely.

```tsx
// Lines 70-73
const handleDismiss = () => {
  setVisible(false)
}
```

The update state still exists (`needsRefresh: true`), but:

1. There's no snooze timer to re-show the notification
2. There's no indicator in the UI that an update is pending
3. The next opportunity is page visibility change or periodic 5-minute check (which triggers a new SW check, not a re-show of existing notification)

**Impact**: Users may indefinitely defer critical updates, potentially leading to chunk loading errors later as cached assets become stale.

**Recommendations**:

- Add a subtle persistent indicator (badge on settings icon) when update is available but dismissed
- Implement a snooze mechanism (re-show after 1 hour or on next session)
- Store dismiss timestamp and re-prompt after reasonable interval

### Medium

#### M1: Potential Race Condition in What's New Modal Display

**File**: `/Users/peyton/code/ditto/ditto-app/src/hooks/useWhatsNew.tsx` and `/Users/peyton/code/ditto/ditto-app/src/components/HomeScreen.tsx`

**Issue**: Both files have logic to show the What's New modal after an update, creating potential double-trigger scenarios.

In `useWhatsNew.tsx` (lines 83-98):

```tsx
createEffect(() => {
  const updateState = getUpdateState()
  if (!updateState.justUpdated) return

  const timer = setTimeout(async () => {
    if (await shouldShowForVersion(updateState.currentVersion)) {
      openWhatsNewModal()
    }
  }, 1500)
})
```

In `HomeScreen.tsx` (lines 69-103):

```tsx
createEffect(() => {
  const forceReloadLazy = localStorage.getItem("force-reload-lazy") === "true"
  if (forceReloadLazy) {
    // ... viewport recalculation ...
    const storedVersionToShow = localStorage.getItem("show-whats-new-version")
    if (storedVersionToShow) {
      openWhatsNew(storedVersionToShow)
    }
  }
})
```

**Impact**: Under certain timing conditions, both paths could attempt to open the modal, though the dismissed version tracking likely prevents duplicate displays.

**Recommendations**:

- Consolidate update-triggered What's New logic to a single location
- Add explicit mutex/flag to prevent concurrent modal open attempts

#### M2: localStorage Operations Not Wrapped in Try-Catch in UpdateNotification

**File**: `/Users/peyton/code/ditto/ditto-app/src/components/UpdateNotification.tsx`

**Issue**: Line 62-65 uses raw `localStorage.setItem` without error handling:

```tsx
// Lines 61-66
if (currentState.currentVersion) {
  localStorage.setItem("show-whats-new-version", currentState.currentVersion)
}
```

Meanwhile, `updateService.ts` has a proper `safeLocalStorage` helper (lines 108-124) that wraps operations in try-catch.

**Impact**: In Safari private browsing or when storage quota is exceeded, this could throw and prevent the update from being applied.

**Recommendations**:

- Use the existing `safeLocalStorage` helper from updateService
- Or wrap in try-catch with fallback behavior

#### M3: iOS Safari PWA Service Worker Limitations Not Addressed

**File**: `/Users/peyton/code/ditto/ditto-app/vite.config.ts` and `/Users/peyton/code/ditto/ditto-app/src/lib/updateService.ts`

**Issue**: iOS Safari has known limitations with service worker updates:

1. iOS requires the app to be fully closed and reopened (not just backgrounded) for SW updates to activate
2. `clients.claim()` (configured in workbox at line 87) may not work as expected on iOS
3. The `skipWaiting` behavior differs on iOS

The current configuration uses `clientsClaim: true` (line 87) but there's no iOS-specific handling or user guidance.

**Impact**: iOS PWA users may experience delayed updates or need to force-quit the app, but are not informed of this behavior.

**Recommendations**:

- Add iOS-specific messaging in the update notification explaining the need to close and reopen the app
- Consider using platform detection to provide different update instructions
- Document this limitation for users

#### M4: Chunk Error Detection May Be Too Broad

**File**: `/Users/peyton/code/ditto/ditto-app/src/lib/updateService.ts`

**Issue**: The chunk error patterns (lines 345-357) include generic patterns that could catch non-update-related errors:

```tsx
const chunkErrorPatterns = [
  "Loading chunk",
  "Failed to fetch dynamically imported module",
  "Unexpected token",
  "Failed to import",
  "Failed to fetch", // Very broad
  "ChunkLoadError",
]
```

`"Failed to fetch"` and `"Unexpected token"` could be triggered by:

- Network failures unrelated to version mismatch
- CORS issues
- Server errors
- Ad blockers interfering with scripts

**Impact**: Users might be prompted to update when the real issue is network connectivity, leading to confusion and unnecessary reloads.

**Recommendations**:

- Narrow the error patterns to be more specific
- Add additional checks (e.g., verify if the request was for a hashed asset)
- Consider distinguishing between "outdated" and "network error" states

### Low

#### L1: No Loading State During Update Application

**File**: `/Users/peyton/code/ditto/ditto-app/src/lib/updateService.ts`

**Issue**: When `applyUpdate()` is called (lines 386-403), there's a 500ms delay before reload, but no visual feedback is provided.

```tsx
// Lines 279-284 in window.__updateSW
updateSW(true)
// Force a complete reload after a short delay
setTimeout(() => {
  window.location.reload()
}, CONFIG.RELOAD_DELAY_MS)
```

**Impact**: Users may think the button didn't work and click again, or be confused by the brief pause before reload.

**Recommendations**:

- Add loading spinner or "Updating..." text to the button
- Disable the button during the update process
- Consider showing a full-screen overlay during update

#### L2: Hardcoded `sendMessageHeight` Estimation

**File**: `/Users/peyton/code/ditto/ditto-app/src/components/UpdateNotification.tsx`

**Issue**: The bottom offset uses a hardcoded estimate (line 90):

```tsx
const sendMessageHeight = 100 // Approximate height of SendMessage component
```

**Impact**: If SendMessage grows (e.g., with attachments, multi-line input), the update notification might overlap. This is especially problematic on smaller mobile screens.

**Recommendations**:

- Dynamically measure SendMessage height using a ref or ResizeObserver
- Or position the notification above the input area using CSS (e.g., `bottom: 0` with margin-bottom matching SendMessage)

#### L3: Emojis Used for Status Icons

**File**: `/Users/peyton/code/ditto/ditto-app/src/components/UpdateNotification.tsx`

**Issue**: Lines 112-113 use emoji characters for status indication:

```tsx
<div class="text-xl">
  {updateState().status === "outdated" ? "warning emoji" : "refresh emoji"}
</div>
```

**Impact**: Emoji rendering varies across platforms and may not convey meaning to screen reader users. Some users may have emoji rendering issues or the emojis may appear differently than intended.

**Recommendations**:

- Use Lucide icons (consistent with rest of app) with proper `aria-hidden` and accompanying text
- If keeping emojis, add `aria-label` to provide text alternative

### Info

#### I1: Good Use of Exponential Backoff for Retry Logic

**File**: `/Users/peyton/code/ditto/ditto-app/src/lib/updateService.ts`

The retry mechanism (lines 77-105) implements proper exponential backoff:

```tsx
const getNextRetryDelay = (): number => {
  const delay = Math.min(retryState.currentDelay, CONFIG.MAX_RETRY_DELAY_MS)
  retryState.currentDelay = Math.min(
    retryState.currentDelay * CONFIG.RETRY_BACKOFF_MULTIPLIER,
    CONFIG.MAX_RETRY_DELAY_MS
  )
  return delay
}
```

This prevents hammering the server during outages.

#### I2: registerType: "prompt" Is User-Friendly

**File**: `/Users/peyton/code/ditto/ditto-app/vite.config.ts`

Line 27 uses `registerType: "prompt"` instead of `autoUpdate`, which is the right choice for an app where users might be in the middle of composing messages.

#### I3: Deferred Service Worker Registration Is Smart

**File**: `/Users/peyton/code/ditto/ditto-app/src/App.tsx`

Lines 42-52 defer SW registration using `requestIdleCallback` to avoid blocking Firebase auth. This is documented with helpful comments explaining why.

---

## Positive Observations

- The Button component has good focus-visible styling (`focus-visible:border-ring focus-visible:ring-ring/50 focus-visible:ring-[3px]`)
- Safe localStorage wrapper exists in updateService.ts with proper error handling
- Platform detection is comprehensive and cached for performance
- Viewport recalculation after PWA update (HomeScreen.tsx lines 76-87) handles mobile layout quirks
- RouterErrorBoundary provides a polished error recovery experience with report functionality
- The `safeAreaBottom` handling accounts for iOS notch and Android navigation bar

---

## Recommendations

1. [ ] **High Priority**: Add ARIA attributes to UpdateNotification (`role="alertdialog"`, `aria-live`, focus management)
2. [ ] **High Priority**: Implement re-prompt mechanism for dismissed updates (snooze timer or persistent indicator)
3. [ ] **Medium Priority**: Use `safeLocalStorage` helper in UpdateNotification for consistency
4. [ ] **Medium Priority**: Add iOS-specific guidance about force-quitting for SW updates
5. [ ] **Medium Priority**: Narrow chunk error detection patterns to reduce false positives
6. [ ] **Low Priority**: Add loading feedback when update is being applied
7. [ ] **Low Priority**: Replace emojis with Lucide icons for consistency and accessibility
8. [ ] **Low Priority**: Consider dynamic measurement for SendMessage height offset

---

_Report by Prism - Revealing the hidden facets of user experience_
