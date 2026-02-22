# 📊 Query's Data Fetching Providers Audit Report

**Auditor**: Query (📊)
**Specialty**: Solid-Query Pattern Analysis
**Date**: 2025-01-15
**Scope**: Context providers wrapping solid-query

---

## Executive Summary

Five providers currently wrap solid-query implementations in the application root layout, causing queries to execute and cache eagerly regardless of whether components actually consume them. This violates SolidJS/solid-query best practices: **queries should be colocated with components that use them**, not lifted to the provider tree.

Of the five providers analyzed:

- **3 are thin wrappers** that merely expose raw query data via context (MemoryCount, Services, PromptStorage)
- **2 have legitimate coordination logic** but can still move closer to consumers (ModelPreferences, Conversation)

The core issue: All five providers execute queries at app startup, creating potential waterfalls and unnecessary cache pollution.

**Status**: 🚨 Anti-Patterns Found - Refactoring Strongly Recommended

---

## Core Issue: Queries in Provider Tree

Placing queries at the application root means:

1. **Eagerness**: All queries fetch immediately on app load, before any component explicitly needs them
2. **Waterfalls**: If query A depends on query B in the provider tree, loading state can cascade unnecessarily
3. **Cache Pollution**: Data is cached even when no screen is currently using it
4. **Component Isolation Loss**: Components can't specify their own `enabled` conditions or `staleTime` based on their specific needs
5. **Performance Regression**: In SolidJS, signals in provider trees create subscription chains that can block rendering

Best practice: Move queries **closer to the consuming components**, letting SolidJS's fine-grained reactivity handle updates without a centralized provider tree.

---

## Findings

### Provider: MemoryCountProvider

**Query Type**: `useQuery`
**Query Key**: `["memory-count", user()?.uid]`
**Location**: `src/hooks/useMemoryCount.tsx`
**Cache Configuration**: 1 hour stale time, 1 hour gcTime

**Added Value Beyond Query**:

- Event listener setup for real-time memory updates (`onMemoryUpdated`)
- Query invalidation on memory change events
- Getter accessors for reactivity (minimal value)
- Error message extraction to string

**Code Evidence**:

```typescript
export function MemoryCountProvider(props: MemoryCountProviderProps) {
  const query = useQuery<ConversationCountResponse, Error>(() => ({
    queryKey: ["memory-count", user()?.uid],
    queryFn: async () => {
      /* fetch memory count */
    },
    staleTime: ONE_HOUR_MS,
    // ...
  }))

  // Event listener setup
  createEffect(() => {
    const handleMemoryUpdate = () => {
      queryClient.invalidateQueries({ queryKey: ["memory-count", user()?.uid] })
    }
    if (user()?.uid) {
      return onMemoryUpdated(handleMemoryUpdate)
    }
  })

  // Expose via context
  const contextValue: MemoryCountContextValue = {
    get count() {
      return query.data?.count ?? 0
    },
    get loading() {
      return query.isLoading
    },
    // ...
  }
}
```

**Verdict**: Convert to Hook 🔄

**Migration Path**:

1. Create `useMemoryCountQuery()` hook (move the entire provider logic into a hook)
2. Keep the event listener setup inside the hook
3. Return query data + event handler management directly
4. Call `useMemoryCountQuery()` only in components that display memory count (likely MemoriesDashboard, SubjectsManagementView)
5. This eliminates the provider entirely and query only runs when a component needs it

**Why This Works**: The event listener is just a side-effect that should run wherever the query exists. Moving the hook to consuming components preserves this behavior while avoiding root-level query execution.

---

### Provider: ModelPreferencesProvider

**Query Type**: `useQuery` + `useMutation`
**Query Key**: `["modelPreferences", user()?.uid]` (depends on `useUser()` query)
**Location**: `src/hooks/useModelPreferences.tsx`
**Dependencies**: `useUser()` query must complete first

**Added Value Beyond Query**:

- **Significant**: Waits for `useUser()` query before computing preferences
- **Significant**: Complex optimistic update logic with rollback on error
- **Significant**: Merges API preferences with defaults
- **Significant**: Memory config validation (truncates long-term memory chain)
- **Moderate**: Mutation wrapping for preferences updates
- Getter accessors for reactivity

**Code Evidence**:

