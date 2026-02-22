# Architect's Solid-Query Best Practices Report

**Auditor**: Architect
**Specialty**: Query Architecture & Patterns
**Date**: 2025-01-15
**Scope**: Architectural guidance for provider migration
**Status**: Strategic Recommendations for SolidJS Fine-Grained Reactivity

---

## Executive Summary

After analyzing your codebase's solid-query implementations, context provider patterns, and existing audits, the team has demonstrated exceptional architectural discipline. The current strategy of using **getter-based context providers** (seen in `MemoryCountProvider`, `ComposeProvider`, and `ServicesProvider`) successfully bridges the gap between provider-level queries and component-level reactivity. This report provides a decision framework for when providers ARE appropriate, clarifies the provider-query anti-pattern, and establishes patterns that scale across the migration.

---

## The Provider Tree Query Problem

### Why It's Problematic

The "provider tree query anti-pattern" refers to putting queries in context providers when they don't need to be. This creates several issues:

1. **Premature Query Initialization**: Queries execute before any component actually needs their data
2. **Waterfall Dependencies**: Multiple providers stacked create sequential initialization waterfalls
3. **Over-Sharing**: A provider makes data globally available when only specific components need it
4. **Unnecessary Cache Invalidation Complexity**: Managing cache across a wide scope is harder than managing it locally
5. **Bundle Bloat**: Providers are often loaded in App.tsx, inflating the initial bundle

**Anti-Pattern Example**:

```typescript
// PROBLEMATIC: Query in provider that may not be needed
export function SearchServicesProvider(props: { children: JSX.Element }) {
  // This query runs immediately when provider mounts, even if no component uses search
  const searchQuery = useQuery(() => ({
    queryKey: ["searchServices"],
    queryFn: fetchAllServices, // Heavy operation!
  }))

  return (
    <SearchContext.Provider value={{ searchQuery }}>
      {props.children}
    </SearchContext.Provider>
  )
}

// Component may not even use the query
function SidebarItem() {
  const { searchQuery } = useContext(SearchContext)
  // If this sidebar item doesn't search, the query was wasted
  return <div>Sidebar</div>
}
```

### When Providers ARE Appropriate

Providers with queries ARE the right choice when:

- **Genuinely shared data**: Multiple unrelated components need the same data (e.g., user profile across dashboard)
- **Initialization overhead**: Query setup is expensive and should happen once, not per-component
- **Real-time subscriptions**: Data needs listening for updates across entire subtree
- **Mutation side effects**: Cache invalidation needs to trigger across multiple components
- **Performance-critical shared state**: Query deduplication is essential for the feature

**Good Provider Examples from Your Codebase**:

1. **MemoryCountProvider** - Memory count needed across app for various UI indicators
2. **ComposeProvider** - Message state shared between multiple modal and input components
3. **ServicesProvider** - Model lists used by multiple dropdown and selection components

### The Alternative: Query Colocation

"Query colocation" means queries should live as close as possible to where they're consumed.

**Principle**: A query should be called by the component that actually needs its data, or a custom hook created specifically for that component's needs.

**Colocation Example** (from current codebase):

```typescript
// GOOD: Query in the hook, component uses it
function useSearchMemoriesWithDetails(searchQuery: Accessor<string>) {
  const { user } = useAuth()

  const result = useQuery(() => ({
    queryKey: ["searchMemories", user()?.uid, searchQuery()],
    queryFn: () => searchMemoriesWithDetails(user()?.uid, searchQuery()),
    enabled: !!user()?.uid && !!searchQuery().length,
  }))

  // Return getter-based object for reactivity preservation
  return {
    get results() { return result.data?.memories ?? [] },
    get isLoading() { return result.isLoading },
  }
}

// Component that needs search
function SubjectsManagementView() {
  const [searchTerm, setSearchTerm] = createSignal("")
  const searchResults = useSearchMemoriesWithDetails(searchTerm)

  return <div>{searchResults.isLoading ? "Loading..." : "Results"}</div>
}
```

The query lives in the hook created by the component that needs it, not in a global provider.

---

## Decision Framework: Provider vs Direct Query

Use this flowchart to decide whether to create a context provider for a query:

