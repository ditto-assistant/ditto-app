# Fix Plan: Stream's Data Loading & Waterfall Findings

**Source Audit**: stream-data-loading-audit.md
**Planner**: Planner-Stream
**Date**: 2025-01-15

---

## Summary

| Severity    | Findings | Files | Est. LOC Changes |
| ----------- | -------- | ----- | ---------------- |
| 🔴 Critical | 1        | 1     | 30               |
| 🟠 High     | 1        | 1     | 25               |
| 🟡 Medium   | 1        | 1     | 15               |

**Total Files**: 2
**Total Est. LOC**: ~70
**Recommended Workers**: 1

---

## Work Packages

### Package 1: Query Waterfall Elimination in useModelPreferences

**Files**:

- `/Users/peyton/code/ditto/ditto-app/src/hooks/useModelPreferences.tsx`

**Findings Addressed**:

1. **Query Waterfall in useModelPreferences** (🔴 Critical)
   - **Location**: `useModelPreferences.tsx:76`
   - **Issue**: `enabled: !!user() && !userQuery.isLoading` creates a sequential dependency chain. The preferences query waits for the user query to complete before starting, adding 200-500ms delay.

   **Current Code** (lines 30-78):

   ```typescript
   const preferences = useQuery(() => ({
     queryKey: ["modelPreferences", user()?.uid],
     queryFn: () => {
       // Return default preferences if no user
       if (!user()?.uid) return DEFAULT_PREFERENCES

       // Start with defaults
       let modelPreferences = { ...DEFAULT_PREFERENCES }

       // Add API preferences if available
       if (userQuery.data?.preferences) {
         // ... builds preferences from userQuery.data
       }

       return modelPreferences
     },
     // THIS CREATES A WATERFALL - waits for userQuery to finish
     enabled: !!user() && !userQuery.isLoading, // Line 76
     placeholderData: (prev) => prev as ModelPreferences | undefined,
   }))
   ```

   **Analysis**: The `useModelPreferences` hook doesn't actually need to be a separate query - it's purely derived data from `userQuery.data`. The preferences are computed from `userQuery.data.preferences`, which is already cached. Converting this to a `createMemo` eliminates the waterfall entirely.

   **Fix (Convert to Memo - Preferred)**:

   Replace the `useQuery` with a `createMemo` that derives preferences directly from `userQuery.data`:

   ```typescript
   import { createMemo } from "solid-js"

   export function useModelPreferences() {
     const { user } = useAuth()
     const queryClient = useQueryClient()
     const userQuery = useUser()

     // Derive preferences directly from user data - NO separate query needed
     const preferences = createMemo(() => {
       // Return default preferences if user data not loaded
       if (userQuery.isLoading || !userQuery.data) {
         return DEFAULT_PREFERENCES
       }

       // Start with defaults
       let modelPreferences = { ...DEFAULT_PREFERENCES }

       // Add API preferences if available
       if (userQuery.data.preferences) {
         const prefs = userQuery.data.preferences

         if (prefs.preferredModels) {
           if (prefs.preferredModels.mainModel) {
             modelPreferences.mainModel = prefs.preferredModels.mainModel
           }
         }

         if (prefs.memory) {
           modelPreferences.memory = {
             ...modelPreferences.memory,
             ...prefs.memory,
           }

           if (
             modelPreferences.memory.longTermMemoryChain &&
             modelPreferences.memory.longTermMemoryChain.length >
               MEMORY_CONFIG.longTerm.maxChainLength
           ) {
             modelPreferences.memory.longTermMemoryChain =
               modelPreferences.memory.longTermMemoryChain.slice(
                 0,
                 MEMORY_CONFIG.longTerm.maxChainLength
               )
           }
         }
       }

       return modelPreferences
     })

     // ... mutation remains the same, but update onMutate/onSuccess to use userQuery cache directly
   ```

   **Return Value Changes**:

   ```typescript
   return {
     get preferences() {
       return preferences() // Now calling the memo accessor
     },
     updatePreferences: mutation.mutate,
     get isLoading() {
       return userQuery.isLoading // Only depends on userQuery now
     },
     // ... rest unchanged
   }
   ```

   **Mutation Optimistic Update Changes**:
   The mutation's `onMutate` and `onSuccess` need adjustment since there's no longer a separate `["modelPreferences", uid]` cache:

   ```typescript
   onMutate: async (newPreferences) => {
     await queryClient.cancelQueries({
       queryKey: ["user", user()?.uid],
     })

     // Snapshot current user for rollback
     const previousUser = queryClient.getQueryData(["user", user()?.uid])

     // Optimistically update the user cache with new preferences
     queryClient.setQueryData(
       ["user", user()?.uid],
       (old: User | undefined) => {
         if (!old) return old
         return {
           ...old,
           preferences: {
             ...old.preferences,
             preferredModels: newPreferences.mainModel
               ? { mainModel: newPreferences.mainModel }
               : old.preferences?.preferredModels,
             memory: newPreferences.memory
               ? { ...old.preferences?.memory, ...newPreferences.memory }
               : old.preferences?.memory,
           },
         }
       }
     )

     return { previousUser }
   },
   ```

   - **Lines Changed**: ~30
   - **Risk Level**: Medium - requires careful testing of optimistic updates
   - **Verification**:
     - Check network timeline shows no sequential delay after user query completes
     - Verify preferences are immediately available when user data loads
     - Test optimistic updates still work (model switching in settings)

