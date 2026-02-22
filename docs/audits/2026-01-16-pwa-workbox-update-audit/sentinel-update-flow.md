# Sentinel's Service Worker Update Flow Audit Report

**Auditor**: Sentinel
**Specialty**: Service Worker Update Flow
**Date**: 2026-01-16
**Scope**: updateService.ts, SW registration, update lifecycle, error handling

---

## Executive Summary

The update service implementation is well-structured with comprehensive error handling, retry logic, and visibility-based update detection. However, there are several issues that could cause update failures in edge cases: the use of deprecated `onRegistered` callback, a race condition between `updateSW(true)` and `window.location.reload()`, and cleanup handlers that may not execute properly. The chunk error detection is solid but lacks automatic recovery.

**Status**: Issues Found

---

## Findings

### Critical

**[CRITICAL-1] Deprecated `onRegistered` callback - may stop working**

**File**: `/Users/peyton/code/ditto/ditto-app/src/lib/updateService.ts`
**Lines**: 225-262

```typescript
onRegistered(registration: ServiceWorkerRegistration | undefined) {
  if (!registration) {
    logger.error("Service worker registration returned undefined")
    return
  }
  // ...
}
```

The `onRegistered` callback is deprecated as of vite-plugin-pwa v0.12.8+. According to official documentation, `onRegisteredSW` should be used instead. If `onRegisteredSW` is added in the future, `onRegistered` will silently stop being called, breaking all update detection logic.

**Impact**: Critical - Future plugin updates could break periodic update checks entirely.

**Recommendation**: Replace with `onRegisteredSW(swUrl, registration)`:

```typescript
onRegisteredSW(swUrl: string, registration: ServiceWorkerRegistration | undefined) {
  if (!registration) {
    logger.error("Service worker registration returned undefined")
    return
  }
  // ... rest of logic
}
```

---

### High

**[HIGH-1] Race condition between updateSW(true) and manual reload**

**File**: `/Users/peyton/code/ditto/ditto-app/src/lib/updateService.ts`
**Lines**: 273-290

```typescript
window.__updateSW = () => {
  try {
    logger.info("Applying update")
    safeLocalStorage.setItem("force-reload-lazy", "true")
    updateSW(true) // This should reload...
    setTimeout(() => {
      logger.info("Forcing complete page reload")
      window.location.reload() // ...but we also manually reload 500ms later
    }, CONFIG.RELOAD_DELAY_MS)
  } catch (error) {
    // ...
  }
}
```