```typescript
function useModels() {
  const userQuery = useUser()

  // Query depends on userQuery completion
  const preferences = useQuery(() => ({
    queryKey: ["modelPreferences", user()?.uid],
    enabled: !!user() && !userQuery.isLoading, // Waits for userQuery
    queryFn: () => {
      // Merges defaults with API data
      let modelPreferences = { ...DEFAULT_PREFERENCES }
      if (userQuery.data?.preferences) {
        // ... merge logic
      }
      // Validates memory chain length
      if (modelPreferences.memory.longTermMemoryChain?.length >
          MEMORY_CONFIG.longTerm.maxChainLength) {
        modelPreferences.memory.longTermMemoryChain =
          modelPreferences.memory.longTermMemoryChain.slice(0, maxChainLength)
      }
      return modelPreferences
    },
  }))

  // Optimistic update mutation with rollback
  const mutation = useMutation(() => ({
    mutationFn: async (newPreferences) => { /* ... */ },
    onMutate: async (newPreferences) => {
      // Snapshot current for rollback
      const previousPreferences = preferences.data
      // Optimistically update cache
      queryClient.setQueryData([...], { ...old, ...newPreferences })
    },
    onError: (error, _, context) => {
      // Rollback on error
      queryClient.setQueryData([...], context?.previousPreferences)
    },
  }))
}
```

**Verdict**: Keep as Provider ✅ (but move lower in tree)

**Migration Path**:

1. Keep the provider, but **move it out of app root**
2. Place ModelPreferencesProvider only around components that actually update preferences (ModelSwitchModal, MemoryControlsModal, Settings screens)
3. This preserves the complex coordination logic while avoiding root-level query execution
4. Alternative: Move to consuming component if only one or two screens use it

**Why This Works**: The provider does real work (preference merging, validation, optimistic updates). However, it doesn't need to run at app startup. Place it where preferences are actually modified, and query will only execute when that component mounts.

**Current Usage**:

- ModelList.tsx - reads preferences
- SendMessage.tsx - indirectly via model selection
- SelectedModel.tsx - displays current model
- ModelSwitchModal.tsx - updates preferences
- MemoryControlsModal.tsx - updates memory preferences

**Recommendation**: If preference data is needed on app startup for SendMessage logic, keep it but move below AuthProvider. Otherwise, push it down to only the Settings/Modal screens.

---

### Provider: ServicesProvider

**Query Type**: `useInfiniteQuery` (via `createPaginatedQuery`)
**Query Key**: `["promptModels", user()?.uid]`
**Location**: `src/hooks/useServices.tsx`
**Added Value Beyond Query**: Virtually none

**Code Evidence**:

```typescript
export function ServicesProvider(props: { children: JSX.Element }) {
  const { user } = useAuth()

  // Just wraps the query in a context
  const promptQuery = usePromptModelsQuery(() => user()?.uid)

  const value: ServicesContextType = {
    promptModels: promptQuery, // Exposes raw query object
  }

  return (
    <ServicesContext.Provider value={value}>
      {props.children}
    </ServicesContext.Provider>
  )
}
```

**Verdict**: Convert to Hook 🔄

**Migration Path**:

1. Delete ServicesProvider entirely
2. Replace with `usePromptModelsQuery()` hook (already exists as internal function)
3. Call `usePromptModelsQuery()` in components that need models:
   - ModelList.tsx (via useAllServices → useServices)
   - ModelSwitchModal.tsx
   - ModelPreferences flows
4. This is a straightforward 1:1 replacement - the provider adds zero value

**Why This Works**: ServicesProvider is a pure wrapper with no additional logic. The query object is passed directly through context. Consumers can import and call the hook directly, which is simpler and avoids root-level query execution.

**Current Usage**:

- ModelList.tsx (indirectly via useAllServices → useServices)
- ModelPreferences flows
- Model selection screens

**Impact**: Very low - just a hook extraction. No behavioral changes needed.

---

### Provider: PromptStorageProvider

**Query Type**: `useQuery` + `useMutation`
**Query Key**: `["promptStorage", user()?.uid]`
**Location**: `src/hooks/usePromptStorage.tsx`

**Added Value Beyond Query**:

- Debounced save functionality (300ms debounce)
- Simple mutation wrapping
- Cache update on save success
- Getter accessors for reactivity

