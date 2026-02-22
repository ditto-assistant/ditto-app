# Beacon's PWA Configuration Audit Report

**Auditor**: Beacon
**Specialty**: PWA Configuration & Manifest
**Date**: 2026-01-16
**Scope**: vite-plugin-pwa configuration, manifest, icons, caching strategies

---

## Executive Summary

The PWA configuration is well-structured with comprehensive caching strategies and a solid update service implementation. However, there is a **critical issue** with a missing manifest icon file that will cause PWA installation failures on some devices. The caching strategies follow modern best practices with appropriate handler choices for different asset types.

**Status**: Critical Issues

---

## Findings

### Critical

#### 1. Missing Manifest Icon File: `icons/square/ditto-icon-square.png`

**File**: `/Users/peyton/code/ditto/ditto-app/vite.config.ts` (lines 72-77)

**Evidence**:

```typescript
{
  src: "icons/square/ditto-icon-square.png",
  sizes: "1024x1024",
  type: "image/png",
  purpose: "maskable",
},
```

**Issue**: The manifest references `icons/square/ditto-icon-square.png` but this file does not exist in `public/icons/square/`. The file exists at `public/assets/originals/ditto-icon-square.png` instead.

**Files in `/public/icons/square/`**:

- apple-splash-dark.png
- apple-touch-icon-152x152.png
- apple-touch-icon-167x167.png
- apple-touch-icon-180x180.png
- apple-touch-icon.png
- ditto-icon-512x512.png (no 1024x1024 version)

**Impact**:

- PWA installation will fail or show broken icon on devices that prefer 1024x1024 maskable icons
- Lighthouse PWA audit will fail with missing manifest icon error
- Android devices may show a broken or fallback icon

**Fix**: Either:

1. Copy `public/assets/originals/ditto-icon-square.png` to `public/icons/square/ditto-icon-square.png`
2. Or update manifest to reference the correct path: `assets/originals/ditto-icon-square.png`

---

### High

#### 1. Missing `display` Property in vite.config.ts Manifest

**File**: `/Users/peyton/code/ditto/ditto-app/vite.config.ts` (lines 29-78)

**Evidence**: The manifest configuration in `vite.config.ts` does not explicitly set the `display` property, though vite-plugin-pwa defaults to `"standalone"`.

**Impact**: While the generated manifest shows `"display":"standalone"` (indicating the plugin applies a default), explicitly setting this in the config improves code clarity and ensures intent is documented.

**Generated manifest confirms it works**:

```json
{ "display": "standalone", "start_url": "/", "scope": "/" }
```

**Recommendation**: Add explicit `display: "standalone"` to the manifest configuration for clarity.

---

### Medium

#### 1. Theme Color Mismatch Between index.html and Manifest

**File**: `/Users/peyton/code/ditto/ditto-app/index.html` (line 17) vs `/Users/peyton/code/ditto/ditto-app/vite.config.ts` (line 33)

**Evidence**:

- index.html: `<meta name="theme-color" content="#000000">`
- vite.config.ts manifest: `theme_color: "#121212"`

**Impact**: Inconsistent browser chrome color between initial page load and PWA manifest. Users may see a flash of different color when app loads.

**Fix**: Align both values - recommend using `#121212` in index.html to match the manifest.

---

#### 2. Runtime Cache Overlap for Assets

**File**: `/Users/peyton/code/ditto/ditto-app/vite.config.ts` (lines 114-126)

**Evidence**:

```typescript
{
  urlPattern: ({ request }) =>
    request.destination === "script" ||
    request.url.includes("assets/"),
  handler: "StaleWhileRevalidate",
  options: {
    cacheName: "js-assets",
  },
},
```

**Issue**: The `request.url.includes("assets/")` pattern is overly broad and will match images, CSS, and other files in the assets folder, not just JavaScript. This creates overlap with the separate `styles` and `images` caches.

**Impact**: Same files may be cached in multiple caches, wasting storage space and causing potential cache invalidation issues.

**Fix**: Remove the `|| request.url.includes("assets/")` condition since hashed JS assets will match `request.destination === "script"`:

```typescript
urlPattern: ({ request }) => request.destination === "script",
```

---

#### 3. Dev Mode Service Worker Always Enabled

**File**: `/Users/peyton/code/ditto/ditto-app/vite.config.ts` (lines 80-83)

**Evidence**:

```typescript
devOptions: {
  enabled: true,
  type: "module",
},
```

**Impact**: Service worker runs in development mode, which can cause caching confusion during development and make debugging harder. Consider disabling or adding a conditional check.

**Recommendation**: Consider setting `enabled: process.env.NODE_ENV === 'production'` or `enabled: false` for development.

---

### Low

#### 1. Precache List Includes Duplicate Icons

**File**: Generated `/Users/peyton/code/ditto/ditto-app/build/sw.js`

**Evidence**: The precache manifest contains duplicate entries for icons:

