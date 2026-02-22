# Fix Plan: Cache Persistence & Warm Cache Findings

**Source Audit**: cache-persistence-audit.md
**Planner**: Planner-Cache
**Date**: 2025-01-15

---

## Summary

| Severity | Findings | Files | Est. LOC Changes |
| -------- | -------- | ----- | ---------------- |
| Critical | 2        | 2     | 4                |
| High     | 1        | 1     | 1                |
| Medium   | 0        | 0     | 0                |

**Total Files**: 3
**Total Est. LOC**: 5
**Recommended Workers**: 1 (simple config changes)

---

## Work Packages

### Package 1: Query Cache Configuration Fixes

**Assigned To**: Worker-1
**Files**:

- `/Users/peyton/code/ditto/ditto-app/src/hooks/useTermsOfService.ts` (~1 LOC change)
- `/Users/peyton/code/ditto/ditto-app/src/hooks/useConversationHistory.tsx` (~1 LOC change)
- `/Users/peyton/code/ditto/ditto-app/src/lib/prefetchQueries.ts` (~1 LOC change)

**Fixes**:

#### 1. **staleTime/gcTime Misalignment in useTermsOfService** (Critical)

- **Location**: `/Users/peyton/code/ditto/ditto-app/src/hooks/useTermsOfService.ts:42`
- **Issue**: `staleTime` is set to 24 hours but `gcTime` inherits the default of 1 hour. The data will be garbage collected from memory after 1 hour, causing unnecessary refetches from IndexedDB or network even though TOS documents are immutable.
- **Current Code**:

```typescript
const tosQuery = useQuery(() => ({
  queryKey: ["termsOfService", version],
  queryFn: async () => {
    const result = await fetchTermsOfService(version)
    if (result instanceof Error) {
      throw result
    }
    return result
  },
  staleTime: 24 * 60 * 60 * 1000, // 24 hours - TOS documents are immutable
}))
```

- **Fix**: Add `gcTime` to match `staleTime`:

```typescript
const tosQuery = useQuery(() => ({
  queryKey: ["termsOfService", version],
  queryFn: async () => {
    const result = await fetchTermsOfService(version)
    if (result instanceof Error) {
      throw result
    }
    return result
  },
  staleTime: 24 * 60 * 60 * 1000, // 24 hours - TOS documents are immutable
  gcTime: 24 * 60 * 60 * 1000, // Match staleTime to prevent early GC
}))
```

- **Verification**:
  1.  Open TOS modal, close it
  2.  Wait > 1 hour (or temporarily set gcTime default to 10 seconds for testing)
  3.  Re-open TOS modal - should not trigger network request if within 24h

---

#### 2. **Infinite Query Cache Growing Unbounded** (Critical)

- **Location**: `/Users/peyton/code/ditto/ditto-app/src/hooks/useConversationHistory.tsx:105-137`
- **Issue**: The conversation history infinite query has no `maxPages` limit. Users who scroll through many conversations will persist ALL pages to IndexedDB, potentially accumulating 10-50MB of cached data over time, slowing warm loads.
- **Current Code**:

```typescript
const query = useInfiniteQuery<ConversationResponse>(() => ({
  queryKey: conversationKeys.list(user()?.uid ?? ""),
  queryFn: async ({ pageParam }) => {
    // ... fetch logic
  },
  initialPageParam: "",
  getNextPageParam: (lastPage: ConversationResponse) =>
    lastPage.nextCursor || undefined,
  enabled: !!user()?.uid,
  staleTime: 5 * 60 * 1000, // 5 minutes - conversations don't update frequently
}))
```

- **Fix**: Add `maxPages: 10` to limit persisted cache (50 conversations with 5 per page):

```typescript
const query = useInfiniteQuery<ConversationResponse>(() => ({
  queryKey: conversationKeys.list(user()?.uid ?? ""),
  queryFn: async ({ pageParam }) => {
    // ... fetch logic
  },
  initialPageParam: "",
  getNextPageParam: (lastPage: ConversationResponse) =>
    lastPage.nextCursor || undefined,
  enabled: !!user()?.uid,
  staleTime: 5 * 60 * 1000, // 5 minutes - conversations don't update frequently
  maxPages: 10, // Limit cache size - keeps most recent 50 conversations
}))
```

- **Verification**:
  1.  Scroll through 15+ pages of conversations
  2.  Check IndexedDB storage size in DevTools > Application > Storage
  3.  Verify only 10 pages are persisted (not all 15+)
  4.  Progressive reveal still works correctly for cached pages

---

#### 3. **Prefetch Personality Query Missing gcTime** (High)

