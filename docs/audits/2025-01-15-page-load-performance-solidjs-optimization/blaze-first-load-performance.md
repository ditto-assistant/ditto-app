# Blaze's First Load Performance Audit Report

**Auditor**: Blaze
**Specialty**: First Page Load Performance
**Date**: 2025-01-15
**Scope**: Critical path analysis, bundle splitting, blocking resources, time to first meaningful paint

---

## Executive Summary

The application demonstrates solid fundamentals with proper lazy loading, route-level code splitting, and strategic use of `requestIdleCallback` for deferring non-critical work. However, there are critical performance opportunities around Firebase initialization blocking the critical path, a deeply nested provider tree creating initialization overhead, and conversation history fetching that blocks first meaningful paint. Estimated potential improvement: 500-1500ms on initial load.

**Status**: Issues Found

---

## Findings

### Critical

#### 1. Firebase SDK Loaded Synchronously on Entry Point

**File**: `/Users/peyton/code/ditto/ditto-app/src/index.jsx` (lines 1-2)
**File**: `/Users/peyton/code/ditto/ditto-app/src/lib/firebase.ts` (lines 1-10)

```javascript
// index.jsx - Firebase is imported FIRST, blocking everything
import "./lib/firebase"
import { render } from "solid-js/web"
```

```typescript
// firebase.ts - Synchronous initialization
import { initializeApp } from "firebase/app"
import { getAuth } from "firebase/auth"
import { firebaseConfig } from "@/firebaseConfig"

const app = initializeApp(firebaseConfig)
export const auth = getAuth(app)
```

**Impact**: Firebase SDK (~100-150KB) is loaded and initialized synchronously before any UI renders. The `initializeApp` and `getAuth` calls are synchronous, but Firebase's auth state resolution (including IndexedDB access for persistence) can block for 20+ seconds in edge cases.

**Evidence**: The code comment in `App.tsx` (line 42-44) confirms this is a known issue:

```typescript
// Defer service worker registration to avoid blocking Firebase auth
// Firebase uses IndexedDB for auth persistence, and competing IndexedDB access
// from service worker registration can delay auth resolution by 20+ seconds
```

**Estimated Savings**: 200-500ms on first load, potentially 20+ seconds in pathological cases

---

#### 2. 12-Level Deep Provider Nesting Creates Initialization Waterfall

**File**: `/Users/peyton/code/ditto/ditto-app/src/App.tsx` (lines 283-353)

```tsx
<PersistQueryClientProvider
  client={queryClient}
  persistOptions={persistOptions}
>
  <AuthProvider>
    {" "}
    // Level 1 - waits for auth
    <ImageViewerProvider>
      {" "}
      // Level 2
      <ThemeProvider>
        {" "}
        // Level 3
        <FontSizeProvider>
          {" "}
          // Level 4
          <ConfirmationDialogProvider>
            {" "}
            // Level 5
            <MemoryNetworkProvider>
              {" "}
              // Level 6
              <ConversationProvider>
                {" "}
                // Level 7 - starts fetching
                <ComposeProvider>
                  {" "}
                  // Level 8
                  <ReadAloudProvider>
                    {" "}
                    // Level 9
                    <MemoryNodeViewerProvider>
                      {" "}
                      // Level 10
                      <ModalProvider>
                        {" "}
                        // Level 11
                        <AppErrorBoundary>
                          {" "}
                          // Level 12
                          <Router>...</Router>
                        </AppErrorBoundary>
                      </ModalProvider>
                    </MemoryNodeViewerProvider>
                  </ReadAloudProvider>
                </ComposeProvider>
              </ConversationProvider>
            </MemoryNetworkProvider>
          </ConfirmationDialogProvider>
        </FontSizeProvider>
      </ThemeProvider>
    </ImageViewerProvider>
  </AuthProvider>
</PersistQueryClientProvider>
```

**Impact**: Each provider initializes sequentially. Providers dependent on auth (like `ConversationProvider`) must wait for the full auth resolution before they can even start fetching data. This creates a waterfall:

1. Firebase init + auth state resolution
2. Provider initialization cascade
3. Route resolution
4. Component mounting
5. Data fetching

**Estimated Savings**: 100-300ms by parallelizing independent providers

---

#### 3. Conversation History Blocks First Paint with Loading Skeleton

**File**: `/Users/peyton/code/ditto/ditto-app/src/hooks/useConversationHistory.tsx` (lines 105-137)

