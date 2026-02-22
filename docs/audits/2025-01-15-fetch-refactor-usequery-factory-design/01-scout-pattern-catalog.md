# Scout Report: Fetch Refactor & useQuery Factory Design

**Auditor**: Scout
**Date**: 2025-01-15
**Focus**: Inventory of fetch calls needing refactor and useQuery boilerplate patterns

---

## Executive Summary

This audit catalogs all fetch calls in the codebase and documents the repetitive patterns in useQuery hooks that could benefit from a factory design. The findings reveal:

1. **5 fetch calls NOT using fetchWithDittoHeaders** - these need refactoring
2. **18 useQuery/createQuery instances** with significant boilerplate duplication
3. **Common patterns** that could be abstracted into a factory

---

## Part 1: Fetch Call Inventory

### Fetch Calls Using `fetchWithDittoHeaders` (Compliant - 23 locations)

| File                                                                              | Line                   | Usage     |
| --------------------------------------------------------------------------------- | ---------------------- | --------- |
| `src/api/services.ts`                                                             | 32                     | API call  |
| `src/api/bucket.ts`                                                               | 20                     | API call  |
| `src/api/getSingleMemory.ts`                                                      | 11                     | API call  |
| `src/api/personalitySync.ts`                                                      | 44, 79, 169            | API calls |
| `src/api/subscriptions.ts`                                                        | 29                     | API call  |
| `src/api/userPreferences.ts`                                                      | 31                     | API call  |
| `src/api/LLM.ts`                                                                  | 28, 59                 | API calls |
| `src/api/userDrafts.ts`                                                           | 20, 54                 | API calls |
| `src/api/createUser.ts`                                                           | 20                     | API call  |
| `src/api/getUser.ts`                                                              | 66                     | API call  |
| `src/api/modelServices.ts`                                                        | 15                     | API call  |
| `src/api/memories.ts`                                                             | 65, 175, 271           | API calls |
| `src/api/updateUserName.ts`                                                       | 19                     | API call  |
| `src/api/readAloud.ts`                                                            | 11                     | API call  |
| `src/api/tos.ts`                                                                  | 38, 76, 123            | API calls |
| `src/api/userContent.ts`                                                          | 72, 120, 246, 286, 316 | API calls |
| `src/api/kg.ts`                                                                   | 67, 109, 200, 346      | API calls |
| `src/api/appPreferences.ts`                                                       | 13, 52                 | API calls |
| `src/components/modals/PersonalityAssessments/hooks/usePersonalityAssessments.ts` | 110                    | API call  |
| `src/lib/prefetchQueries.ts`                                                      | 96                     | API call  |

### Fetch Calls NOT Using `fetchWithDittoHeaders` (Need Refactoring - 5 locations)

| File                                   | Line | Current Usage                                                             | Issue                                         |
| -------------------------------------- | ---- | ------------------------------------------------------------------------- | --------------------------------------------- |
| `src/api/userContent.ts`               | 165  | `fetch(imageData)`                                                        | Converts base64 to blob - internal, OK        |
| `src/api/userContent.ts`               | 186  | `fetch(presignedResponse.uploadURL, {...})`                               | S3 presigned upload - external, OK            |
| `src/hooks/useConversationHistory.tsx` | 122  | `fetch(url.toString(), { headers: { Authorization: \`Bearer ${tok}\` }})` | **NEEDS REFACTOR** - Missing Ditto headers    |
| `src/lib/fetch-event-source/fetch.ts`  | 108  | Internal SSE library                                                      | Internal implementation, OK                   |
| `src/hooks/useUserAvatar.tsx`          | 85   | `fetch(url, {...})`                                                       | Caching avatar to SW cache - external URL, OK |

### Priority Refactor Target

**`src/hooks/useConversationHistory.tsx:122`** - This is a direct API call to `/api/v2/users/{uid}/conversations` that manually constructs headers but is missing:

- `X-Device-ID`
- `X-App-Version`
- `X-Platform`
- `X-Email`

This should use `fetchWithDittoHeaders` with a callback URL builder.

---

## Part 2: useQuery Pattern Catalog

### All useQuery/createQuery Instances