This creates a race condition. `updateSW(true)` is supposed to reload the page after activating the new service worker. If it succeeds, the setTimeout callback still exists and could attempt to reload during navigation. If `updateSW(true)` fails silently (a known issue - see GitHub issue #896), the delayed reload may happen before the new SW is fully activated.

**Impact**: High - Users may experience partial updates where the new SW is not fully active, or double reloads.

**Recommendation**: Either trust `updateSW(true)` or use a Promise-based approach with proper fallback:

```typescript
window.__updateSW = async () => {
  try {
    safeLocalStorage.setItem("force-reload-lazy", "true")
    await updateSW(true)
    // If we're still here after 1s, updateSW didn't reload
    await new Promise((resolve) => setTimeout(resolve, 1000))
    window.location.reload()
  } catch {
    window.location.reload()
  }
}
```

---

**[HIGH-2] `beforeunload` cleanup may not execute reliably**

**File**: `/Users/peyton/code/ditto/ditto-app/src/lib/updateService.ts`
**Lines**: 255-261

```typescript
window.addEventListener("beforeunload", () => {
  clearInterval(periodicCheckInterval)
  document.removeEventListener("visibilitychange", handleVisibilityChange)
})
```

The `beforeunload` event is not guaranteed to fire in all scenarios (mobile browsers, browser crashes, force close). This means:

1. Interval timers may continue running in detached contexts
2. Event listeners may accumulate if service worker is re-registered

**Impact**: High - Memory leaks and potential duplicate update checks in long-running sessions.

**Recommendation**: Use `pagehide` event which is more reliable on mobile, and also clear on service worker reinstall:

```typescript
const cleanup = () => {
  clearInterval(periodicCheckInterval)
  document.removeEventListener("visibilitychange", handleVisibilityChange)
}
window.addEventListener("pagehide", cleanup)
window.addEventListener("beforeunload", cleanup)
```

---

### Medium

**[MEDIUM-1] Visibility change can trigger excessive update checks**

**File**: `/Users/peyton/code/ditto/ditto-app/src/lib/updateService.ts`
**Lines**: 245-252

```typescript
const handleVisibilityChange = () => {
  if (document.visibilityState === "visible") {
    logger.info("Page became visible, checking for updates")
    checkForUpdatesWithRetry(registration)
  }
}
document.addEventListener("visibilitychange", handleVisibilityChange)
```

No throttling or debouncing is applied. If a user rapidly switches tabs, each visibility change triggers an update check. Combined with the 5-minute periodic check, this could hammer the server.

**Impact**: Medium - Excessive network requests, potential rate limiting issues.

**Recommendation**: Add a minimum interval between visibility-triggered checks:

```typescript
let lastVisibilityCheck = 0
const handleVisibilityChange = () => {
  if (document.visibilityState === "visible") {
    const now = Date.now()
    if (now - lastVisibilityCheck < CONFIG.VISIBILITY_CHECK_INTERVAL_MS) return
    lastVisibilityCheck = now
    checkForUpdatesWithRetry(registration)
  }
}
```

---

**[MEDIUM-2] Cache clearing is asynchronous and may race with reload**

**File**: `/Users/peyton/code/ditto/ditto-app/src/lib/updateService.ts`
**Lines**: 186-204

```typescript
if ("caches" in window) {
  caches.keys().then((cacheNames) => {
    cacheNames.forEach((cacheName) => {
      if (cacheName.includes("vite") || cacheName.includes("workbox")) {
        logger.info(`Clearing cache: ${cacheName}`)
        caches.delete(cacheName) // Async, no await
      }
    })
  })
}
safeLocalStorage.setItem("force-reload-lazy", "true") // Runs immediately
```

The cache deletion is fire-and-forget. If the page reloads before caches are fully cleared, stale chunks may still be served from cache.

**Impact**: Medium - Users may still see stale content after update in some scenarios.

**Recommendation**: Await cache clearing or defer the reload flag:

```typescript
if ("caches" in window) {
  try {
    const cacheNames = await caches.keys()
    await Promise.all(
      cacheNames
        .filter((name) => name.includes("vite") || name.includes("workbox"))
        .map((name) => caches.delete(name))
    )
  } catch (err) {
    logger.error("Failed to clear cache", err)
  }
}
```

---

**[MEDIUM-3] Online/offline handler race condition protection is incomplete**

**File**: `/Users/peyton/code/ditto/ditto-app/src/lib/updateService.ts`
**Lines**: 300-322

```typescript
let isOnlineCheckInProgress = false

const handleOnline = () => {
  if (isOnlineCheckInProgress || !registration) {
    return
  }
  isOnlineCheckInProgress = true
  checkForUpdatesWithRetry(registration, () => {
    isOnlineCheckInProgress = false // Only reset on error callback
  })
  setTimeout(() => {
    isOnlineCheckInProgress = false // Also reset after 30s
  }, 30000)
}
```

The `isOnlineCheckInProgress` flag is never reset on success within `checkForUpdatesWithRetry`. The 30-second timeout may be too long or too short depending on retry backoff state.

**Impact**: Medium - Subsequent online events may be blocked unnecessarily, or multiple checks may still occur.

---

### Low

**[LOW-1] Version comparison returns 0 for invalid versions instead of indicating error**

**File**: `/Users/peyton/code/ditto/ditto-app/src/lib/updateService.ts`
**Lines**: 24-29

```typescript
const compareVersions = (v1: string, v2: string): number => {
  if (!validateVersion(v1) || !validateVersion(v2)) {
    logger.warn("Invalid version format:", { v1, v2 })
    return 0 // Treat as equal if validation fails
  }
  // ...
}
```

Returning 0 (equal) for invalid versions could suppress update detection if the version format ever changes.

**Impact**: Low - Unlikely but could mask update availability.

---

**[LOW-2] Test mock for registerSW doesn't match actual API**

**File**: `/Users/peyton/code/ditto/ditto-app/src/test-setup.ts`
**Lines**: 30-37

```typescript
vi.mock("virtual:pwa-register", () => ({
  registerSW: vi.fn(() => ({
    onNeedRefresh: vi.fn(),
    onOfflineReady: vi.fn(),
    onRegistered: vi.fn(),
    onRegisterError: vi.fn(),
  })),
}))
```

The mock returns an object with callbacks, but `registerSW` actually returns the `updateSW` function directly, not an object. This could cause tests to pass incorrectly.

**Impact**: Low - Tests may not catch regressions in update service.

---

### Info

**[INFO-1] Deferred initialization is well-implemented**

**File**: `/Users/peyton/code/ditto/ditto-app/src/App.tsx`
**Lines**: 45-52

```typescript
if (typeof window !== "undefined") {
  const deferInit = window.requestIdleCallback || ((cb) => setTimeout(cb, 1000))
  deferInit(() => {
    initUpdateService()
  })
}
```

Good practice: Service worker registration is deferred to avoid competing with Firebase auth IndexedDB access. The comment explains the rationale well.

---

**[INFO-2] Workbox configuration is comprehensive**

**File**: `/Users/peyton/code/ditto/ditto-app/vite.config.ts`
**Lines**: 84-150

- `cleanupOutdatedCaches: true` - Good for preventing stale cache buildup
- `clientsClaim: true` - New SW takes control immediately
- `navigateFallback: "/index.html"` - Proper SPA configuration
- `navigateFallbackDenylist: [/^\/api/]` - Correctly excludes API routes
- Runtime caching strategies are appropriate (StaleWhileRevalidate for assets, CacheFirst for fonts)

---

**[INFO-3] Lazy load error detection patterns are comprehensive**

**File**: `/Users/peyton/code/ditto/ditto-app/src/lib/updateService.ts`
**Lines**: 345-357

```typescript
const chunkErrorPatterns = [
  "Loading chunk",
  "Failed to fetch dynamically imported module",
  "Unexpected token",
  "Failed to import",
  "Failed to fetch",
  "ChunkLoadError",
]
```

Good coverage of common chunk loading error messages across different browsers and bundlers.

---

## Positive Observations

- Comprehensive retry logic with exponential backoff and configurable limits
- Safe localStorage access wrapper prevents crashes in private browsing mode
- Custom events (`UPDATE_READY`, `UPDATE_ERROR`) provide clean separation between detection and UI
- Type-safe state management with explicit `UpdateServiceState` interface
- Chunk error detection covers multiple error message patterns
- `force-reload-lazy` flag ensures lazy components get fresh chunks after update
- UpdateNotification component properly cleans up event listeners via `onCleanup`
- HomeScreen properly handles the post-update flow with viewport recalculation
- Workbox configuration includes sensible cache expiration limits

---

## Recommendations

1. [ ] **CRITICAL**: Replace `onRegistered` with `onRegisteredSW` to use the non-deprecated API
2. [ ] **HIGH**: Fix the race condition in `__updateSW` by removing the redundant setTimeout or making it conditional
3. [ ] **HIGH**: Add `pagehide` event listener for more reliable cleanup on mobile
4. [ ] **MEDIUM**: Add throttling to visibility change update checks (e.g., minimum 30 seconds between checks)
5. [ ] **MEDIUM**: Await cache clearing before setting the reload flag
6. [ ] **MEDIUM**: Fix the online handler race condition by properly resetting the flag on success
7. [ ] **LOW**: Update test mock to return a function as `registerSW` actually does
8. [ ] **LOW**: Consider throwing or returning a distinct value for invalid version comparisons

---

_Report by Sentinel - Standing guard over your update lifecycle_