```typescript
const query = useInfiniteQuery<ConversationResponse>(() => ({
  queryKey: conversationKeys.list(user()?.uid ?? ""),
  queryFn: async ({ pageParam }) => {
    const tok = await getToken()
    // ... fetches from /api/v2/users/${userId}/conversations
  },
  enabled: !!user()?.uid, // Waits for auth!
  staleTime: 5 * 60 * 1000,
}))
```

**File**: `/Users/peyton/code/ditto/ditto-app/src/components/ChatFeed.tsx` (lines 1099-1107)

```tsx
<Switch>
  <Match when={isLoading()}>
    {" "}
    // Shows MessageSkeleton during auth + fetch
    <div class="flex-1 flex flex-col">
      <MessageSkeleton />
    </div>
  </Match>
  // ...
</Switch>
```

**Impact**: Users see a skeleton UI until:

1. Firebase auth resolves (unpredictable, 500ms-20s)
2. Auth token is obtained
3. Conversation API call completes (200-500ms RTT)

The query is only enabled after auth, so there's no opportunity for parallel fetching.

**Estimated Savings**: 200-500ms by using cached/persisted data for instant first paint

---

### High

#### 4. SendMessage Component Triggers Additional Query on Mount

**File**: `/Users/peyton/code/ditto/ditto-app/src/components/SendMessage.tsx` (lines 142-148)

```typescript
const streamStatusQuery = useQuery(() => ({
  queryKey: ["stream-status", authUser()?.uid],
  queryFn: () => getStreamStatus(authUser()!.uid),
  enabled: !!authUser()?.uid && !isWaitingForResponse(),
  placeholderData: { isStreaming: false },
  staleTime: 0, // Always refetch!
}))
```

**Impact**: This query fires immediately when the user is authenticated, adding another network request to the initial load waterfall. The `staleTime: 0` ensures it ALWAYS hits the network.

**Estimated Savings**: 50-150ms by deferring this check or using a longer staleTime for initial load

---

#### 5. Large Inline Script in index.html Blocks Parser

**File**: `/Users/peyton/code/ditto/ditto-app/index.html` (lines 53-250)

The HTML file contains ~200 lines of inline JavaScript for:

- PWA detection
- Chunk load error handling
- Service worker cleanup
- Browser version detection

**Impact**: This script executes synchronously before the module script loads, blocking parser execution. While necessary for error handling, it adds ~50ms to parsing time.

**Estimated Savings**: 20-50ms by externalizing and deferring non-critical portions

---

#### 6. CSS Imports Chain Creates Sequential Loading

**File**: `/Users/peyton/code/ditto/ditto-app/src/styles/global.css` (lines 1-5)

```css
@import "tailwindcss";
@import "./variables.css";
@import "./buttons.css";
@import "./platform/ios.css";
@import "tw-animate-css";
```

**Impact**: CSS @import statements are loaded sequentially, not in parallel. Each import must complete before the next begins.

**Estimated Savings**: 50-100ms by bundling CSS at build time (Vite should handle this, but verify build output)

---

### Medium

#### 7. prefetchModals Uses Low Priority Timing

**File**: `/Users/peyton/code/ditto/ditto-app/src/lib/prefetchModals.ts` (lines 20-25)

```typescript
if ("requestIdleCallback" in window) {
  requestIdleCallback(prefetch)
} else {
  setTimeout(prefetch, 100) // Only 100ms fallback
}
```

**Impact**: On Safari (no `requestIdleCallback`), modals start prefetching just 100ms after mount, potentially competing with critical resources.

**Recommendation**: Increase fallback timeout to 1000-2000ms to ensure critical path completes first.

---

#### 8. ChatFeed Component is 1260 Lines - Not Code Split

**File**: `/Users/peyton/code/ditto/ditto-app/src/components/ChatFeed.tsx`

**Impact**: At 1260 lines, this is a large component that's imported synchronously into HomeScreen. While HomeScreen itself is lazy-loaded, ChatFeed is eagerly bundled with it.

**Recommendation**: Consider splitting ChatFeed into smaller chunks or lazy-loading heavy sub-components.

---

#### 9. SolidQueryDevtools Included in Production Path

**File**: `/Users/peyton/code/ditto/ditto-app/src/App.tsx` (line 351)

```tsx
<SolidQueryDevtools initialIsOpen={false} />
```

**Impact**: Unless tree-shaken in production, this adds devtools code to the bundle.

**Recommendation**: Wrap in development-only conditional or verify tree-shaking.

---

### Low

#### 10. Multiple Icon Libraries in Use

**File**: `/Users/peyton/code/ditto/ditto-app/package.json`

