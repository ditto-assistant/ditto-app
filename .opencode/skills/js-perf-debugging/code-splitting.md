# Code Splitting & Lazy Loading

## LazyShow Pattern (Core Pattern)

The most effective pattern for lazy-loaded modals with internal data fetching:

```typescript
function LazyShow<T extends Component>(props: {
  load: () => Promise<{ default: T }>
  fallback: JSX.Element
  children: (Comp: T) => JSX.Element
}) {
  const [mod] = createResource(props.load, { suspense: false })

  return (
    <Show when={mod()} fallback={props.fallback}>
      {(m) => props.children(m().default)}
    </Show>
  )
}
```

**Key Benefits**:

- Skeleton renders synchronously (no JS chunk needed)
- Chunk loads in parallel with skeleton display
- **Critical**: Only chunk load shows skeleton, not internal data fetches
- Prevents Suspense boundary propagation to parent components

## Using LazyShow

```tsx
<LazyShow
  load={() => import("@/components/modals/Settings")}
  fallback={<SettingsSkeletonModal />}
>
  {(Settings) => <Settings />}
</LazyShow>
```

## Modal Registry Pattern

Centralize lazy loading with consistent skeleton fallbacks:

```typescript
const modalRegistry: ModalRegistry = {
  settings: {
    component: () => (
      <LazyShow
        load={() => import("@/components/modals/Settings")}
        fallback={<SettingsSkeletonModal />}
      >
        {(Settings) => <Settings />}
      </LazyShow>
    ),
  },
  memories: {
    component: () => (
      <LazyShow
        load={() => import("@/components/modals/MemoriesDashboard")}
        fallback={<MemoriesSkeletonModal />}
      >
        {(Memories) => <Memories />}
      </LazyShow>
    ),
  },
}
```

## Three-Tier Loading Timeline

```
User clicks modal button
        ↓
SYNCHRONOUS (instant)
- Modal state updates
- Modal wrapper renders
- Skeleton renders
        ↓
ASYNC - Chunk Loading (~50-200ms)
- Skeleton visible during this phase
- Dynamic import() fetches JS chunk
        ↓
COMPONENT RENDER
- Real component replaces skeleton
- Component triggers its own data fetches
- Component handles its own loading states
```

## Prefetching Strategy

Use `requestIdleCallback` for background prefetching:

```typescript
export function prefetchModals() {
  const prefetch = () => {
    import("@/components/modals/Settings")
    import("@/components/modals/ImageViewer")
    import("@/components/modals/Memories")
  }

  if ("requestIdleCallback" in window) {
    requestIdleCallback(prefetch)
  } else {
    setTimeout(prefetch, 100) // Safari fallback
  }
}

// Call after app is interactive
onMount(() => prefetchModals())
```

**Benefits**:

- Uses browser idle time
- Modal access feels instant when prefetch completes
- Better than hover-based prefetch (works on mobile)

## Skeleton Design Principles

1. **Synchronous rendering** - Plain Tailwind divs, no async operations
2. **Accurate structure** - Match actual component layout
3. **Muted colors** - Use `bg-muted/60` for placeholder elements
4. **Subtle animation** - 2-second pulse (slower to avoid aggression)
5. **No scaling effects** - Avoid `transform: scale()` in animations

```tsx
const SettingsSkeleton = () => (
  <div class="p-4 space-y-4">
    <div class="h-4 bg-muted/60 rounded w-3/4 animate-[pulse_2s_ease-in-out_infinite]" />
    <div class="h-4 bg-muted/60 rounded w-1/2 animate-[pulse_2s_ease-in-out_infinite]" />
    <div class="space-y-3 mt-6">
      <div class="h-12 bg-muted/60 rounded animate-[pulse_2s_ease-in-out_infinite]" />
      <div class="h-12 bg-muted/60 rounded animate-[pulse_2s_ease-in-out_infinite]" />
    </div>
  </div>
)
```

## Bundle Optimization Results

**Before**: 1,335 KB main bundle
**After**: 591 KB main bundle (56% reduction)

Targeted approach:

- Lazy load heavy modals: Settings, Memories, Personality, MemoryNetwork, ImageViewer
- Keep synchronous: ComposeModal (frequently used), TokenModal (small)
- **Critical discovery**: vis-network (558 KB) was included even after lazy loading Settings because MemoryNetwork imported it synchronously

## What to Lazy Load

| Component                         | Size     | Lazy Load?     |
| --------------------------------- | -------- | -------------- |
| Heavy visualization (vis-network) | 558KB    | Yes            |
| Feature-rich modals               | 50-100KB | Yes            |
| Frequently used modals            | Small    | No (keep sync) |
| Core layout components            | Any      | No             |

## Avoiding Skeleton Flash

For cached data, skip skeleton:

```tsx
<Show when={query.isLoading && !query.data} fallback={null}>
  <Skeleton />
</Show>
<Show when={query.data}>
  <Content data={query.data} />
</Show>
```

This prevents skeleton flash when data is already cached.
