# Network Waterfall Analysis

## Using Browser DevTools

1. Open Network tab
2. Hard refresh with cache disabled (`Cmd+Shift+R`)
3. Look for:
   - **Duplicate requests** (same URL multiple times)
   - **Waterfall chains** (request B waits for request A)
   - **Blocking requests** (long bar before content renders)

## Identifying Duplicates

Example network trace showing problem:

```
Request 1: /api/subjects?limit=15  (useMemoryStats)
Request 2: /api/subjects?limit=20  (SubjectsView)
Request 3: /api/subjects?limit=20  (re-render duplicate!)
Request 4: /api/related             (waterfall - waits for #2)
```

After fix:

```
Request 1: /api/subjects?limit=15  (shared hook)
Request 2: /api/related            (parallel, not waterfall)
```

## Consolidating Duplicate Calls

**Problem**: Multiple hooks fetching same data

```typescript
// Hook A
const stats = useQuery(() => ({
  queryKey: ["subjects", 15],
  queryFn: () => fetchSubjects(15),
}))

// Hook B (different component)
const list = useQuery(() => ({
  queryKey: ["subjects", 20],
  queryFn: () => fetchSubjects(20),
}))
```

**Fix**: Create single source of truth

```typescript
// Shared hook with infinite query
export function useTopSubjects() {
  const query = createInfiniteQuery(() => ({
    queryKey: ["top-subjects", userId],
    queryFn: ({ pageParam = 0 }) => fetchSubjects({ offset: pageParam }),
    getNextPageParam: (lastPage) => lastPage.nextOffset,
  }))

  return {
    // All data for list views
    allSubjects: () => query.data?.pages.flatMap((p) => p.results) ?? [],
    // First page for stats/AI context
    topSubjects: () => query.data?.pages[0]?.results ?? [],
    // Pagination controls
    fetchNextPage: query.fetchNextPage,
    hasNextPage: query.hasNextPage,
  }
}

// Other hooks derive from shared source
export function useMemoryStats() {
  const { topSubjects } = useTopSubjects()
  return { topSubjects: topSubjects().slice(0, 15) }
}
```

## TanStack Query Deduplication

TanStack Query automatically deduplicates by `queryKey`:

```typescript
// These two calls result in ONE network request
// Component A
useQuery(() => ({ queryKey: ["user", id], queryFn: fetchUser }))

// Component B (same queryKey)
useQuery(() => ({ queryKey: ["user", id], queryFn: fetchUser }))
```

**Key**: Use identical `queryKey` arrays for automatic deduplication.

## Preventing Waterfalls

**Problem**: Sequential requests

```typescript
// Request 1 must complete before Request 2 starts
const user = await fetchUser()
const posts = await fetchPosts(user.id)
```

**Fix**: Parallel requests where possible

```typescript
// Both start immediately
const [user, posts] = await Promise.all([
  fetchUser(),
  fetchPosts(userId), // If we know userId already
])
```

For dependent queries in TanStack:

```typescript
const userQuery = useQuery(() => ({
  queryKey: ["user"],
  queryFn: fetchUser,
}))

const postsQuery = useQuery(() => ({
  queryKey: ["posts", userQuery.data?.id],
  queryFn: () => fetchPosts(userQuery.data!.id),
  enabled: !!userQuery.data?.id, // Only runs when user loaded
}))
```

## Using Claude in Chrome MCP

```typescript
// Read network requests filtered by API
mcp__claude-in-chrome__read_network_requests({
  tabId: TAB_ID,
  urlPattern: "api.example.com"
})
```

## Instant UI Updates Without Network

For mutations, update cache directly instead of refetching:

```typescript
// Instead of triggering network refetch
queryClient.invalidateQueries({ queryKey: ["subjects"] })

// Update cache directly (instant UI)
queryClient.setQueryData(["subjects", userId], (oldData) => ({
  ...oldData,
  pages: oldData.pages.map((page) => ({
    ...page,
    results: page.results.map((item) =>
      item.id === updatedId ? { ...item, ...updates } : item
    ),
  })),
}))
```

## Verification

After optimization:

- [ ] Each endpoint called only once
- [ ] No waterfall chains (requests start in parallel)
- [ ] Cache updates don't trigger unnecessary refetches
- [ ] Query keys use stable identifiers