```json
"lucide-solid": "^0.462.0",
"solid-icons": "^1.1.0",
```

**Impact**: Two icon libraries are installed. If both are used, this increases bundle size. Lucide alone is ~30KB for commonly used icons.

---

#### 11. vis-network and vis-data for Memory Network

**File**: `/Users/peyton/code/ditto/ditto-app/package.json`

```json
"vis-data": "^8.0.3",
"vis-network": "^10.0.2",
```

**Impact**: These are heavy visualization libraries (~200KB combined). They should be lazy-loaded (which appears to be the case based on MemoryNetwork being in the modal registry with LazyShow).

**Status**: Likely already optimized, but verify bundle analysis.

---

### Info

#### 12. Service Worker Registration Properly Deferred

**File**: `/Users/peyton/code/ditto/ditto-app/src/App.tsx` (lines 45-52)

```typescript
if (typeof window !== "undefined") {
  const deferInit = window.requestIdleCallback || ((cb) => setTimeout(cb, 1000))
  deferInit(() => {
    initUpdateService()
  })
}
```

**Good**: Service worker registration is deferred using `requestIdleCallback` with a 1000ms fallback, preventing IndexedDB contention with Firebase auth.

---

#### 13. Query Client Persistence Uses IndexedDB

**File**: `/Users/peyton/code/ditto/ditto-app/src/lib/queryClient.ts` (lines 39-76)

**Observation**: The query cache is persisted to IndexedDB, which could contend with Firebase's IndexedDB usage. However, there's defensive handling for IndexedDB unavailability.

---

## Positive Observations

- Route-level code splitting with `lazy()` for Login and HomeScreen
- Modal components properly use `LazyShow` pattern for chunk loading
- Skeleton components match final layout to prevent CLS
- Query prefetching on auth success for modal data
- Service worker registration properly deferred
- Good use of `requestIdleCallback` for non-critical work
- Proper Suspense boundaries with appropriate fallbacks
- Query persistence to IndexedDB for faster subsequent loads
- Large visualization libraries (vis-network) are lazy-loaded via modals

---

## Recommendations

### Immediate (High Impact)

1. [ ] **Defer Firebase Auth Resolution**: Show cached conversation data immediately from IndexedDB persistence while auth resolves in background. Update to fresh data when auth completes.

2. [ ] **Flatten Provider Tree**: Combine providers that don't have interdependencies into a single "AppProviders" component. Many of these (ImageViewerProvider, FontSizeProvider, ConfirmationDialogProvider) are independent of auth and could initialize in parallel.

3. [ ] **Implement Optimistic First Paint**: Show the last known conversation state from query persistence immediately, rather than showing skeleton while auth resolves.

### Short-term (Medium Impact)

4. [ ] **Defer Stream Status Query**: The `stream-status` query in SendMessage doesn't need to fire on initial load. Add a delay or make it lazy.

5. [ ] **Move Inline Script to Module**: Extract the error handling script from index.html into a small deferred module, keeping only critical PWA detection inline.

6. [ ] **Increase prefetchModals Fallback**: Change Safari fallback from 100ms to 1500ms to avoid competing with critical resources.

### Long-term (Low Impact)

7. [ ] **Consolidate Icon Libraries**: Choose one icon library (recommend lucide-solid) and migrate all icons.

8. [ ] **Split ChatFeed Component**: Consider lazy-loading the complex scroll handling logic or extracting it to a separate chunk.

9. [ ] **Bundle Analysis**: Run `bun run build -- --analyze` to verify tree-shaking of devtools and identify any unexpected large chunks.

---

## Performance Targets

Based on the SolidJS performance patterns reference:

| Metric                 | Current (Estimated)     | Target  | Gap      |
| ---------------------- | ----------------------- | ------- | -------- |
| Initial Bundle         | ~400KB gzipped          | < 200KB | ~200KB   |
| Time to Interactive    | 3-5s on 3G              | < 3s    | ~1-2s    |
| First Meaningful Paint | 2-4s                    | < 1.5s  | ~1-2s    |
| Auth-Gated TTI         | 20+ seconds (edge case) | < 5s    | Critical |

---

## Verification Commands

```bash
# Analyze bundle size
bun run build -- --analyze

# Check for large dependencies
npx bundlephobia-cli firebase

# Test cold load performance
lighthouse https://heyditto.ai --only-categories=performance
```

---

_Report by Blaze - "Every millisecond counts. That 20-second auth delay? That's 20,000 milliseconds of user patience burned. Fix it."_