- **Location**: `/Users/peyton/code/ditto/ditto-app/src/lib/prefetchQueries.ts:63-67`
- **Issue**: The personality assessments prefetch sets `staleTime` to 24 hours but doesn't set `gcTime`, inheriting the 1-hour default. Prefetched data will be GC'd before considered stale.
- **Current Code**:

```typescript
// usePersonalityAssessments - PersonalityAssessmentModal
queryClient.prefetchQuery({
  queryKey: personalityKeys.assessments(uid),
  queryFn: fetchAssessmentsFromAPI,
  staleTime: TWENTY_FOUR_HOURS_MS,
})
```

- **Fix**: Add `gcTime` to match `staleTime`:

```typescript
// usePersonalityAssessments - PersonalityAssessmentModal
queryClient.prefetchQuery({
  queryKey: personalityKeys.assessments(uid),
  queryFn: fetchAssessmentsFromAPI,
  staleTime: TWENTY_FOUR_HOURS_MS,
  gcTime: TWENTY_FOUR_HOURS_MS, // Match staleTime to prevent early GC
})
```

- **Verification**:
  1.  Login (triggers prefetch)
  2.  Wait > 1 hour (or test with reduced times)
  3.  Open PersonalityAssessmentModal - should use cached data without network request

---

## Dependencies

None - all three fixes are independent and can be applied in any order.

---

## Verification Checklist

- [ ] `gcTime` added to `useTermsOfService` matching `staleTime` (24 hours)
- [ ] `maxPages: 10` added to conversation infinite query
- [ ] `gcTime` added to prefetch personality query (24 hours)
- [ ] Build succeeds: `bun run build`
- [ ] Lint passes: `bun lint`
- [ ] Manual test: TOS modal, conversation scrolling, personality modal

---

## Notes

- The `usePersonalityAssessments` hook itself already has aligned `staleTime`/`gcTime` (24 hours each) - this fix is only for the prefetch in `prefetchQueries.ts`
- The `useSubjectGraph` hook already has aligned `staleTime`/`gcTime` (10 minutes each) - no fix needed
- Medium priority recommendation (IndexedDB cleanup on logout) is NOT included in this plan as it requires more architectural consideration

---

_Plan created by Planner-Cache_

---

## Review Results

**Reviewer**: Reviewer-Cache
**Date**: 2025-01-15
**Overall Status**: ✅ All Fixed

### Finding Status

| Finding                               | Severity    | Status   | Notes                                                               |
| ------------------------------------- | ----------- | -------- | ------------------------------------------------------------------- |
| staleTime/gcTime in useTermsOfService | 🔴 Critical | ✅ Fixed | `gcTime: 24 * 60 * 60 * 1000` added on line 43, matching staleTime  |
| maxPages in useConversationHistory    | 🔴 Critical | ✅ Fixed | `maxPages: 10` added on line 137, limits cache to ~50 conversations |
| gcTime in personality prefetch        | 🟠 High     | ✅ Fixed | `gcTime: TWENTY_FOUR_HOURS_MS` added on line 76, matching staleTime |

### Code Verification

**useTermsOfService.ts** (`/Users/peyton/code/ditto/ditto-app/src/hooks/useTermsOfService.ts`):

- [x] Has `staleTime: 24 * 60 * 60 * 1000` (line 42)
- [x] Has `gcTime: 24 * 60 * 60 * 1000` (line 43) ✅ NEW

**useConversationHistory.tsx** (`/Users/peyton/code/ditto/ditto-app/src/hooks/useConversationHistory.tsx`):

- [x] Has `maxPages: 10` (line 137) ✅ NEW

**prefetchQueries.ts** (`/Users/peyton/code/ditto/ditto-app/src/lib/prefetchQueries.ts`) - personality prefetch:

- [x] Has `staleTime: TWENTY_FOUR_HOURS_MS` (line 75)
- [x] Has `gcTime: TWENTY_FOUR_HOURS_MS` (line 76) ✅ NEW

### Verification Tests Run

- Lint: `bun lint` → **PASS** (Checked 268 files in 27ms. No fixes applied.)
- Build: `bun run build` → **PASS** (built in 5.75s, 73 precache entries)

### Regressions Detected

None

### Additional Observations

1. **Excellent implementation quality**: All three fixes follow the exact patterns specified in the fix plan, with appropriate comments explaining the rationale.

2. **Comment consistency**: Each fix includes a descriptive comment:
   - useTermsOfService: `// match staleTime to prevent early GC`
   - useConversationHistory: `// limits cache to ~50 conversations`
   - prefetchQueries: `// match staleTime to prevent early GC`

3. **No unintended side effects**: The fixes are isolated configuration changes that do not affect any other code paths or introduce new dependencies.

---

_Reviewed by Reviewer-Cache_
