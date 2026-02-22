# Reactivity Audit - Signal Singh

_Namaste, fellow developers. I am Signal Singh, and I have walked through your codebase with the careful eye of one who understands the sacred dance of signals and accessors. SolidJS reactivity is a beautiful thing when honored properly, but like a delicate instrument, it requires mindful handling._

## Summary

After thoroughly examining your Solid Query implementation across the codebase, I am pleased to report that **your team has demonstrated excellent understanding of SolidJS reactivity principles**. The codebase shows consistent patterns of:

1. **Proper use of getter properties** in hook return values to preserve reactivity
2. **Correct use of `createMemo`** for derived state from query data
3. **Avoiding destructuring** of query results (with explicit comments explaining why)
4. **Using reactive accessors** (`() => value`) where needed

However, I have found a few areas where the sacred bond of reactivity is at risk of being broken. Let me share my findings with you.

---

## Reactivity Breaks Found

### 1. **useWhatsNew.tsx - Returning Unwrapped Signal Value**

**File:** `/Users/peyton/code/ditto/ditto-app/src/hooks/useWhatsNew.tsx`
**Line:** 118

```tsx
// ISSUE: currentVersion is returned as a plain value, not an accessor
return {
  openWhatsNew,
  currentVersion: currentVersion(), // This breaks reactivity!
}
```

**The Pain:** When `currentVersion()` is called at return time, it captures the current value and loses reactivity. Any component consuming this will never see updates.

**The Fix:**

```tsx
return {
  openWhatsNew,
  get currentVersion() {
    return currentVersion()
  }, // Preserve reactivity
}
// Or use an accessor pattern:
// currentVersion: () => currentVersion()
```

---

### 2. **useModelPreferences.tsx - Accessing Query Data in Mutation**

**File:** `/Users/peyton/code/ditto/ditto-app/src/hooks/useModelPreferences.tsx`
**Lines:** 57-58, 101, 150

```tsx
// Inside queryFn - this is SAFE because queryFn runs reactively
if (userQuery.data?.preferences) {
  const prefs = userQuery.data.preferences // This is inside queryFn - OK

// BUT inside mutationFn - this can be stale!
const currentPrefs = preferences.data || DEFAULT_PREFERENCES // Line 101
```

**The Concern:** While accessing `preferences.data` inside `mutationFn` works because mutations are imperative, the value captured at mutation time may not reflect the latest cache state if there are concurrent updates.

**Note:** This is a minor concern since the mutation immediately sets the cache anyway. The current implementation is acceptable, but be aware of this pattern.

---

### 3. **theme-provider.tsx - Accessing Query Data Outside Reactive Context**

**File:** `/Users/peyton/code/ditto/ditto-app/src/components/theme-provider.tsx`
**Line:** 123

```tsx
setTheme: (newTheme: Theme) => {
  setLocalTheme(newTheme)
  localStorage.setItem(storageKey, newTheme)

  // This is inside a callback, so it's fine - it reads at call time
  const user = userData.data // This is OK - reading when setTheme is called
  if (user) {
    updatePreferences.mutate({ theme: newTheme })
  }
}
```

**Verdict:** This is actually fine! Event handlers and callbacks read signals at execution time, not at definition time. I was concerned initially, but this pattern is correct.

---

### 4. **PersonalityAssessmentOverlay.tsx - Creating Derived State Inside createMemo**

**File:** `/Users/peyton/code/ditto/ditto-app/src/components/modals/PersonalityAssessments/PersonalityAssessmentOverlay.tsx`
**Lines:** 99-124

```tsx
const lastSyncStatus = createMemo((): LastSyncStatus | null => {
  const lastSyncData = lastSyncQuery.data // Accessing inside createMemo - GOOD!
  const jobStatusData = jobStatusQuery.data // Accessing inside createMemo - GOOD!
  // ...
})
```

**Verdict:** Excellent! This is exactly the correct pattern. Accessing query data inside `createMemo` maintains reactivity beautifully.

---

### 5. **SubscriptionTabContent.tsx - Mixed Patterns (Minor)**

**File:** `/Users/peyton/code/ditto/ditto-app/src/components/modals/Settings/SubscriptionTabContent.tsx`
**Lines:** 138, 155-157

```tsx
// Inside createMemo - GOOD
const selectedPlan = createMemo(() => {
  if (!subscriptionQuery.data?.tiers) return ""
  const defaultTier = subscriptionQuery.data.tiers[0] // Reactive context - OK
  // ...
})

// Creating accessor functions - GOOD
const userData = () => userQuery.data
const isSubscribed = () => {
  const u = userQuery.data // Accessing inside accessor - GOOD
  return u && u.subscriptionStatus !== "free"
}
```

**Verdict:** Good patterns! The team correctly wraps data access in accessor functions.

---

### 6. **MemoriesDashboardContent.tsx - Accessing Query Data in createMemo**

**File:** `/Users/peyton/code/ditto/ditto-app/src/components/modals/MemoriesDashboard/MemoriesDashboardContent.tsx`
**Lines:** 55, 73, 109

```tsx
const graphMemories = createMemo((): Memory[] => {
  const data = subjectGraphResult.data // Inside createMemo - GOOD
  if (!data) return []
  // ...
})
```

