# Caching Audit - Cache Cassidy

_Howdy partner. I've been ridin' through this here codebase, checkin' every cache like it's gold in my saddlebag. Let me tell ya what I found._

## Summary

Well, I'll be! This codebase has some mighty fine cache wranglin' in places, but there's also some outlaws runnin' loose without proper staleTime - like sheriffs without badges. The good news is y'all got a solid IndexedDB persistence layer settin' up camp in `queryClient.ts` with sensible 1-hour defaults. But some queries are ridin' solo without that protection, and a few query keys are more scattered than tumbleweeds in a dust storm.

**The Good:**

- Global defaults of 1-hour staleTime/gcTime in the QueryClient
- IndexedDB persistence with smart dehydration (excludin' conversations)
- Query key factories in `useSubjectGraph.ts` and `useMemoriesSearch.ts` - proper cattle branding!
- Thoughtful cache invalidation strategies in mutations

**The Concerning:**

- Inconsistent query key patterns across hooks
- Several queries without explicit staleTime (relying on defaults)
- No centralized query key factory for all queries
- Potential cache key collisions with inline key construction
- Some refetchInterval polling that might be excessive

## Query Key Patterns

### The Outlaws - Inline Keys Without Factories

| Hook                           | Query Key                                 | Issues                                     |
| ------------------------------ | ----------------------------------------- | ------------------------------------------ |
| `useUser.tsx`                  | `["user", authUser()?.uid]`               | No factory, inline construction            |
| `useModelPreferences.tsx`      | `["modelPreferences", user()?.uid]`       | Duplicated in 3 places                     |
| `useConversationHistory.tsx`   | `["conversations", user()?.uid]`          | Inconsistent - sometimes includes `tok()`  |
| `useMemoryCount.tsx`           | `["memory-count", user()?.uid]`           | Duplicated in invalidation calls           |
| `usePromptStorage.tsx`         | `["promptStorage", user()?.uid]`          | No factory                                 |
| `useTopSubjects.ts`            | `["top-subjects", user()?.uid]`           | No factory, duplicated                     |
| `usePersonalitySyncStatus.tsx` | `["personalityJobStatus", userID]`        | No factory                                 |
| `usePersonalitySyncStatus.tsx` | `["personalityLastSync", userID]`         | No factory                                 |
| `useLLMModelDetails.ts`        | `["llmModel", modelId(), user()?.uid]`    | No factory, unusual key order              |
| `useUserAvatar.tsx`            | `["avatar", photoURL()]`                  | No factory                                 |
| `useWhatsNewPreferences.tsx`   | `["whatsNewDismissedVersions", userID()]` | No factory                                 |
| `useServices.tsx`              | `["promptModels", userId()]`              | No factory                                 |
| `useServices.tsx`              | `["imageModels", userId()]`               | No factory                                 |
| `useSubscriptionTiers.tsx`     | `["subscriptionTiers"]`                   | No userID - shared globally (intentional?) |
| `useTermsOfService.ts`         | `["termsOfService", version]`             | No factory                                 |
| `useTermsOfService.ts`         | `["tosStatus", userId]`                   | No factory                                 |

### The Law-Abiding Citizens - Factory Patterns

**`useSubjectGraph.ts`** - A model citizen:

```typescript
export const subjectGraphKeys = {
  all: ["subject-graph"] as const,
  graph: (userID: string, limit: number) =>
    [...subjectGraphKeys.all, "data", userID, limit] as const,
  subject: (userID: string, subjectId: string) =>
    [...subjectGraphKeys.all, "subject", userID, subjectId] as const,
  memory: (userID: string, pairId: string) =>
    [...subjectGraphKeys.all, "memory", userID, pairId] as const,
}
```

**`useMemoriesSearch.ts`** - Another fine specimen:

```typescript
export const memoriesKeys = {
  all: ["memories"] as const,
  search: (userID: string, queries: string[]) =>
    [
      ...memoriesKeys.all,
      "search",
      userID,
      [...queries].sort().join("|"),
    ] as const,
  byId: (userID: string, pairID: string) =>
    [...memoriesKeys.all, "byId", userID, pairID] as const,
  topSubjectsMemories: (
    userID: string,
    subjectIds: string[],
    hasFallback: boolean
  ) =>
    [
      ...memoriesKeys.all,
      "top-subjects",
      userID,
      [...subjectIds].sort().join("|"),
      hasFallback ? "with-fallback" : "no-fallback",
    ] as const,
}
```

### Potential Cache Key Collisions

**Problem in `useConversationHistory.tsx`:**

```typescript
// Line 98 - Query uses:
queryKey: ["conversations", user()?.uid]

// Line 144 - Invalidation uses:
queryKey: ["conversations", user()?.uid, tok()][
  // Line 247 - Cache update uses:
  ("conversations", user()?.uid, tok())
]
```

These keys don't match! The query won't be properly invalidated or updated because the invalidation/update keys include `tok()` but the query key doesn't.

## Stale Time Analysis

### Queries With Explicit staleTime

| Hook                                 | staleTime | gcTime  | Assessment                                |
| ------------------------------------ | --------- | ------- | ----------------------------------------- |
| `useSubjectGraph.ts` (all 3 queries) | 10 min    | 10 min  | Reasonable for graph data                 |
| `useMemoriesSearch.ts`               | 1 hour    | 1 hour  | Good for search results                   |
| `useTopSubjects.ts`                  | 1 hour    | 1 hour  | Good, also disabled refetch triggers      |
| `useConversationHistory.tsx`         | 5 min     | default | Reasonable, conversations change often    |
| `useUser.tsx`                        | 10 min    | default | Good for user profile                     |
| `usePromptStorage.tsx`               | 60 sec    | default | Short - prevents stale data during typing |
| `useUserAvatar.tsx`                  | 1 hour    | default | Good, avatars rarely change               |
| `useMemoryCount.tsx`                 | 1 hour    | 1 hour  | Good, invalidated on memory events        |
| `useWhatsNewPreferences.tsx`         | 5 min     | default | Reasonable                                |
| `useTermsOfService.ts` (TOS)         | 24 hours  | default | Excellent - TOS is immutable              |
| `useTermsOfService.ts` (status)      | default   | default | Relies on global 1-hour default           |

### Queries Using Default staleTime (1 hour from QueryClient)

| Hook                           | Query               | Concern                                    |
| ------------------------------ | ------------------- | ------------------------------------------ |
| `useModelPreferences.tsx`      | Model preferences   | No explicit - relies on default            |
| `usePersonalitySyncStatus.tsx` | Job status          | Uses refetchInterval instead (5s polling!) |
| `usePersonalitySyncStatus.tsx` | Last sync           | Uses refetchInterval (30s polling)         |
| `useLLMModelDetails.ts`        | LLM model           | No explicit staleTime                      |
| `useServices.tsx`              | Prompt/Image models | No explicit staleTime                      |
| `useSubscriptionTiers.tsx`     | Subscription tiers  | No explicit - could be very long           |

### Polling Concerns

**`usePersonalitySyncStatus.tsx`:**

```typescript
// Job status polls every 5 seconds - aggressive!
refetchInterval: 5000

// Last sync polls every 30 seconds
refetchInterval: 30000
```

This polling runs continuously while the component is mounted. Consider:

- Using WebSocket/SSE for real-time updates instead
- Only polling when a job is actually in progress
- Stopping polling after job completion

## Cache Strategy Recommendations

### 1. Create a Centralized Query Key Factory

Round up all them scattered keys into one corral:

```typescript
// src/lib/queryKeys.ts
export const queryKeys = {
  // User-related
  user: {
    all: ["user"] as const,
    detail: (uid: string) => [...queryKeys.user.all, uid] as const,
    preferences: (uid: string) =>
      [...queryKeys.user.all, "preferences", uid] as const,
    avatar: (photoURL: string) => ["avatar", photoURL] as const,
  },

  // Conversations
  conversations: {
    all: ["conversations"] as const,
    list: (uid: string) => [...queryKeys.conversations.all, uid] as const,
  },

  // Memory-related
  memory: {
    all: ["memory"] as const,
    count: (uid: string) => [...queryKeys.memory.all, "count", uid] as const,
  },

  // Models/Services
  models: {
    all: ["models"] as const,
    prompt: (uid: string) => [...queryKeys.models.all, "prompt", uid] as const,
    image: (uid: string) => [...queryKeys.models.all, "image", uid] as const,
    detail: (modelId: string, uid: string) =>
      [...queryKeys.models.all, "detail", modelId, uid] as const,
  },

  // Re-export existing factories
  ...subjectGraphKeys,
  ...memoriesKeys,
} as const
```

### 2. Fix the Conversation Cache Key Mismatch

```typescript
// Before (broken):
queryKey: ["conversations", user()?.uid]
// invalidation uses: ["conversations", user()?.uid, tok()]

// After (fixed):
queryKey: conversationKeys.list(user()?.uid ?? "")
// All invalidations/updates use the same factory
```

### 3. Add Explicit staleTime to Key Queries

```typescript
// useSubscriptionTiers - tiers rarely change
staleTime: 24 * 60 * 60 * 1000, // 24 hours
gcTime: 24 * 60 * 60 * 1000,

// useLLMModelDetails - model metadata is stable
staleTime: 60 * 60 * 1000, // 1 hour

// useServices - service list is stable
staleTime: 30 * 60 * 1000, // 30 minutes
```

### 4. Implement Smart Polling for Personality Sync

```typescript
// Only poll when job is in progress
const isJobActive = () => data?.status === "processing"

return useQuery(() => ({
  queryKey: ["personalityJobStatus", userID],
  queryFn: ...,
  refetchInterval: isJobActive() ? 5000 : false, // Stop polling when done
}))
```

### 5. Consider Cache-First for Static Data

For rarely-changing data like subscription tiers and TOS:

```typescript
// Already good pattern in useTermsOfService.ts
staleTime: 24 * 60 * 60 * 1000, // 24 hours - TOS documents are immutable
```

Apply similar treatment to:

- `useSubscriptionTiers` - Pricing tiers don't change mid-session
- Model service lists - Unless user upgrades plan

### 6. Query Key Ordering Convention

Establish a consistent convention:

```typescript
// Recommended: [resource, identifier, ...modifiers]
;["user", uid][("conversations", uid)][("memories", "search", uid, query)][
  // Avoid: inconsistent ordering
  ("llmModel", modelId, uid)
][("avatar", photoURL)] // modelId before uid? // No uid at all
```

## Priority Fixes

1. **CRITICAL**: Fix conversation query key mismatch (cache updates silently failing)
2. **HIGH**: Create centralized query key factory
3. **MEDIUM**: Add explicit staleTime to subscription/model queries
4. **MEDIUM**: Implement conditional polling for personality sync
5. **LOW**: Standardize key ordering convention

---

_Well partner, that's my report. This codebase has good bones - y'all just need to tighten up them query keys and put some badges on those rogue queries. Remember: a query without proper staleTime is like a sheriff without a badge!_

_Ride safe,_
_Cache Cassidy_
