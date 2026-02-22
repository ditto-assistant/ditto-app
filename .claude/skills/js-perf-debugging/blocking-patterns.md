# Blocking Patterns & Fixes

## 1. createResource Without initialValue

**Problem**: Triggers Suspense during loading

```typescript
// BLOCKING - will suspend
const [data] = createResource(source, fetcher)
```

**Fix**: Add initialValue to prevent Suspense

```typescript
// NON-BLOCKING - returns initialValue during load
const [data] = createResource(source, fetcher, { initialValue: undefined })
```

## 2. Multiple createResource Instances

**Problem**: Each hook call creates new resource, causing duplicates

```typescript
// WRONG - creates new resource on every call
export const useAuthToken = () => {
  const [token] = createResource(user, () => getIdToken())
  return token
}
```

**Fix**: Lift resource to context provider

```typescript
// RIGHT - single resource in provider
export const AuthProvider = (props) => {
  const [token] = createResource(
    user,
    (u) => u.getIdToken(),
    { initialValue: undefined }
  )

  return (
    <AuthContext.Provider value={{ token }}>
      {props.children}
    </AuthContext.Provider>
  )
}

export const useAuthToken = () => useContext(AuthContext).token
```

## 3. TanStack Query Without placeholderData

**Problem**: Shows loading state, can feel slow

```typescript
// No immediate data
const query = useQuery(() => ({
  queryKey: ["data"],
  queryFn: fetchData,
}))
```

**Fix**: Add placeholderData for instant render

```typescript
// Renders immediately with placeholder
const query = useQuery(() => ({
  queryKey: ["data"],
  queryFn: fetchData,
  placeholderData: { isStreaming: false }, // sensible default
}))
```

## 4. Suspense Boundary Wrapping Multiple Components

**Problem**: One slow component blocks everything

```tsx
// BLOCKING - all children blocked by slowest
<Suspense fallback={<Skeleton />}>
  <FastComponent />
  <SlowComponent /> {/* Blocks FastComponent */}
</Suspense>
```

**Fix**: Separate boundaries or remove them

```tsx
// Option A: Separate boundaries
<FastComponent />
<Suspense fallback={<Skeleton />}>
  <SlowComponent />
</Suspense>

// Option B: Component handles own loading (preferred)
<FastComponent />
<SlowComponent />  {/* Uses internal loading state */}
```

## 5. Service Worker Competing with Auth

**Problem**: Service worker IndexedDB access blocks Firebase auth

```
[PERF] Auth state changed: 20000ms  // 20 seconds!
```

**Fix**: Defer service worker registration

```typescript
// In App.tsx or main entry
if (typeof window !== "undefined") {
  const deferInit = window.requestIdleCallback || ((cb) => setTimeout(cb, 1000))
  deferInit(() => {
    initServiceWorker()
  })
}
```

## 6. Query Cache with Mutable Keys

**Problem**: Mutable data in cache keys causes cache misses

```typescript
// BAD - texts can change, breaking cache
queryKey: ["subjects", subjectTexts.join(",")]
```

**Fix**: Use stable identifiers for keys

```typescript
// GOOD - IDs are stable
queryKey: ["subjects", subjectIds.sort().join("|")]

// Pass mutable data to API, not cache key
queryFn: () => api.search({ texts: subjectTexts })
```

## 7. Global Event Listeners Always Active

**Problem**: Listeners capture events from unintended components

```typescript
// BAD - always listening
useEffect(() => {
  window.addEventListener("keydown", handler)
  return () => window.removeEventListener("keydown", handler)
}, [])
```

**Fix**: Gate on visibility and focus

```typescript
createEffect(() => {
  if (!isOpen()) return // Gate on visibility
  if (document.activeElement !== targetElement) return // Gate on focus

  const handler = (e) => {
    e.preventDefault()
    e.stopPropagation() // Defense in depth
    // ...
  }
  window.addEventListener("keydown", handler)
  onCleanup(() => window.removeEventListener("keydown", handler))
})
```

## 8. Suspense for Internal Data Fetches

**Problem**: SolidJS Suspense catches ALL async operations

```tsx
// Skeleton reappears during refetches
<Suspense fallback={<Skeleton />}>
  <ComponentWithQuery />
</Suspense>
```

**Fix**: Use createResource with suspense: false + Show

```typescript
const [data] = createResource(fetcher, { suspense: false })

return (
  <Show when={!data.loading} fallback={<Skeleton />}>
    <Content data={data()} />
  </Show>
)
```

## Anti-Pattern Summary

| Anti-Pattern                          | Fix                               |
| ------------------------------------- | --------------------------------- |
| createResource without initialValue   | Add `{ initialValue: undefined }` |
| Multiple resource instances           | Lift to provider context          |
| useQuery without placeholderData      | Add sensible default              |
| Suspense wrapping multiple components | Separate or remove                |
| Service worker blocking auth          | Defer with requestIdleCallback    |
| Mutable cache keys                    | Use stable IDs                    |
| Always-active global listeners        | Gate on visibility/focus          |