**Code Evidence**:

```typescript
function usePromptStorageData(): PromptStorageContextType {
  const debounceSave = debounce(async (userId: string, prompt: string) => {
    const result = await savePromptDraft(userId, prompt)
    if (result instanceof Error) console.error("Error saving draft:", result)
  }, 300) // Debounce wrap

  const query = useQuery(() => ({
    queryKey: ["promptStorage", user()?.uid],
    queryFn: async () => {
      /* fetch saved draft */
    },
    staleTime: 60 * 1000, // 60 seconds - prevent refetch while user typing
  }))

  const saveMutation = useMutation(() => ({
    mutationFn: async ({ prompt }: { prompt: string }) => {
      await debounceSave(user()!.uid, prompt)
      return { prompt }
    },
    onSuccess: (data) => {
      queryClient.setQueryData(["promptStorage", user()?.uid], data)
    },
  }))

  return {
    get promptData() {
      return query.data ?? null
    },
    savePrompt: (prompt: string) => saveMutation.mutate({ prompt }),
  }
}
```

**Verdict**: Convert to Hook 🔄

**Migration Path**:

1. Create `usePromptDraftStorage()` hook (move provider logic into hook)
2. Call in SendMessage.tsx or ComposeModal only
3. The debounce logic stays in the hook, query executes only when component mounts
4. This avoids fetching/caching draft data on app startup when user isn't composing yet

**Why This Works**: Draft storage is only needed when user is actively composing. There's no value in fetching it at app startup. The debounce logic moves with the hook and works identically.

**Current Usage**:

- ComposeContext.tsx - via PromptStorageProvider
- Compose modal flows

**Impact**: Low - mostly isolated to compose flow.

---

### Provider: ConversationProvider

**Query Type**: `useInfiniteQuery`
**Query Key**: `["conversations", user()?.uid]`
**Location**: `src/hooks/useConversationHistory.tsx`
**Complexity**: Very high - extensive optimistic message handling

**Added Value Beyond Query**:

- **Significant**: 10+ optimistic message update functions for streaming
- **Significant**: Tool call tracking and progressive image generation support
- **Significant**: Real-time memory event listeners
- **Significant**: Seed memory and reasoning content handling
- **Moderate**: Complex state management for tool calls, images, reasoning
- **Moderate**: Message finalization with cache updates

**Code Evidence** (abbreviated):

```typescript
export function ConversationProvider(props: { children: JSX.Element }) {
  const [optimisticMessage, setOptimisticMessage] =
    createSignal<OptimisticMemory | null>(null)

  const query = useInfiniteQuery<ConversationResponse>(() => ({
    queryKey: conversationKeys.list(user()?.uid ?? ""),
    queryFn: async ({ pageParam }) => { /* fetch page of conversations */ },
    // ...
  }))

  // Event listeners for real-time updates
  createEffect(() => {
    const handleMemoryUpdate = (event: CustomEvent) => {
      if (event.detail?.action === "deleted") {
        queryClient.invalidateQueries({ queryKey: conversationKeys.list(...) })
      }
    }
    if (user()?.uid) return onMemoryUpdated(handleMemoryUpdate)
  })

  // 10+ functions for streaming optimization
  const addOptimisticMessage = (input: PromptV2Content[]): string => { /* ... */ }
  const updateOptimisticResponse = (chunk: string) => { /* ... */ }
  const setImagePartial = (index: number, b64: string) => { /* ... */ }
  const setImageCompleted = (toolCallId: string, url: string) => { /* ... */ }
  const addToolCalls = (toolCalls: ToolCallInfo[]) => { /* ... */ }
  // ... more functions

  return (
    <ConversationContext.Provider value={{
      messages,
      optimisticMessage,
      addOptimisticMessage,
      updateOptimisticResponse,
      // ... all 10+ handlers
    }}>
      {props.children}
    </ConversationContext.Provider>
  )
}
```

**Verdict**: Keep as Provider ✅ (but consider splitting concerns)

**Migration Path - Option A (Keep as-is)**:

1. Leave provider at current level - it's complex enough to justify
2. However, wrap it in a `Show` component that only activates on non-login screens:
   ```typescript
   <Show when={!isLoginPage()}>
     <ConversationProvider>
       {/* main app content */}
     </ConversationProvider>
   </Show>
   ```
