# Stateless Frontend: Backend Upgrade Requirements

**Auditor**: Claude (Architecture Analysis)
**Date**: 2025-01-15
**Scope**: Analysis of what would need to move to backend to make SendMessage.tsx stateless
**Related**: Provider-to-solid-query migration audit

---

## Executive Summary

SendMessage.tsx currently fetches two data dependencies that are passed to the `prompt()` API:

1. **Top Subjects (memoryStats)** - User's most discussed topics, formatted as markdown
2. **Personality Summary** - User's personality assessment results, formatted as markdown

Both are fetched client-side, formatted into strings, and sent as parameters in the POST body. This creates:

- Extra client-side queries at prompt time
- Potential waterfalls (must wait for data before sending prompt)
- Unnecessary complexity in SendMessage.tsx
- Data that the backend already has access to

**Recommendation**: Move both to backend-side fetching in the `/v1/prompt` (v2) endpoint.

---

## Current Data Flow

### Top Subjects (memoryStats)

```
Frontend Flow:
┌─────────────────────────────────────────────────────────────────────┐
│ SendMessage.tsx                                                     │
│   └─> createMemoryStats()                                           │
│         └─> useTopSubjects()                                        │
│               └─> createInfiniteQuery(["top-subjects", uid])        │
│                     └─> GET /api/kg/top-subjects                    │
│                           └─> Returns Subject[]                     │
│                                 └─> stringifyTopSubjects()          │
│                                       └─> Formatted markdown string │
└─────────────────────────────────────────────────────────────────────┘
                                    ↓
                    POST /v1/prompt { memoryStats: "..." }
```

**Files involved**:

- `src/components/SendMessage.tsx:128` - calls `createMemoryStats()`
- `src/hooks/useMemoryStats.ts` - thin wrapper around `useTopSubjects()`
- `src/hooks/useTopSubjects.ts` - infinite query to `/api/kg/top-subjects`
- `src/api/kg.ts` - `getTopSubjects()` API call

**Data shape**:

```typescript
interface Subject {
  id: string
  subjectText: string
  description?: string
  pairCount: number
}
```

**Formatted output** (sent to backend):

```markdown
1. **Technology** (15 conversations)
   - Discussions about AI, programming, and software
2. **Travel** (8 conversations)
   - Planning trips and travel experiences
     ...
```

### Personality Summary

```
Frontend Flow:
┌─────────────────────────────────────────────────────────────────────┐
│ SendMessage.tsx                                                     │
│   └─> usePersonalityAssessments(userId)                             │
│         └─> useQuery(["personality", "assessments", uid])           │
│               └─> GET /api/personality-assessments                  │
│                     └─> Returns PersonalityAssessment[]             │
│                           └─> formatPersonalitySummary()            │
│                                 └─> Formatted markdown string       │
└─────────────────────────────────────────────────────────────────────┘
                                    ↓
                    POST /v1/prompt { personalitySummary: "..." }
```

**Files involved**:

- `src/components/SendMessage.tsx:129` - calls `usePersonalityAssessments()`
- `src/components/modals/PersonalityAssessments/hooks/usePersonalityAssessments.ts` - query + formatting
- `src/lib/personalityUtils.ts` - `formatPersonalitySummary()` formatting logic

**Data shape**:

```typescript
interface PersonalityAssessment {
  assessment_id: string // "big-five" | "mbti" | "disc"
  session_id: string
  name: string
  results: BigFiveResults | MBTIResults | DISCResults
  completed: boolean
  completed_at: string | null
}
```

**Formatted output** (sent to backend):

```markdown
BIG FIVE PERSONALITY ASSESSMENT:
Summary: Highly creative individual with strong analytical skills...
Trait Scores:

- Openness: 85% - Very open to new experiences
- Conscientiousness: 72% - Generally organized and reliable
  ...

MBTI PERSONALITY ASSESSMENT:
Type: INTJ
Description: The Architect - Imaginative and strategic thinkers...
```

---

## Current API Contract

### POST `/v1/prompt` (v2)

**Current Request Body**:

```typescript
interface PromptV2Request {
  userID: string
  input: PromptV2Content[]
  personalitySummary: string // <-- Pre-formatted markdown
  timezoneOffset: number
  deviceID: string
  memoryStats?: string // <-- Pre-formatted markdown
}
```