```javascript
{url:"icons/round/android-chrome-192x192.png",revision:"c931d6a8cae1bd423be2e7575aba3751"}
// ... later in same manifest
{url:"icons/round/android-chrome-192x192.png",revision:"c931d6a8cae1bd423be2e7575aba3751"}
```

**Impact**: Minor - increases manifest size and SW installation time marginally.

**Cause**: Both `globPatterns` and manifest icons reference the same files.

---

#### 2. Large Apple Splash Screen in Cache

**File**: `/Users/peyton/code/ditto/ditto-app/public/icons/square/apple-splash-dark.png` (2.3 MB)

**Evidence**: The file is 2,395,934 bytes (2.3 MB), which is within the 5MB limit but still substantial.

**Impact**: Increases initial cache size significantly. Users on slow connections may experience delayed SW activation.

**Recommendation**: Consider optimizing this image or lazy-loading it outside the precache.

---

### Info

#### 1. vite-plugin-pwa Version is Current

**File**: `/Users/peyton/code/ditto/ditto-app/package.json` (line 26)

**Evidence**: `"vite-plugin-pwa": "^1.2.0"` - This is the latest version as of the audit date.

---

#### 2. Workbox Configuration Uses Modern Patterns

The configuration correctly uses:

- `StaleWhileRevalidate` for fonts CSS (good - allows offline with background updates)
- `CacheFirst` for font files (good - these are immutable)
- `StaleWhileRevalidate` for JS/CSS assets (acceptable - hashed files mean this is safe)
- `CacheFirst` for images (good - reduces network requests)

---

#### 3. Update Service Implementation is Robust

**File**: `/Users/peyton/code/ditto/ditto-app/src/lib/updateService.ts`

The update service includes:

- Exponential backoff retry logic (lines 77-105)
- Visibility change detection for update checks (lines 245-252)
- Online/offline state handling (lines 299-337)
- Chunk load error detection and recovery (lines 340-378)
- Version comparison with semver validation (lines 17-43)

This is a well-implemented update mechanism.

---

#### 4. `registerType: "prompt"` with `injectRegister: false`

**File**: `/Users/peyton/code/ditto/ditto-app/vite.config.ts` (lines 27-28)

**Evidence**:

```typescript
registerType: "prompt",
injectRegister: false,
```

**Explanation**: This configuration means:

- User is prompted before updates are applied (not auto-updated)
- Service worker registration is handled manually via `updateService.ts` rather than auto-injected

This is a good pattern for apps that need controlled update flows.

---

## Positive Observations

- Well-organized icon structure with round/square/clear variants
- Comprehensive Apple touch icon support with multiple sizes
- `navigateFallbackDenylist: [/^\/api/]` correctly excludes API routes from SPA fallback
- `cleanupOutdatedCaches: true` ensures old caches are removed
- `clientsClaim: true` ensures new SW controls all pages immediately
- `maximumFileSizeToCacheInBytes: 5 * 1024 * 1024` (5MB) is a reasonable limit
- Update notification system provides good UX for version updates
- Lazy load error handling gracefully recovers from chunk load failures

---

## Recommendations

1. [ ] **CRITICAL**: Fix missing icon by copying `public/assets/originals/ditto-icon-square.png` to `public/icons/square/ditto-icon-square.png`

2. [ ] **HIGH**: Align theme-color meta tag in index.html with manifest theme_color (`#121212`)

3. [ ] **MEDIUM**: Remove overly broad `request.url.includes("assets/")` from runtime cache pattern

4. [ ] **LOW**: Add explicit `display: "standalone"` to manifest config for clarity

5. [ ] **LOW**: Consider optimizing the 2.3MB apple-splash-dark.png image

6. [ ] **INFO**: Consider disabling dev service worker (`devOptions.enabled: false`) to simplify development debugging

---

---

## Addendum (2026-01-17): Safari Mask-Icon Removed

**Decision**: The Safari `mask-icon` (`<link rel="mask-icon">`) has been intentionally **removed** from the project.

**Rationale**: Safari's mask-icon for pinned tabs was deprecated in Safari 12 (2018). Modern Safari versions use regular favicons for pinned tabs. Even apple.com no longer uses it.

**Changes Made**:

- Removed `<link rel="mask-icon" ...>` from `index.html`
- Removed mask-icon generation from `scripts/generate-icons.ts`
- Deleted `public/icons/clear/mask-icon.svg`

**References**:

- [Favicons in 2021 - mask-icon obsolete](https://www.leereamsnyder.com/favicons-in-2021)
- [Apple's archived documentation](https://developer.apple.com/library/archive/documentation/AppleApplications/Reference/SafariWebContent/pinnedTabs/pinnedTabs.html)

**Note**: The `ffmpeg | potrace | svgo` pipeline for generating proper vector SVGs is documented in [`docs/BUN_SCRIPTING.md`](../../BUN_SCRIPTING.md#png-to-svg-conversion-bitmap-tracing) for future use if needed.

---

_Report by Beacon - Illuminating the path to better PWAs_