3. This defers query execution until user is logged in and on main chat screen

**Migration Path - Option B (Split Concerns)**:

1. Extract optimistic message state to a separate `useOptimisticMessageStore()` (no query)
2. Create `useConversationListQuery()` hook for the infinite query
3. Create `useConversationEventHandlers()` hook for memory event listeners
4. Compose these in ChatFeed where conversations are actually displayed

**Why This Works**:

- Option A: Conversation query truly needs to persist across screen navigation for infinite scroll and pagination state
- Option B: Separates the concerns - query state vs. optimistic UI state vs. event handling - making each testable and moveable independently

**Current Usage**:

- ChatFeed.tsx - reads messages, uses pagination
- SendMessage.tsx - calls addOptimisticMessage, updateOptimisticResponse, etc.
- Message rendering components - read optimisticMessage
- Streaming handlers - call image, tool call, and reasoning functions

**Recommendation**: Keep the provider BUT move it lower. Only wrap the ChatFeed and related screens, not the entire app. This defers conversation query loading until user navigates to chat.

---

## Summary Table

| Provider             | Query Type             | Added Value                                        | Verdict            | Priority |
| -------------------- | ---------------------- | -------------------------------------------------- | ------------------ | -------- |
| **MemoryCount**      | useQuery               | Event listener, error extraction                   | Convert to Hook 🔄 | HIGH     |
| **ModelPreferences** | useQuery + useMutation | Preference merging, validation, optimistic updates | Keep/Move Lower ✅ | MEDIUM   |
| **Services**         | useInfiniteQuery       | None - pure wrapper                                | Convert to Hook 🔄 | HIGH     |
| **PromptStorage**    | useQuery + useMutation | Debounced save                                     | Convert to Hook 🔄 | MEDIUM   |
| **Conversation**     | useInfiniteQuery       | Optimistic messages, streaming handlers            | Keep/Split ✅      | MEDIUM   |

---

## Migration Recommendations

### High Priority: Immediate Wins (Move Queries Out)

These provide direct performance improvements:

1. **Services Provider → Hook**
   - Type: Hook extraction
   - Impact: Medium (eliminates root-level infinite query)
   - Effort: 1-2 hours
   - Steps:
     - Export `usePromptModelsQuery()` from useServices.tsx
     - Update ModelList.tsx and related components to call hook directly
     - Delete ServicesProvider and context wrapper
   - Benefit: Model list no longer fetches on app startup

2. **PromptStorage Provider → Hook**
   - Type: Hook extraction
   - Impact: Low (only used in compose flow)
   - Effort: 1-2 hours
   - Steps:
     - Create `usePromptDraftStorage()` hook in usePromptStorage.tsx
     - Move debounce logic into hook
     - Call hook only in ComposeModal or SendMessage
     - Delete provider
   - Benefit: Draft data only fetches when user opens compose

3. **MemoryCount Provider → Hook**
   - Type: Hook extraction + colocation
   - Impact: Low-Medium (eliminates root query, but less frequently used)
   - Effort: 1-2 hours
   - Steps:
     - Create `useMemoryCountQuery()` hook with event listener
     - Call in MemoriesDashboard and SubjectsManagementView
     - Delete provider
   - Benefit: Memory count query deferred until dashboard opens

### Medium Priority: Keep But Optimize

These have legitimate coordination needs but should move lower:

4. **ModelPreferences Provider → Move Lower**
   - Type: Reposition in tree
   - Impact: Medium (delays preference query until needed)
   - Effort: 2-3 hours
   - Steps:
     - Identify smallest component set that uses preferences
     - Move ModelPreferencesProvider to wrap only those screens (Settings, ModelSwitchModal, etc.)
     - Test that preference-dependent UI still loads correctly
   - Benefit: Preference query doesn't execute on app startup if user never opens settings

### Complex: Consider Splitting