```
START: Should I put this query in a provider?
  |
  |-- Do 3+ unrelated components need this data?
  |   |-- YES -> Continue to next question
  |   +-- NO  -> Use direct query in hook (colocation)
  |
  |-- Is this data expensive to fetch/refetch (>500ms or API budget concern)?
  |   |-- YES -> Continue to next question
  |   +-- NO  -> Use direct query in hook
  |
  |-- Does the data need real-time invalidation across the tree?
  |   |-- YES -> USE PROVIDER (with getter-based return)
  |   +-- NO  -> Check if query depends on auth/global state
  |
  |-- Does this query require global state (auth, user ID)?
  |   |-- YES -> USE PROVIDER (avoids prop drilling for userId)
  |   +-- NO  -> Use direct query with prop
  |
  +-- END: All checks passed?
      |-- YES -> Create getter-based provider (see patterns below)
      +-- NO  -> Use direct query in component/hook
```

### Use a Context Provider When ALL of These Are True:

- [ ] **Broad Consumption**: 3+ unrelated components/branches need this data
- [ ] **Performance Critical**: Query setup or execution is expensive (heavy computation, rate-limited API)
- [ ] **Real-Time Needs**: Data requires watching for changes across the entire subtree
- [ ] **Cache Efficiency**: Deduplication saves significant API budget
- [ ] **Global Dependency**: Query depends on global state (user auth, app theme) that's already in a provider

### Use Direct Query When ANY of These Are True:

- [ ] **Single Component**: Only 1-2 components need this data
- [ ] **Hierarchical Data**: Data flows naturally via props (parent -> child)
- [ ] **Independent Queries**: Each component has unique query parameters (different search terms, IDs)
- [ ] **Lazy Loading**: Component may not even render (conditionally mounted)
- [ ] **Page-Scoped**: Data is specific to one page/screen, not shared across routes

---

## Pattern Recommendations

### Recommended: Getter-Based Context Provider

This pattern preserves SolidJS reactivity while providing shared query access:

```typescript
interface MemoryCountContextValue {
  count: number
  loading: boolean
  error: string | null
  refetch: () => void
}

const MemoryCountContext = createContext<MemoryCountContextValue | undefined>(
  undefined
)

export function MemoryCountProvider(props: { children: JSX.Element }) {
  const { user } = useAuth()
  const queryClient = useQueryClient()

  // Query lives in provider
  const query = useQuery(() => ({
    queryKey: ["memory-count", user()?.uid],
    queryFn: async () => getConversationCount(),
    enabled: !!user()?.uid,
    staleTime: 1000 * 60 * 60, // 1 hour
  }))

  // KEY: Return getters, not destructured values
  const contextValue: MemoryCountContextValue = {
    get count() {
      return query.data?.count ?? 0  // Maintains reactivity
    },
    get loading() {
      return query.isLoading  // Maintains reactivity
    },
    get error() {
      return query.error?.message ?? null
    },
    refetch: () => queryClient.invalidateQueries({ queryKey: ["memory-count", user()?.uid] }),
  }

  return (
    <MemoryCountContext.Provider value={contextValue}>
      {props.children}
    </MemoryCountContext.Provider>
  )
}

export const useMemoryCount = () => {
  const context = useContext(MemoryCountContext)
  if (!context) {
    throw new Error("useMemoryCount must be within MemoryCountProvider")
  }
  return context
}
```

**Why This Works**:

- Getters are functions that execute when accessed, not static values
- Each access to `count` calls the getter, which reads `query.data` reactively
- SolidJS tracks the getter function as a dependency, ensuring updates
- Consumers see natural `.count`, `.loading` without worrying about reactivity

### Avoid: Direct Destructuring in Provider

```typescript
// PROBLEMATIC: Destructured values break reactivity
const contextValue = {
  count: query.data?.count ?? 0, // Static snapshot!
  loading: query.isLoading, // Static snapshot!
}

// Consumer sees:
const { count, loading } = useMemoryCount()
// count and loading never update, even though query.data changed
```

### Recommended: Direct Query Hook (Colocation)

When a query is specific to one component or small subtree:

```typescript
// Hook created for this component's specific needs
function useUserProfile(userId: Accessor<string>) {
  const { user } = useAuth()

  return useQuery(() => ({
    queryKey: ["user-profile", userId()],
    queryFn: () => fetchUserProfile(userId()),
    enabled: !!user()?.uid && !!userId(),
  }))
}

// Component uses it directly - no provider needed
function ProfileCard(props: { userId: Accessor<string> }) {
  const query = useUserProfile(props.userId)

  return (
    <Switch>
      <Match when={query.isLoading}><Skeleton /></Match>
      <Match when={query.error}><Error /></Match>
      <Match when={query.data}>{data => <Profile data={data()} />}</Match>
    </Switch>
  )
}
```

