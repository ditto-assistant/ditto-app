# Waterfall Audit - Cascade Watanabe

_"Data should flow like water through bamboo - swift, parallel, unobstructed. Sequential fetching is a dam that blocks the natural current."_

## Summary

After meditating upon the streams of data in this codebase, I observe a river that has been tended with care. The recent refactoring of `useTopSubjectsMemories` to use `searchMemoriesWithDetails` (a single combined API call) shows the team understands the importance of parallel flow. Many `enabled:` conditions exist throughout the hooks, but most serve their natural purpose - preventing queries from running before their essential dependencies (like user authentication) are ready.

However, I detect several eddies and backwaters where data pools unnecessarily, waiting for other streams to complete.

---

## Waterfall Patterns Found

### 1. **useModelPreferences -> useUser (Moderate Severity)**

**Location**: `/Users/peyton/code/ditto/ditto-app/src/hooks/useModelPreferences.tsx`

```typescript
function useModels() {
  const { user } = useAuth()
  const queryClient = useQueryClient()
  const userQuery = useUser() // First query

  const preferences = useQuery(() => ({
    queryKey: ["modelPreferences", user()?.uid],
    queryFn: () => {
      // This function reads userQuery.data?.preferences
      if (userQuery.data?.preferences) {
        // ... builds preferences from user data
      }
    },
    enabled: !!user(), // Enables independently, but queryFn reads userQuery.data
  }))
}
```

**The Disturbance**: While `preferences` query has `enabled: !!user()`, the `queryFn` directly reads from `userQuery.data?.preferences`. If `userQuery` hasn't completed yet, the preferences query runs but returns defaults, then must re-run when userQuery completes. This creates a subtle race condition where the data "flows twice" - once prematurely, once correctly.

**Impact**: Users may briefly see default preferences before real preferences load.

**The Natural Flow**: Consider combining user profile and preferences into a single endpoint, or explicitly waiting with `enabled: !!user() && !!userQuery.data`.

---

### 2. **useMemoryNetwork.fetchMemories - Sequential API Calls (Moderate Severity)**

**Location**: `/Users/peyton/code/ditto/ditto-app/src/hooks/useMemoryNetwork.tsx`

```typescript
fetchMemories: async (memory) => {
  // First API call - get memories
  const memoriesResponse = await getMemoryById(user.uid, memory.id, {
    stripImages: false,
  })
  const fetched = memoriesResponse.ok || []
  setMemories(fetched)

  // Collect IDs from result
  const allPairIds = collectPairIds(memory, fetched)

  // Second API call - get pair details (DEPENDS on first call)
  if (allPairIds.length > 0) {
    const detailsResp = await getComprehensivePairDetails({
      userID: user.uid,
      pairIDs: allPairIds,
    })
    setPairDetails(detailsResp.ok || {})
  }
}
```

**The Disturbance**: Two sequential awaits. The second call (`getComprehensivePairDetails`) depends on IDs from the first call's response, so they cannot run in parallel in their current form.

**Impact**: Loading memory networks takes the sum of both API call durations. Users see a spinner longer than necessary.

**The Natural Flow**: Consider a combined backend endpoint that returns both memories and their pair details in one response (similar to `searchMemoriesWithDetails`).

---

### 3. **useTopSubjectsMemories - Fallback Waterfall (Minor Severity)**

**Location**: `/Users/peyton/code/ditto/ditto-app/src/hooks/useMemoriesSearch.ts`

```typescript
// Single combined API call for batch search
const result = await searchMemoriesWithDetails(user()!.uid, subjectTexts, {
  stripImages: false,
})

// Fallback search if not enough results
if (allMemories.length < 5 && fallbackPrompt) {
  const fallbackResult = await searchMemoriesWithDetails(
    user()!.uid,
    [fallbackPrompt],
    { alreadyFoundPairIDs: allMemories.map((m) => m.id) }
  )
  // ...merge results
}
```

**The Disturbance**: While the main search is consolidated, the fallback creates a sequential pattern when results are insufficient.

**Impact**: Users with few memories matching top subjects wait for two API calls.

**The Natural Flow**: The fallback logic could be moved to the backend, returning fallback results as part of the initial response when threshold not met.

---

## Enabled Condition Analysis

I have examined the `enabled:` conditions flowing through the hooks. Most are essential guardians, not waterfalls:

### Legitimate Guards (No Action Needed)

