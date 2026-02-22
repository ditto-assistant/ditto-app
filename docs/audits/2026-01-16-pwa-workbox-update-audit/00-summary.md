# Audit Summary: PWA/Workbox/Update Setup

**Lead Auditor**: Claude (Coordinator)
**Date**: 2026-01-16
**Audit Type**: Configuration, Implementation, UX Review
**Scope**: vite-plugin-pwa configuration, service worker update lifecycle, user experience

---

## Audit Team

| Auditor     | Specialty                    | Status          | Findings                            |
| ----------- | ---------------------------- | --------------- | ----------------------------------- |
| 🔦 Beacon   | PWA Configuration & Manifest | 🚨 Critical     | 1 critical, 1 high, 3 medium, 2 low |
| 🛡️ Sentinel | Service Worker Update Flow   | ⚠️ Issues Found | 1 critical, 2 high, 3 medium, 2 low |
| 🔮 Prism    | UX & Edge Cases              | ⚠️ Issues Found | 0 critical, 2 high, 4 medium, 3 low |

---

## Executive Summary

The PWA implementation is well-architected with comprehensive update handling, exponential backoff retry logic, and thoughtful user experience considerations. However, **two critical issues** require immediate attention:

1. **Missing manifest icon file** (`icons/square/ditto-icon-square.png`) will cause PWA installation failures
2. **Deprecated `onRegistered` callback** will break update detection when vite-plugin-pwa is updated

Additional high-priority concerns include a race condition in the update reload flow, unreliable cleanup on mobile browsers, and accessibility gaps in the UpdateNotification component.

**Overall Status**: 🚨 **Critical Issues Found**

---

## Finding Summary

| Severity    | Count | Primary Source                                                    |
| ----------- | ----- | ----------------------------------------------------------------- |
| 🔴 Critical | 2     | Beacon (icon), Sentinel (deprecated API)                          |
| 🟠 High     | 5     | Sentinel (race conditions, cleanup), Prism (a11y), Beacon (theme) |
| 🟡 Medium   | 10    | All auditors                                                      |
| 🟢 Low      | 7     | All auditors                                                      |
| ⚪ Info     | 7     | All auditors                                                      |

---

## Critical & High Priority Items

### From Beacon (PWA Configuration)

1. **🔴 CRITICAL: Missing icon file** - `icons/square/ditto-icon-square.png` referenced in manifest doesn't exist. Located at `public/assets/originals/ditto-icon-square.png` instead.
   - **Fix**: Copy to `public/icons/square/ditto-icon-square.png`

2. **🟠 HIGH: Theme color mismatch** - index.html has `#000000`, manifest has `#121212`
   - **Fix**: Align to `#121212` in both

### From Sentinel (Update Flow)

1. **🔴 CRITICAL: Deprecated `onRegistered` callback** - Will stop working in future vite-plugin-pwa versions
   - **Location**: `src/lib/updateService.ts:225-262`
   - **Fix**: Migrate to `onRegisteredSW(swUrl, registration)`

2. **🟠 HIGH: Race condition in update reload** - `updateSW(true)` and manual `setTimeout` reload at 500ms create competing reload paths
   - **Location**: `src/lib/updateService.ts:273-290`
   - **Fix**: Remove redundant setTimeout or make conditional

3. **🟠 HIGH: Unreliable `beforeunload` cleanup** - May not fire on mobile, causing memory leaks
   - **Location**: `src/lib/updateService.ts:255-261`
   - **Fix**: Add `pagehide` event listener as fallback

### From Prism (UX & Edge Cases)

1. **🟠 HIGH: UpdateNotification lacks accessibility** - No ARIA attributes, roles, or screen reader announcements
   - **Location**: `src/components/UpdateNotification.tsx:97-126`
   - **Fix**: Add `role="alertdialog"`, `aria-live`, focus management

2. **🟠 HIGH: "Later" dismiss has no re-prompt** - Users can indefinitely defer updates with no reminder
   - **Location**: `src/components/UpdateNotification.tsx:70-73`
   - **Fix**: Add snooze timer or persistent indicator badge

---

## Consolidated Recommendations

### Immediate Actions (Critical)

1. [ ] Copy `public/assets/originals/ditto-icon-square.png` → `public/icons/square/ditto-icon-square.png` - _via Beacon_
2. [ ] Replace `onRegistered` with `onRegisteredSW` in updateService.ts - _via Sentinel_

### Short-Term (High)

3. [ ] Align theme-color in index.html to `#121212` - _via Beacon_
4. [ ] Fix race condition in `__updateSW` by removing redundant setTimeout - _via Sentinel_
5. [ ] Add `pagehide` listener for mobile cleanup reliability - _via Sentinel_
6. [ ] Add ARIA attributes to UpdateNotification component - _via Prism_
7. [ ] Implement update re-prompt mechanism (snooze or indicator) - _via Prism_

### Medium-Term

8. [ ] Remove overly broad `request.url.includes("assets/")` from cache pattern - _via Beacon_
9. [ ] Add throttling to visibility change update checks - _via Sentinel_
10. [ ] Await cache clearing before setting reload flag - _via Sentinel_
11. [ ] Use `safeLocalStorage` helper in UpdateNotification - _via Prism_
12. [ ] Add iOS-specific guidance for SW updates - _via Prism_
13. [ ] Narrow chunk error detection patterns - _via Prism_

---

## Individual Reports

- [🔦 Beacon's PWA Configuration Report](./beacon-pwa-config.md)
- [🛡️ Sentinel's Update Flow Report](./sentinel-update-flow.md)
- [🔮 Prism's UX & Edge Cases Report](./prism-ux-edge-cases.md)

---

_Audit coordinated by Claude - Lead Auditor_