**Why This Works**:

- Query lives close to consumption
- No unnecessary initialization
- Automatic deduplication (solid-query handles it)
- Easier to test and reason about

### Avoid: Queries in Providers Without Reactivity Guards

```typescript
// PROBLEMATIC: Provider query without proper structure
export function UserProvider(props: { children: JSX.Element }) {
  const userQuery = useQuery(...)

  // Directly passing query object breaks reactivity in destructuring
  return (
    <UserContext.Provider value={{ userQuery }}>
      {props.children}
    </UserContext.Provider>
  )
}

// Consumer that destructures gets static values
function Profile() {
  const { userQuery } = useContext(UserContext)
  const { data, isLoading } = userQuery  // Destructuring breaks reactivity!

  return <div>{isLoading ? "Loading" : data.name}</div>
}
```

### Recommended: Query Wrapper Hook Pattern

Create a custom hook that wraps solid-query for better type safety and cleaner API:

```typescript
function useSearchResults(query: Accessor<string>) {
  const { user } = useAuth()

  const result = useQuery(() => ({
    queryKey: ["search", user()?.uid, query()],
    queryFn: () => performSearch(user()?.uid, query()),
    enabled: !!user()?.uid && query().length > 0,
  }))

  // Expose a clean, typed API
  return {
    get results() {
      return result.data?.results ?? []
    },
    get total() {
      return result.data?.total ?? 0
    },
    get isLoading() {
      return result.isLoading
    },
    get error() {
      return result.error?.message
    },
    retry: () => result.refetch(),
  }
}
```

**Benefits**:

- Encapsulates query details
- Forces consistent API shape across hooks
- Easy to refactor query keys or endpoints later
- Type-safe for consumers

---

## Getter Pattern Analysis

### The `get property()` Pattern in Your Codebase

Your codebase uses the getter pattern extensively (e.g., `useMemoryCount`, `useTermsOfService`):

```typescript
get count() {
  return query.data?.count ?? 0
}
```

**Is This the Right Pattern?** YES - With Caveats

**Why It's Excellent**:

1. **Reactivity Preservation**: Each getter execution reads `query.data` reactively
2. **Type Safety**: Return type is clear at call site
3. **Encapsulation**: Implementation details (fallbacks, transformations) hidden
4. **Late Binding**: Evaluation happens at access time, not creation time

**Caveats and Improvements**:

1. **Performance**: Getters are called on every access. Use `createMemo` for expensive transforms:

```typescript
// If accessing multiple times per render, inefficient
const processedCount = () => query.data?.count ?? 0

// Better: Use in createMemo
const memoizedCount = createMemo(() => query.data?.count ?? 0)
```

2. **Consistency**: All returned properties should use getters if ANY does:

```typescript
// MIXED PATTERN - inconsistent reactivity
return {
  get count() {
    return query.data?.count ?? 0
  }, // Reactive
  isLoading: query.isLoading, // Static at creation!
}

// CONSISTENT - all reactive
return {
  get count() {
    return query.data?.count ?? 0
  },
  get isLoading() {
    return query.isLoading
  },
}
```

3. **Documentation**: Getters can look like properties, clarify their nature:

```typescript
/**
 * Memory count (reactive getter - updates when query refreshes)
 */
get count() {
  return query.data?.count ?? 0
}
```

### When NOT to Use Getters

Use accessor functions (`.count()`) or direct returns when:

1. **Property Access Is Infrequent**: If read once per component lifecycle:

```typescript
// Fine to return static value
const initialLoadDone = !!query.data
```

2. **Complex Transformation**: Use `createMemo` instead:

```typescript
// Inefficient - recalculates on every access
get filtered() {
  return query.data?.items?.filter(x => x.active) ?? []
}

// Better - memoized
const filtered = createMemo(() =>
  query.data?.items?.filter(x => x.active) ?? []
)
```

---

## Migration Strategy

### Phase 1: Quick Wins (Low Risk, High Value)

1. **Audit Existing Providers**
   - [ ] List all context providers in `/src/contexts/` and custom hooks with `createContext`
   - [ ] For each, ask: "Do 3+ components truly need this?" If NO, move to hook
   - [ ] Examples: If a provider wraps a single feature area, move to hook