**Source**: `src/api/LLM.ts:117-124`

---

## Proposed Backend Changes

### Option A: Backend Fetches Both (Recommended)

**Change**: Backend fetches and formats both personality and top subjects internally.

**New Request Body**:

```typescript
interface PromptV2Request {
  userID: string
  input: PromptV2Content[]
  timezoneOffset: number
  deviceID: string
  // Removed: personalitySummary, memoryStats
  // Backend fetches these using userID
}
```

**Backend Implementation Requirements**:

1. **Top Subjects Fetch**:

   ```go
   // In prompt handler, before building context
   topSubjects, err := kg.GetTopSubjects(ctx, userID, 15, 0)
   if err != nil {
     // Log but don't fail - graceful degradation
     log.Warn("Failed to fetch top subjects", "err", err)
   }
   memoryStatsStr := formatTopSubjects(topSubjects)
   ```

2. **Personality Assessments Fetch**:

   ```go
   // In prompt handler, before building context
   assessments, err := personality.GetUserAssessments(ctx, userID)
   if err != nil {
     // Log but don't fail - graceful degradation
     log.Warn("Failed to fetch personality", "err", err)
   }
   personalityStr := formatPersonalitySummary(assessments)
   ```

3. **Formatting Functions** (port from TypeScript):
   - `formatTopSubjects()` - port from `src/hooks/useMemoryStats.ts:40-58`
   - `formatPersonalitySummary()` - port from `src/lib/personalityUtils.ts`
   - `formatBigFiveForAI()`, `formatMBTIForAI()`, `formatDISCForAI()`

**Benefits**:

- Frontend becomes simpler - just sends user input
- No frontend queries needed before prompt
- Backend has direct DB access - faster than HTTP round-trip
- Single source of truth for formatting logic
- Caching can be done server-side (Redis, etc.)

**Risks**:

- Backend latency increases slightly (two DB queries)
- Formatting logic duplication (or remove from frontend)

### Option B: Backend Provides Formatted Strings via Separate Endpoint

**Change**: Create a new endpoint that returns pre-formatted context strings.

**New Endpoint**: `GET /api/v2/users/{userID}/prompt-context`

```typescript
interface PromptContextResponse {
  personalitySummary: string
  memoryStats: string
  // Could add more context in future
}
```

**Frontend calls this once on app load**, caches via solid-query, passes to prompt.

**Benefits**:

- Separates concerns - context fetching vs prompt sending
- Frontend can cache the context (staleTime: 1 hour)
- Backend can implement server-side caching

**Risks**:

- Still requires frontend to manage the data
- Extra network round-trip (though cacheable)
- Doesn't fully solve the "stateless frontend" goal

### Option C: Hybrid - Backend Fetches If Not Provided

**Change**: Backend accepts optional params, fetches if not provided.

**Request Body**:

```typescript
interface PromptV2Request {
  userID: string
  input: PromptV2Content[]
  timezoneOffset: number
  deviceID: string
  personalitySummary?: string // Optional - backend fetches if omitted
  memoryStats?: string // Optional - backend fetches if omitted
}
```

**Benefits**:

- Backwards compatible
- Gradual migration possible
- Frontend can still override if needed

**Risks**:

- Complexity in backend (conditional fetching)
- Not a clean separation of concerns

---

## Recommended Approach: Option A

### Migration Steps

#### Phase 1: Backend Implementation

1. **Add internal fetch functions**:
   - `GetTopSubjectsForPrompt(ctx, userID) ([]Subject, error)`
   - `GetPersonalityForPrompt(ctx, userID) ([]Assessment, error)`

2. **Port formatting functions to Go**:
   - `formatTopSubjectsForAI(subjects []Subject) string`
   - `formatPersonalitySummaryForAI(assessments []Assessment) string`

3. **Update prompt handler**:

   ```go
   func handlePromptV2(ctx context.Context, req PromptV2Request) {
     // Fetch context data server-side
     topSubjects, _ := GetTopSubjectsForPrompt(ctx, req.UserID)
     assessments, _ := GetPersonalityForPrompt(ctx, req.UserID)

     memoryStats := formatTopSubjectsForAI(topSubjects)
     personality := formatPersonalitySummaryForAI(assessments)

     // Build prompt with context
     // ...
   }
   ```

4. **Keep accepting old params for backwards compatibility** (deprecation period)