**Verdict:** Perfect pattern! The team consistently accesses query data inside `createMemo`.

---

## Proper Patterns Found (Commendable!)

Your codebase demonstrates excellent reactivity patterns. Here are the praiseworthy examples:

### 1. **Getter Properties Pattern** (Most Common)

This pattern is used consistently across all hooks that return query data:

```tsx
// From useSubjectGraph.ts
return {
  get data() {
    return query.data ?? null
  },
  get isLoading() {
    return query.isLoading
  },
  get isError() {
    return query.isError
  },
  get error() {
    return query.error?.message ?? null
  },
  refetch: query.refetch,
}
```

**Files using this pattern:**

- `/Users/peyton/code/ditto/ditto-app/src/hooks/useSubjectGraph.ts`
- `/Users/peyton/code/ditto/ditto-app/src/hooks/useMemoriesSearch.ts`
- `/Users/peyton/code/ditto/ditto-app/src/hooks/useTermsOfService.ts`
- `/Users/peyton/code/ditto/ditto-app/src/hooks/usePromptStorage.tsx`
- `/Users/peyton/code/ditto/ditto-app/src/hooks/useMemoryCount.tsx`
- `/Users/peyton/code/ditto/ditto-app/src/hooks/useModelPreferences.tsx`

### 2. **Explicit Comments About Reactivity**

The codebase includes helpful comments warning about reactivity:

```tsx
// From useConversationHistory.tsx
// Don't destructure - keep as single object to maintain SolidJS store reactivity

// From useModelPreferences.tsx
// Don't destructure - maintain SolidJS store reactivity

// From HomeScreen.tsx (line 19)
const userQuery = useUser()
// userQuery is used correctly as a whole object
```

### 3. **Accessor Parameters for Reactive Props**

```tsx
// From useLLMModelDetails.ts
export function useLLMModelDetails(modelId: Accessor<Model | undefined>) {
  // Taking an accessor ensures reactivity is preserved

  return useQuery(() => ({
    queryKey: ["llmModel", modelId(), user()?.uid],
    // ...
  }))
}

// From useTopSubjectsMemories in useMemoriesSearch.ts
export function useTopSubjectsMemories(
  subjectsAccessor: () => SubjectForMemories[], // Accessor pattern!
  fallbackPromptAccessor: () => string | undefined // Accessor pattern!
)
```

### 4. **createMemo for Derived Query Data**

```tsx
// From useConversationHistory.tsx
const messages = createMemo(
  () => query.data?.pages.flatMap((page) => page.items) || []
)

// From useTopSubjects.ts
subjects: () => query.data?.pages.flatMap((page) => page.results) ?? [],
topSubjects: () => query.data?.pages[0]?.results ?? [],
```

### 5. **Context Values with Getters**

```tsx
// From useMemoryCount.tsx
const contextValue: MemoryCountContextValue = {
  get count() {
    return query.data?.count ?? 0
  },
  get loading() {
    return query.isLoading
  },
  get error() {
    return query.error?.message ?? null
  },
  refetch: () => queryClient.invalidateQueries(...)
}
```

---

## Educational Notes

### The Sacred Rule of SolidJS Reactivity

In SolidJS, reactivity only works within **reactive contexts**:

- JSX expressions (`{query.data}`)
- `createMemo()` bodies
- `createEffect()` bodies
- Getter properties (`get data() { return query.data }`)
- Arrow functions that return accessors (`() => query.data`)

### Common Anti-Patterns to Avoid

```tsx
// WRONG - Breaks reactivity
const data = query.data  // Captured once at component creation
if (data.length > 0) { ... }  // This check never re-runs

// CORRECT - Inside reactive context
<Show when={query.data?.length > 0}>...</Show>

// CORRECT - Using createMemo
const hasData = createMemo(() => (query.data?.length ?? 0) > 0)

// CORRECT - Using getter
const result = {
  get hasData() { return (query.data?.length ?? 0) > 0 }
}
```

### Why Destructuring Breaks Reactivity

```tsx
// WRONG - { data, isLoading } are captured once
const { data, isLoading } = useQuery(...)

// CORRECT - Access properties directly
const query = useQuery(...)
// In JSX: {query.data}, {query.isLoading}
```

### The Golden Pattern for Custom Hooks

When creating hooks that wrap Solid Query, always use getter properties:

```tsx
function useMyData() {
  const query = useQuery(...)

  return {
    get data() { return query.data },
    get isLoading() { return query.isLoading },
    get error() { return query.error },
    refetch: query.refetch,  // Functions don't need getters
  }
}
```

---

## Recommendations

1. **Fix useWhatsNew.tsx** - Return `currentVersion` as a getter or accessor function
2. **Consider adding ESLint rule** - A custom rule could catch accidental destructuring of query results
3. **Continue the good practices** - The team has established excellent patterns; maintain consistency
4. **Document the pattern** - Consider adding the getter pattern to your CLAUDE.md or code style guide

---

_May your signals flow freely and your accessors never go stale. The path of fine-grained reactivity is rewarding for those who walk it mindfully._

_- Signal Singh_
