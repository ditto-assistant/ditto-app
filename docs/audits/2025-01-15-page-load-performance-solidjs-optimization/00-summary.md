# Audit Summary: Page Load Performance & SolidJS Optimization

**Lead Auditor**: Claude (Coordinator)
**Date**: 2025-01-15
**Audit Type**: Performance Audit
**Scope**: First page load, warm cache optimization, SolidJS patterns for immediate interactivity and fast conversation history loading

---

## Audit Team

| Auditor   | Specialty                 | Status          | Findings                     |
| --------- | ------------------------- | --------------- | ---------------------------- |
| ⚡ Blaze  | First Load Performance    | ⚠️ Issues Found | 3 critical, 3 high, 3 medium |
| 💾 Cache  | Warm Cache & Persistence  | ⚠️ Issues Found | 2 critical, 1 high           |
| 🔄 Pulse  | SolidJS Reactivity        | ⚠️ Issues Found | 0 critical, 3 medium, 2 low  |
| 🌊 Stream | Data Loading & Waterfalls | ⚠️ Issues Found | 1 critical, 1 high, 2 medium |

---

## Executive Summary

The Ditto codebase demonstrates **strong SolidJS pattern adoption** and **thoughtful caching infrastructure**, but has **critical performance bottlenecks** in the first page load path. The primary issues are: (1) Firebase initialization blocking the critical path with potential 20+ second delays in edge cases, (2) query waterfall patterns that serialize data fetching unnecessarily, and (3) staleTime/gcTime misalignments that cause cache misses on warm loads.

**Overall Status**: ⚠️ Needs Attention

**Estimated Impact**: Implementing critical and high-priority fixes could save **500-1500ms** on typical first loads and prevent pathological **20+ second** delays. Warm cache fixes would ensure returning users get **instant** first paint from cached data.

---

## Finding Summary

| Severity    | Count | Primary Source                   |
| ----------- | ----- | -------------------------------- |
| 🔴 Critical | 6     | Blaze (3), Cache (2), Stream (1) |
| 🟠 High     | 5     | Blaze (3), Cache (1), Stream (1) |
| 🟡 Medium   | 8     | Pulse (3), Blaze (3), Stream (2) |
| 🟢 Low      | 4     | Blaze (2), Pulse (2)             |
| ⚪ Info     | 7     | All auditors                     |

---

## Critical & High Priority Items

### From ⚡ Blaze (First Load Performance)

1. **Firebase SDK loaded synchronously** - Blocks everything before UI renders; IndexedDB contention can delay auth 20+ seconds (`src/index.jsx:1-2`)
2. **12-level deep provider nesting** - Creates initialization waterfall (`src/App.tsx:283-353`)
3. **Conversation history blocks first paint** - Query only enabled after auth completes (`src/hooks/useConversationHistory.tsx:112`)
4. **Stream status query fires immediately with staleTime: 0** - Adds network request to initial waterfall (`src/components/SendMessage.tsx:142-148`)
5. **200+ lines inline script blocks parser** (`index.html:53-250`)
6. **CSS @import chain creates sequential loading** (`src/styles/global.css:1-5`)

### From 💾 Cache (Persistence)

1. **staleTime/gcTime misalignment** - `useTermsOfService` sets 24h staleTime but inherits 1h gcTime, causing cache misses (`src/hooks/useTermsOfService.ts:42`)
2. **Infinite query cache growing unbounded** - No `maxPages` limit on conversation history; can grow to 10-50MB (`src/hooks/useConversationHistory.tsx:105-137`)
3. **Prefetch queries missing gcTime** - Personality assessments prefetch will GC before considered stale (`src/lib/prefetchQueries.ts:66`)

### From 🌊 Stream (Data Loading)

1. **Query waterfall in useModelPreferences** - `enabled: !!user() && !userQuery.isLoading` creates 200-500ms sequential delay (`src/hooks/useModelPreferences.tsx:30-78`)
2. **Conversation history not prefetched** - Most critical data waits for component mount instead of starting immediately after auth (`src/lib/prefetchQueries.ts`)