#### Phase 2: Frontend Cleanup

1. **Update `src/api/LLM.ts`**:
   - Remove `personalitySummary` and `memoryStats` from request body
   - Remove params from `prompt()` function signature

2. **Update `src/components/SendMessage.tsx`**:
   - Remove `createMemoryStats()` call
   - Remove `usePersonalityAssessments()` call
   - Remove `stringifyTopSubjects()` import
   - Simplify `prompt()` call

3. **Consider removing frontend hooks** (if no other consumers):
   - `useMemoryStats.ts` - only used by SendMessage
   - `stringifyTopSubjects()` - only used by SendMessage
   - Note: `usePersonalityAssessments` is also used by PersonalityAssessments modal, so keep it

#### Phase 3: Cleanup

1. Remove deprecated params from API types
2. Remove frontend formatting utilities (if unused)
3. Update API documentation

---

## Data Access Requirements

### Top Subjects

Backend needs access to:

- Knowledge Graph queries (`pkg/services/kg/`)
- `GetTopSubjects(userID, limit, offset)` already exists

### Personality Assessments

Backend needs access to:

- Personality assessment storage
- Query: Get all completed assessments for user
- Filter: Get latest completed assessment per type (big-five, mbti, disc)

**Existing backend code to leverage**:

- Check `pkg/services/personality/` or equivalent
- May need to add `GetUserAssessments(userID)` if not exists

---

## Performance Considerations

### Current (Frontend Fetching)

```
Timeline:
[Auth Ready] → [Fetch Top Subjects] → [Fetch Personality] → [Send Prompt]
                    ~100-200ms              ~100-200ms           ~500ms+
```

Total additional latency: 200-400ms (can be parallel, but still adds to critical path)

### Proposed (Backend Fetching)

```
Timeline:
[Auth Ready] → [Send Prompt] → [Backend fetches context + LLM call]
                                        ~50-100ms + ~500ms+
```

Net benefit: 100-300ms saved on client, moved to server (where it's faster due to direct DB access)

### Caching Strategy

Backend can implement:

- **Top Subjects**: Cache for 1 hour per user (already has staleTime: 1hr on frontend)
- **Personality**: Cache for 24 hours per user (already has staleTime: 24hr on frontend)
- Use Redis or in-memory cache with TTL

---

## Summary

| Aspect              | Current                                        | Proposed                    |
| ------------------- | ---------------------------------------------- | --------------------------- |
| **Top Subjects**    | Frontend: useTopSubjects() + format            | Backend: direct DB + format |
| **Personality**     | Frontend: usePersonalityAssessments() + format | Backend: direct DB + format |
| **API Params**      | personalitySummary, memoryStats required       | Removed - backend fetches   |
| **SendMessage.tsx** | 2 queries + formatting logic                   | Just input handling         |
| **Network**         | 2 extra fetches before prompt                  | Single prompt request       |
| **Caching**         | Client-side solid-query                        | Server-side Redis/memory    |

### Files to Modify (Frontend)

| File                             | Change                                                            |
| -------------------------------- | ----------------------------------------------------------------- |
| `src/api/LLM.ts`                 | Remove `personalitySummary`, `memoryStats` params                 |
| `src/components/SendMessage.tsx` | Remove `createMemoryStats()`, `usePersonalityAssessments()` calls |
| `src/hooks/useMemoryStats.ts`    | Can be deleted if no other consumers                              |

### Backend Files to Add/Modify

| Area                        | Change                                                  |
| --------------------------- | ------------------------------------------------------- |
| `/v1/prompt` handler        | Add internal context fetching                           |
| `pkg/services/kg/`          | Ensure `GetTopSubjects` is accessible internally        |
| `pkg/services/personality/` | Add `GetUserAssessments` if not exists                  |
| New file                    | `pkg/services/prompt/context.go` - formatting functions |

---

## Conclusion

Moving top subjects and personality fetching to the backend is a clean architectural improvement that:

1. **Simplifies frontend** - SendMessage just sends user input
2. **Reduces waterfalls** - No queries needed before prompt
3. **Improves performance** - Backend has direct DB access
4. **Centralizes logic** - Single source of truth for formatting
5. **Enables server caching** - Redis/memory caching for context data

The migration can be done incrementally with backwards compatibility during transition.

---

_Analysis by Claude - Architecture audit for stateless frontend_