| Hook File                      | Query Key                            | Auth Check                                             | Zod Validation    | fetchWithDittoHeaders              |
| ------------------------------ | ------------------------------------ | ------------------------------------------------------ | ----------------- | ---------------------------------- |
| `useUser.tsx`                  | `["user", uid]`                      | `enabled: !!authUser()?.uid`                           | Yes (UserSchema)  | Via getUser()                      |
| `useMemoryCount.tsx`           | `["memory-count", uid]`              | `enabled: !!user()?.uid`                               | Yes               | Via getConversationCount()         |
| `useMemoryNetwork.tsx`         | `queryKeys.memoryNetwork.*`          | `enabled: !!...id && !!user()?.uid`                    | Via API           | Via API functions                  |
| `usePromptStorage.tsx`         | `["promptStorage", uid]`             | `enabled: !!user()`                                    | No (returns raw)  | Via getPromptDraft()               |
| `useWhatsNewPreferences.tsx`   | `["whatsNewDismissedVersions", uid]` | `enabled: !!userID()`                                  | No                | Via getWhatsNewDismissedVersions() |
| `useTermsOfService.ts`         | `["termsOfService", version]`        | None for TOS doc                                       | Yes               | Via fetchTermsOfService()          |
| `useTermsOfService.ts`         | `["tosStatus", uid]`                 | `enabled: !!userId`                                    | Yes               | Via checkTOSAcceptanceStatus()     |
| `useToken.tsx`                 | `["firebase-token", uid]`            | `enabled: !!user()`                                    | No (token string) | N/A (Firebase)                     |
| `usePersonalitySyncStatus.tsx` | `["personalityJobStatus", uid]`      | `enabled: !!userID`                                    | Yes               | Via getPersonalityJobStatus()      |
| `usePersonalitySyncStatus.tsx` | `["personalityLastSync", uid]`       | `enabled: !!userID`                                    | Yes               | Via getPersonalityLastSync()       |
| `useTopSubjects.ts`            | `["top-subjects", uid]`              | `enabled: !!user()?.uid`                               | Via API           | Via getTopSubjects()               |
| `useSubjectGraph.ts`           | `subjectGraphKeys.graph(uid, limit)` | `enabled: !!user()?.uid`                               | Yes               | Via getTopMemorySubjects()         |
| `useMemoriesSearch.ts`         | `memoriesKeys.search(uid, queries)`  | `enabled: !!user()?.uid && queries.length > 0`         | Yes               | Via searchMemoriesWithDetails()    |
| `useLLMModelDetails.ts`        | `["llmModel", modelId, uid]`         | `enabled: !!modelId() && !!user()`                     | Via API           | Via getLLMModel()                  |
| `useSubscriptionTiers.tsx`     | `["subscriptionTiers"]`              | None                                                   | Yes               | Via getSubscriptionTiers()         |
| `useUserAvatar.tsx`            | `["avatar", photoURL]`               | Implicit via photoURL                                  | No (returns URL)  | No (external URL)                  |
| `useConversationHistory.tsx`   | `["conversations", uid]`             | `enabled: !!user()?.uid`                               | No                | **NO - Direct fetch**              |
| `usePersonalityAssessments.ts` | `personalityKeys.assessments(uid)`   | `enabled: !!userId()`                                  | Yes (Zod schemas) | Yes                                |
| `SendMessage.tsx`              | `["stream-status", uid]`             | `enabled: !!authUser()?.uid && !isLocalStreamActive()` | Via API           | Via getStreamStatus()              |

### Common Boilerplate Patterns Identified

#### Pattern 1: Auth-Gated Query with userId in Key

```typescript
// Repeated 14+ times across hooks
const { user } = useAuth()

const query = useQuery(() => ({
  queryKey: ["some-key", user()?.uid],
  queryFn: async () => {
    if (!user()?.uid) throw new Error("User not authenticated")
    const result = await someApiCall()
    if (result instanceof Error) throw result
    return result
  },
  enabled: !!user()?.uid,
  staleTime: SOME_TIME,
}))
```

#### Pattern 2: Result Type Error Handling

```typescript
// Repeated in nearly every API function
const result = await apiCall()
if (result.err) {
  throw new Error(result.err)
}
if (!result.ok) {
  throw new Error("No data returned")
}
return result.ok
```

#### Pattern 3: Getter-Based Return Objects (SolidJS Reactivity)

```typescript
// Repeated in 10+ hooks for SolidJS reactivity preservation
return {
  get data() {
    return query.data ?? null
  },
  get isLoading() {
    return query.isLoading
  },
  get error() {
    return query.error?.message ?? null
  },
  refetch: query.refetch,
}
```

#### Pattern 4: Zod Validation in queryFn

```typescript
// Embedded in queryFn rather than centralized
const rawData: unknown = await response.json()
const validated = SomeSchema.safeParse(rawData)
if (!validated.success) {
  console.error("Validation error:", validated.error)
  throw new Error("Invalid response from server")
}
return validated.data
```

---

## Part 3: Existing Utilities Analysis

### `src/lib/fetch.ts` - fetchWithDittoHeaders

**Capabilities**:

- Waits for Firebase auth state
- Auto-injects headers: `X-Device-ID`, `X-App-Version`, `X-Platform`, `Authorization`, `X-Email`
- Supports URL callback `(userID: string) => string` for user-scoped endpoints
- Returns 401 Response for unauthenticated callback URLs

**Limitation**: Still requires manual error handling and Zod validation at call site.

### `src/lib/queryClient.ts`

**Configuration**:

- 1 hour staleTime/gcTime defaults
- IndexedDB persistence via `createAsyncStoragePersister`
- `refetchOnWindowFocus: false`
- `retry: 1`

### `src/lib/queryKeys.ts`

**Status**: Partial coverage - some hooks use centralized keys, others define locally:

| Centralized in queryKeys.ts                        | Defined Locally                        |
| -------------------------------------------------- | -------------------------------------- |
| user, modelPreferences, memoryCount, promptStorage | conversations (useConversationHistory) |
| topSubjects, personalitySync, llmModels            | stream-status (SendMessage)            |
| services, subscription, termsOfService             | firebase-token (useToken)              |
| whatsNew, memoryNetwork                            | avatar (useUserAvatar)                 |
|                                                    | personalityJobStatus/LastSync          |
|                                                    | whatsNewDismissedVersions              |
|                                                    | personality assessments                |

### `src/lib/prefetchQueries.ts`

**Pattern**: Duplicates query configuration for prefetching:

```typescript
queryClient.prefetchQuery({
  queryKey: ["user", uid],
  queryFn: async () => {
    const result = await getUser()
    if (result.err) throw new Error(result.err)
    return result.ok
  },
  staleTime: TEN_MINUTES_MS,
})
```

This creates sync issues when hooks have different staleTime values.

---

## Part 4: Boilerplate Metrics

### Lines of Repeated Code (Estimated)

| Pattern                       | Occurrences | Lines Each | Total          |
| ----------------------------- | ----------- | ---------- | -------------- |
| Auth check + enabled guard    | 14          | 3-5        | ~60            |
| Result error handling         | 14          | 4-6        | ~70            |
| Getter-based returns          | 10          | 8-12       | ~100           |
| Zod validation in queryFn     | 8           | 6-8        | ~56            |
| **Total Potential Reduction** |             |            | **~286 lines** |

---

## Part 5: Recommendations for Architects

### Immediate Refactor (Low Risk)

1. Convert `useConversationHistory.tsx:122` to use `fetchWithDittoHeaders`

### Factory Design Considerations

1. **Query Factory** that handles:
   - Auth-gated queries with automatic `enabled: !!user()?.uid`
   - Result type unwrapping (`result.err` -> throw, `result.ok` -> return)
   - Optional Zod schema validation
   - Consistent staleTime/gcTime configuration

2. **Centralized Query Key Registry**:
   - Move all scattered query key definitions to `queryKeys.ts`
   - Ensure prefetchQueries uses same keys as hooks

3. **Typed API Client Pattern**:
   - Consider a `createApiQuery<TInput, TOutput>` that combines:
     - `fetchWithDittoHeaders`
     - Zod validation
     - Query configuration
     - Error handling

### Files to Examine for Architecture Design

- `/Users/peyton/code/ditto/ditto-app/src/lib/fetch.ts` (extend?)
- `/Users/peyton/code/ditto/ditto-app/src/lib/queryClient.ts` (shared config)
- `/Users/peyton/code/ditto/ditto-app/src/lib/queryKeys.ts` (centralize)
- `/Users/peyton/code/ditto/ditto-app/src/hooks/useUser.tsx` (reference pattern)
- `/Users/peyton/code/ditto/ditto-app/src/api/getUser.ts` (API pattern)

---

## Appendix: Files Examined

```
src/lib/fetch.ts
src/lib/queryClient.ts
src/lib/queryKeys.ts
src/lib/prefetchQueries.ts
src/hooks/useAuth.tsx
src/hooks/useUser.tsx
src/hooks/useMemoryCount.tsx
src/hooks/useMemoryNetwork.tsx
src/hooks/usePromptStorage.tsx
src/hooks/useWhatsNewPreferences.tsx
src/hooks/useTermsOfService.ts
src/hooks/useToken.tsx
src/hooks/usePersonalitySyncStatus.tsx
src/hooks/useTopSubjects.ts
src/hooks/useSubjectGraph.ts
src/hooks/useMemoriesSearch.ts
src/hooks/useLLMModelDetails.ts
src/hooks/useSubscriptionTiers.tsx
src/hooks/useUserAvatar.tsx
src/hooks/useConversationHistory.tsx
src/components/SendMessage.tsx
src/components/modals/PersonalityAssessments/hooks/usePersonalityAssessments.ts
src/api/userContent.ts
src/api/getUser.ts
src/api/memories.ts
```