| Hook                           | Condition                                    | Purpose                              |
| ------------------------------ | -------------------------------------------- | ------------------------------------ |
| `useUser`                      | `!!authUser()?.uid`                          | Prevents query before auth completes |
| `useMemoryCount`               | `!!user()?.uid`                              | Requires authenticated user          |
| `useConversationHistory`       | `!!user()?.uid && !!tok()`                   | Requires auth + token                |
| `useTopSubjects`               | `!!user()?.uid`                              | Requires authenticated user          |
| `useSubjectGraph`              | `!!user()?.uid`                              | Requires authenticated user          |
| `useSubjectById`               | `!!user()?.uid && !!subjectId()`             | Requires user + specific subject     |
| `useMemoryById`                | `!!user()?.uid && !!pairId()`                | Requires user + specific pair        |
| `useSearchMemoriesWithDetails` | `!!user()?.uid && currentQuery().length > 0` | Requires user + active search        |
| `usePersonalitySyncStatus`     | `!!userID`                                   | Requires user ID                     |
| `useTermsOfService (status)`   | `!!userId`                                   | Requires user to check status        |

### Potentially Optimizable

| Hook                  | Current Condition         | Observation                                                                                                                   |
| --------------------- | ------------------------- | ----------------------------------------------------------------------------------------------------------------------------- |
| `useModelDetails`     | `!!modelId() && !!user()` | Could these be parallel? The user check is for auth, but modelId comes from user preferences... potential circular dependency |
| `useModelPreferences` | `!!user()`                | Reads from `userQuery.data` inside queryFn - should wait for userQuery                                                        |

---

## Component-Level Waterfalls

### HomeScreen.tsx - Multiple Independent Hooks

**Location**: `/Users/peyton/code/ditto/ditto-app/src/components/HomeScreen.tsx`

```typescript
export default function HomeScreen() {
  const userQuery = useUser()
  const modal = useModal()
  const { showTOS, setShowTOS } = useTOSCheck()
  const { openWhatsNew } = useWhatsNew()
  const { user } = useAuth()
  // ...
}
```

**Observation**: These hooks are called in sequence but their underlying queries (useUser, useTOSCheck) are independent and can run in parallel. This is actually _good_ - Solid Query handles parallel execution automatically when enabled conditions are met simultaneously. No waterfall here.

### WidescreenLayout.tsx - Well-Structured

```typescript
const subjectGraphResult = useSubjectGraph(7) // Independent query
const { messages } = useConversationHistory() // Independent query
```

**Observation**: These are properly independent. The component derives data from both but doesn't create sequential dependencies. This is the natural flow.

### SubjectsManagementView.tsx - Clean Flow

```typescript
const topSubjectsQuery = useTopSubjects() // Single source of truth
// Search state is local, triggers separate API calls on user action
```

**Observation**: Good architecture. The infinite query is the source of truth, and search is triggered imperatively, not through dependent queries.

---

## Recommendations

### High Priority

1. **Create Combined Memory Network Endpoint**
   - Current: `getMemoryById` -> wait -> `getComprehensivePairDetails`
   - Proposed: `getMemoryNetworkById` returns both memories and pair details
   - Similar to how `searchMemoriesWithDetails` consolidated search + details

2. **Fix useModelPreferences Race Condition**
   - Add explicit dependency: `enabled: !!user() && !userQuery.isLoading`
   - Or combine user profile + preferences into single query

### Medium Priority

3. **Backend Fallback Logic**
   - Move the "if less than 5 results, fetch fallback" logic to backend
   - Single API call returns primary + fallback results together

### Low Priority (Already Good)

4. **Document the Pattern**
   - The `searchMemoriesWithDetails` pattern is excellent - document it as the standard for combined queries
   - Add comments in `useMemoryNetwork` explaining why sequential calls are necessary (if they truly are)

---

## Patterns to Celebrate

The codebase shows awareness of waterfall dangers:

1. **`searchMemoriesWithDetails`** - Excellent consolidation of search + details into single call
2. **`useSubjectGraph`** - Single lightweight API call for graph data
3. **Context providers** (ServicesProvider, ConversationProvider) - Queries initialized once, shared across components
4. **Comments in code** - E.g., `"// Single combined API call - no waterfall!"`

---

## Closing Meditation

_"The wise developer asks not 'can these queries run in parallel?' but rather 'must they run in sequence?' Only when data truly depends on prior data should the stream be dammed. Otherwise, let all waters flow together, reaching their destination in harmony."_

---

**Audit completed**: January 2026
**Auditor**: Cascade Watanabe
**Severity Summary**:

- 2 Moderate waterfalls (useModelPreferences, useMemoryNetwork)
- 1 Minor waterfall (useTopSubjectsMemories fallback)
- 0 Critical waterfalls (authentication guards are appropriate)