### From 🔄 Pulse (SolidJS Reactivity)

_(No critical/high issues - excellent pattern adoption)_

---

## Consolidated Recommendations

### Immediate Actions (Critical)

1. [ ] **Implement optimistic first paint** - Show cached conversation data from IndexedDB persistence immediately while auth resolves in background - _via Blaze_

2. [ ] **Add gcTime to useTermsOfService** matching 24h staleTime - _via Cache_

   ```typescript
   gcTime: 24 * 60 * 60 * 1000 // ADD THIS
   ```

3. [ ] **Add maxPages limit to conversation infinite query** - _via Cache_

   ```typescript
   maxPages: 10 // Keeps ~50 conversations in cache
   ```

4. [ ] **Prefetch conversation history after auth** - Add to `prefetchQueries.ts` - _via Stream_

5. [ ] **Eliminate useModelPreferences waterfall** - Prefetch or compute from user data - _via Stream_

### Short-Term (High)

6. [ ] **Flatten provider tree** - Combine independent providers to reduce initialization overhead - _via Blaze_

7. [ ] **Defer stream status query** - Don't need on initial load (`staleTime: 0` is aggressive) - _via Blaze_

8. [ ] **Add gcTime to prefetch personality query** - _via Cache_

9. [ ] **Move inline script to deferred module** - Keep only critical PWA detection inline - _via Blaze_

10. [ ] **Increase prefetchModals Safari fallback** - 100ms → 1500ms to avoid competing with critical resources - _via Blaze_

### Medium-Term

11. [ ] **Fix prop destructuring** - `WhatsNew.tsx:105`, `BigFivePentagon.tsx:9` - _via Pulse_

12. [ ] **Refactor expandedNodes Set to Store** - `SeedMemoriesDisplay.tsx:131` - _via Pulse_

13. [ ] **Replace JSX && with Show** - `ChatFeed.tsx:763`, `SendMessage.tsx:953` - _via Pulse_

14. [ ] **Consider IndexedDB cleanup on logout** - Prevent cache bloat - _via Cache_

15. [ ] **Consolidate icon libraries** - lucide-solid vs solid-icons - _via Blaze_

---

## Performance Targets

| Metric                     | Current (Estimated) | Target  | Gap          |
| -------------------------- | ------------------- | ------- | ------------ |
| Initial Bundle             | ~400KB gzipped      | < 200KB | ~200KB       |
| Time to Interactive        | 3-5s on 3G          | < 3s    | ~1-2s        |
| First Meaningful Paint     | 2-4s                | < 1.5s  | ~1-2s        |
| Auth-Gated TTI (Edge Case) | 20+ seconds         | < 5s    | **Critical** |
| Warm Load First Paint      | 500ms-1s            | Instant | ~500ms       |

---

## Positive Patterns Observed

All auditors noted strong fundamentals:

- ✅ Route-level code splitting with `lazy()` for HomeScreen and Login
- ✅ LazyShow pattern for modals - chunks only load when needed
- ✅ Proper `<For>` usage in ChatFeed (not `.map()`) preventing mass remounts
- ✅ 152 uses of `<Show>` vs only 2 JSX `&&` patterns
- ✅ Service worker registration properly deferred with `requestIdleCallback`
- ✅ Query persistence to IndexedDB with graceful degradation
- ✅ Progressive reveal pattern for conversation pagination
- ✅ CACHE_BUSTER mechanism for deployment invalidation
- ✅ Correct guard patterns on `.data` access preventing Suspense triggers
- ✅ Thorough effect cleanup with `onCleanup` (55 files)
- ✅ Proper `mergeProps`/`splitProps` usage for reactive props

---

## Individual Reports

- [⚡ Blaze's First Load Performance Report](./blaze-first-load-performance.md)
- [💾 Cache's Persistence & Warm Cache Report](./cache-persistence-audit.md)
- [🔄 Pulse's SolidJS Reactivity Report](./pulse-reactivity-audit.md)
- [🌊 Stream's Data Loading & Waterfall Report](./stream-data-loading-audit.md)

---

_Audit coordinated by Claude - Lead Auditor_