5. **Conversation Provider → Split OR Move Lower**
   - Type: Split concerns OR reposition
   - Impact: Medium-High (could defer conversation query load)
   - Effort: 3-4 hours (Option B is more complex)
   -
   - **Option A - Simple Move**:
     - Move provider to wrap only ChatFeed and DesktopLayout main content
     - Use `Show` to activate provider only on authenticated main screens
     - Conversations query won't fetch on login or settings screens
   - **Option B - Split Concerns**:
     - Extract optimistic message state to separate hook (pure state, no query)
     - Create `useConversationListQuery()` for the query part
     - Create `useConversationEventHandlers()` for event listeners
     - Compose in ChatFeed as needed
     - More complex but better separation of concerns

---

## Implementation Order

**Phase 1** (High Priority - Do First):

1. Convert Services → Hook (biggest impact, simplest)
2. Convert PromptStorage → Hook (isolated to compose flow)
3. Convert MemoryCount → Hook (isolated to dashboard)

**Phase 2** (Medium Priority - Do Second): 4. Move ModelPreferences Provider lower in tree 5. Move/split Conversation Provider (or just move lower)

**Phase 3** (Nice To Have): 6. Performance monitoring to confirm waterfall elimination 7. Add query placement guidelines to architecture docs

---

## Expected Outcomes After Migration

| Metric                                  | Before                        | After                       | Impact               |
| --------------------------------------- | ----------------------------- | --------------------------- | -------------------- |
| Queries in root provider tree           | 5                             | 1-2 (if Conversation stays) | Cleaner architecture |
| Root-level query executions             | 5+                            | 0-1                         | Faster app startup   |
| Query cache entries created on app load | All 5                         | None until needed           | Less memory usage    |
| Developer friction when adding features | High (globals)                | Low (colocated)             | Better DX            |
| Testability of query logic              | Poor (needs provider wrapper) | Good (direct hook)          | Easier tests         |

---

## Anti-Pattern Reference

Current anti-pattern observed:

```typescript
// ❌ Current: All queries execute at app startup
<App>
  <PersistQueryClientProvider>
    <AuthProvider>
      <MemoryCountProvider>           {/* Executes immediately */}
        <ModelPreferencesProvider>    {/* Executes immediately */}
          <ImageViewerProvider>
            <ServicesProvider>        {/* Executes immediately */}
              <ConversationProvider>  {/* Executes immediately */}
                <PromptStorageProvider>  {/* Executes immediately */}
                  <Layout>
                    <ChatScreen /> {/* Only this needs Conversation data */}
                    <SettingsScreen /> {/* Only this needs ModelPreferences */}
                  </Layout>
                </PromptStorageProvider>
              </ConversationProvider>
            </ServicesProvider>
          </ImageViewerProvider>
        </ModelPreferencesProvider>
      </MemoryCountProvider>
    </AuthProvider>
  </PersistQueryClientProvider>
</App>
```

Better pattern:

```typescript
// ✅ After: Queries execute only when components need them
<App>
  <PersistQueryClientProvider>
    <AuthProvider>
      <Layout>
        <Show when={!isLoginPage()}>
          {/* Conversation query only executes on chat screens */}
          <ConversationProvider>
            <ChatScreen /> {/* Uses useConversationHistory() */}
          </ConversationProvider>
        </Show>

        <Route path="/settings">
          {/* Preferences query only executes when settings open */}
          <ModelPreferencesProvider>
            <SettingsScreen /> {/* Uses useModelPreferences() */}
          </ModelPreferencesProvider>
        </Route>

        {/* Other components call hooks directly, no provider */}
        <MemoriesDashboard /> {/* Calls useMemoryCountQuery() */}
        <ModelSwitchModal /> {/* Calls usePromptModelsQuery() */}
      </Layout>
    </AuthProvider>
  </PersistQueryClientProvider>
</App>
```

---

## Conclusion

The current provider-tree approach violates SolidJS best practices by centralizing queries at the root level. Three providers (Services, PromptStorage, MemoryCount) are thin wrappers with zero coordination logic and should be converted to direct hooks immediately.

Two providers (ModelPreferences, Conversation) do have legitimate state coordination but should be repositioned lower in the component tree to avoid executing unnecessarily.

**Next Steps**:

1. Create task tickets for Phase 1 conversions (Services, PromptStorage, MemoryCount)
2. Implement and test each conversion independently
3. Verify query caching behavior with devtools after each migration
4. Move to Phase 2 repositioning once Phase 1 is complete

_Report by Query (📊) - Data flows where it's needed_