2. **Add Getter Consistency**
   - [ ] Review all getter-based returns in hooks
   - [ ] Ensure ALL returned properties use `get` pattern if ANY do
   - [ ] Files to check: `useMemoryCount.tsx`, `useTermsOfService.ts`, `useSearchMemoriesWithDetails`

3. **Document Query Patterns**
   - [ ] Add CLAUDE.md section: "Solid Query vs Providers"
   - [ ] Link to this report
   - [ ] Include decision flowchart for team reference

### Phase 2: Medium Effort (Moderate Risk, Medium Value)

1. **Refactor Component-Specific Queries**
   - [ ] `useModelPreferences` - Depends only on user data, could be hook
   - [ ] Move single-component queries from providers to colocated hooks
   - [ ] Update imports across components

2. **Optimize Provider Dependencies**
   - [ ] `ServicesProvider` - Consider lazy initialization if not always needed
   - [ ] Verify all provider queries have `enabled` conditions when appropriate
   - [ ] Check for waterfalls in existing audit

3. **Add Memoization Where Needed**
   - [ ] Complex transformations in getters should use `createMemo`
   - [ ] Example: `useTopSubjects().subjects` flattens pages - wrap in memo

### Phase 3: Complex Refactoring (Higher Risk, Specific Value)

1. **Fix Identified Waterfalls**
   - [ ] `useModelPreferences` waterfall: Add explicit `enabled` check
   - [ ] `useMemoryNetwork` dual-call pattern: Consider combined endpoint
   - [ ] `useTopSubjectsMemories` fallback: Move logic to backend

2. **Implement Parallel Query Initialization**
   - [ ] Review component initialization order
   - [ ] Ensure independent providers load in parallel, not sequence
   - [ ] Use Solid Query's automatic deduplication across hooks

3. **Add Custom ESLint Rules** (Optional)
   - [ ] Catch destructuring of query results: `const { data } = createQuery(...)`
   - [ ] Warn against accessing query data outside reactive context
   - [ ] Enforce getter pattern in context providers

---

## Recommendations for This Codebase

### Immediate Actions (This Week)

1. **Keep Current Provider Patterns**
   - Your `MemoryCountProvider`, `ComposeProvider`, and `ServicesProvider` are excellent examples
   - No refactoring needed - they follow best practices

2. **Document Decision Framework**
   - Create `/docs/queries/provider-vs-direct-queries.md`
   - Copy decision flowchart from this report
   - Reference in CLAUDE.md

3. **Review Hook APIs**
   - Ensure all custom hooks returning query state use getter pattern
   - Check for mixed patterns (some getters, some static)

### Short-term (This Sprint)

1. **Fix `useModelPreferences` Waterfall**
   - Current: Reads `userQuery.data` in `queryFn`, but `enabled` doesn't wait for user
   - Proposed: Add `enabled: !!user() && !userQuery.isLoading`
   - Or: Combine into single hook that waits properly

2. **Consolidate `useMemoryNetwork` Calls**
   - Current: Sequential `getMemoryById` -> `getComprehensivePairDetails`
   - Proposed: Backend endpoint returns both in one call (like `searchMemoriesWithDetails`)

3. **Add Type Safety to Providers**
   - Ensure context types match provider value type
   - Catch missing error handling in all queries

### Long-term (Next Quarter)

1. **Query Optimization Pass**
   - Profile query execution times
   - Identify slow queries and consider caching strategies
   - Evaluate `staleTime` and `gcTime` settings across queries

2. **Real-time Subscriptions**
   - Current: Manual invalidation via `onMemoryUpdated`
   - Future: Consider WebSocket provider for true real-time updates

3. **Query State Logging**
   - Consider persisting some query state to IndexedDB (already done for count)
   - Evaluate for other expensive queries

---

## Key Principles Distilled

For quick reference during code reviews:

1. **Colocation Over Collection**: Put queries as close as possible to where they're used
2. **Getters Over Snapshots**: If a provider wraps a query, use getters to maintain reactivity
3. **Three-Component Rule**: Create a provider when 3+ unrelated components share data
4. **Dependency Clarity**: Make `enabled` conditions explicit; avoid subtle waterfalls
5. **Cache Strategy**: Use `staleTime` and `gcTime` appropriately for each query type

---

_Report by Architect - Building solid foundations_