---

### Package 2: Conversation History Prefetch

**Files**:

- `/Users/peyton/code/ditto/ditto-app/src/lib/prefetchQueries.ts`

**Findings Addressed**:

1. **Conversation History Not Prefetched** (🟠 High)
   - **Location**: `prefetchQueries.ts` - missing prefetch
   - **Issue**: The most critical data for page load (conversation history) waits until `ConversationProvider` mounts and `useInfiniteQuery` fires. This adds 300-800ms delay after auth completes.

   **Current State**: No conversation prefetch in `prefetchQueries.ts`

   **Fix (Add Conversation Prefetch)**:

   Add to `prefetchQueries.ts` after the user prefetch. Note: This uses `prefetchInfiniteQuery` since conversations use infinite pagination.

   ```typescript
   import { getToken } from "@/hooks/useAuth" // Need to import or use a different approach

   // ... existing imports ...

   export function prefetchQueries(
     uid: string,
     getToken: () => Promise<string | undefined>
   ) {
     const prefetch = () => {
       // ... existing prefetches ...

       // Conversation history - most critical for page load
       // Uses prefetchInfiniteQuery since conversations use infinite pagination
       queryClient.prefetchInfiniteQuery({
         queryKey: ["conversations", uid],
         queryFn: async ({ pageParam }) => {
           const tok = await getToken()
           if (!tok) {
             throw new Error("No token found")
           }
           const url = new URL(`${BASE_URL}/api/v2/users/${uid}/conversations`)
           url.searchParams.set("limit", "5")
           if (pageParam) {
             url.searchParams.set("cursor", pageParam as string)
           }
           const response = await fetch(url.toString(), {
             headers: {
               Authorization: `Bearer ${tok}`,
             },
           })
           if (!response.ok) {
             throw new Error("Failed to fetch conversations")
           }
           return response.json()
         },
         initialPageParam: "",
         staleTime: 5 * 60 * 1000, // Match useConversationHistory staleTime
       })
     }

     // ... rest unchanged
   }
   ```

   **Import Changes**:

   ```typescript
   import { BASE_URL } from "@/firebaseConfig"
   ```

   **Signature Change**: The function now requires `getToken` to be passed in:

   ```typescript
   export function prefetchQueries(
     uid: string,
     getToken: () => Promise<string | undefined>
   )
   ```

   **Caller Update Required**: Where `prefetchQueries` is called, pass `getToken`:

   ```typescript
   // In AuthProvider or wherever prefetchQueries is called
   prefetchQueries(user.uid, getToken)
   ```

   - **Lines Changed**: ~25
   - **Risk Level**: Low - additive change, non-breaking
   - **Dependencies**: Need to update the call site to pass `getToken`
   - **Verification**:
     - Check network timeline shows conversation request starts immediately after auth
     - Verify `HomeScreen` shows conversations without loading state (or much shorter loading)
     - Ensure cache keys match: `["conversations", uid]` in both locations

---

### Package 3: Stream Status Prefetch (Optional)

**Files**:

- `/Users/peyton/code/ditto/ditto-app/src/lib/prefetchQueries.ts`

**Findings Addressed**:

1. **Stream Status Query Could Be Prefetched** (🟡 Medium)
   - **Location**: Currently in `SendMessage.tsx:142-148`, could be added to `prefetchQueries.ts`
   - **Issue**: When a user returns to the app during an active stream, there's a 100-300ms delay before the streaming UI re-activates.

   **Current Code** (SendMessage.tsx lines 142-148):

   ```typescript
   const streamStatusQuery = useQuery(() => ({
     queryKey: ["stream-status", authUser()?.uid],
     queryFn: () => getStreamStatus(authUser()!.uid),
     enabled: !!authUser()?.uid && !isWaitingForResponse(),
     placeholderData: { isStreaming: false },
     staleTime: 0,
   }))
   ```

   **Fix (Add Stream Status Prefetch)**:

   Add to `prefetchQueries.ts`:

   ```typescript
   import { getStreamStatus } from "@/api/getStreamStatus" // Need to verify import path

   // Stream status - helps resume UI faster when returning during active stream
   queryClient.prefetchQuery({
     queryKey: ["stream-status", uid],
     queryFn: () => getStreamStatus(uid),
     staleTime: 0, // Always fetch fresh
   })
   ```

   - **Lines Changed**: ~15
   - **Risk Level**: Low - additive change
   - **Priority**: Lower than Package 1 and 2, can be deferred
   - **Verification**:
     - Open app during active stream
     - Verify streaming indicator appears faster than before

---

## Dependencies Between Packages

```
Package 1 (Critical) ──────> No dependencies
                              Can be done independently

Package 2 (High) ──────────> Requires getToken to be accessible
                              Must update call site of prefetchQueries

Package 3 (Medium) ────────> Can be combined with Package 2
                              Same file modification
```

**Recommended Order**:

1. Package 1 - Highest impact, eliminates query waterfall
2. Package 2 - Second highest impact, may need call site updates
3. Package 3 - Optional, can be combined with Package 2 or deferred

---

## Verification Checklist

### Package 1: Query Waterfall Elimination

- [ ] `useModelPreferences` no longer has `enabled: !userQuery.isLoading` dependency
- [ ] Preferences derived via `createMemo` from `userQuery.data`
- [ ] Optimistic updates still work (test model switching in Settings)
- [ ] No regression in preference loading behavior

### Package 2: Conversation History Prefetch

- [ ] `prefetchInfiniteQuery` added for `["conversations", uid]`
- [ ] Query key matches `useConversationHistory.tsx` exactly
- [ ] `getToken` passed correctly to `prefetchQueries`
- [ ] Conversations appear faster on initial page load (measure with DevTools)

### Package 3: Stream Status Prefetch

- [ ] Stream status prefetch added to `prefetchQueries.ts`
- [ ] Streaming indicator appears faster when returning to app during stream

### General

- [ ] Build succeeds: `bun run build`
- [ ] No TypeScript errors
- [ ] Network timeline shows parallel requests (no sequential blocking)
- [ ] Page load time improved (target: 200-500ms reduction)

---

## Alternative Approaches Considered

### For Package 1 (Query Waterfall):

**Alternative A: Prefetch modelPreferences separately**

```typescript
// In prefetchQueries.ts
queryClient.prefetchQuery({
  queryKey: ["modelPreferences", uid],
  queryFn: async () => {
    const result = await getUser()
    if (result.err) throw new Error(result.err)
    return buildPreferencesFromUser(result.ok)
  },
  staleTime: TEN_MINUTES_MS,
})
```

**Why memo approach is preferred**:

- Simpler architecture - preferences are pure derivation from user data
- No additional network request
- No cache synchronization needed between user and preferences
- Eliminates entire concept of "preferences query" - it's just a computed value

**Alternative B: Remove `enabled` check, handle undefined**

```typescript
enabled: !!user(),  // Remove userQuery.isLoading check
// Then handle undefined userQuery.data in queryFn
```

**Why this is not preferred**:

- Still requires separate query
- Still has cache synchronization complexity
- Doesn't solve fundamental issue that preferences are derived data

---

## Risk Assessment

| Package | Risk                                     | Mitigation                                   |
| ------- | ---------------------------------------- | -------------------------------------------- |
| 1       | Medium - Changes optimistic update logic | Thorough testing of Settings model switching |
| 2       | Low - Additive prefetch                  | Verify cache keys match exactly              |
| 3       | Low - Additive prefetch                  | Can skip if time-constrained                 |

---

_Plan created by Planner-Stream_

---

## Review Results

**Reviewer**: Reviewer-Stream
**Date**: 2025-01-15
**Overall Status**: ✅ All Fixed (Critical and High findings addressed)

### Finding Status

| Finding                       | Severity    | Status   | Notes                                                          |
| ----------------------------- | ----------- | -------- | -------------------------------------------------------------- |
| useModelPreferences waterfall | 🔴 Critical | ✅ Fixed | Converted to `createMemo`, no longer uses dependent `useQuery` |
| Conversation history prefetch | 🟠 High     | ✅ Fixed | `prefetchInfiniteQuery` added with correct query key           |
| Stream status prefetch        | 🟡 Medium   | N/A      | Not implemented (optional, lower priority)                     |

### Implementation Verification

**useModelPreferences.tsx**:

- [x] No `useQuery` for preferences (removed - now uses `createMemo`)
- [x] Uses `createMemo` to derive preferences (line 30)
- [x] Memo correctly returns `DEFAULT_PREFERENCES` when loading (lines 32-34)
- [x] Mutation's `onMutate` updates `["user", uid]` cache (lines 110-139)
- [x] Mutation's `onError` rollbacks `["user", uid]` cache (lines 147-153)
- [x] Return statement calls `preferences()` (memo accessor) (line 165)

**prefetchQueries.ts**:

- [x] Has `prefetchInfiniteQuery` for conversations (lines 91-115)
- [x] Query key is `["conversations", uid]` (line 92) - matches `conversationKeys.list(uid)` in useConversationHistory.tsx
- [x] Has correct `getToken` parameter handling (line 35, used at line 94)
- [x] Uses correct `initialPageParam: ""` (line 113)
- [x] staleTime is `FIVE_MINUTES_MS` (5 min) - matches useConversationHistory (line 114)

**useAuth.tsx**:

- [x] Passes `getToken` to `prefetchQueries` correctly (line 54: `prefetchQueries(firebaseUser.uid, () => firebaseUser.getIdToken())`)

### Verification Tests Run

- Lint: `bun lint` -> **PASS** (268 files checked, no issues)
- Build: `bun run build` -> **PASS** (built in 5.84s)

### Regressions Detected

None

### Additional Notes

1. **Query Waterfall Elimination**: The fix is clean and follows the recommended approach exactly. The `createMemo` pattern:
   - Eliminates the sequential dependency (`enabled: !!user() && !userQuery.isLoading`)
   - Returns `DEFAULT_PREFERENCES` during loading (safe default)
   - Derives preferences directly from `userQuery.data` when available

2. **Conversation Prefetch**: The implementation matches the useConversationHistory hook exactly:
   - Query key: `["conversations", uid]`
   - API endpoint: `/api/v2/users/${uid}/conversations`
   - Parameters: `limit=5`, `cursor` for pagination
   - staleTime: 5 minutes

3. **getToken Passing**: The approach of passing `() => firebaseUser.getIdToken()` directly from the Firebase user object in onAuthStateChanged is elegant - it avoids any race conditions and ensures the token is always fresh.

---

_Reviewed by Reviewer-Stream_
