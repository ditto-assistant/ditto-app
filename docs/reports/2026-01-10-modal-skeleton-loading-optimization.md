# Modal Skeleton Loading Optimization

**Author**: Peyton-Spencer\
**Date**: 2026-01-10\
**Topics Covered**: Code splitting, lazy loading, SolidJS Suspense patterns, modal UX optimization, skeleton loading states

---

## Table of Contents

- [Executive Summary](#executive-summary)
- [Key Accomplishments](#key-accomplishments)
- [Technical Changes](#technical-changes)
- [Code References](#code-references)
- [Challenges & Solutions](#challenges--solutions)
- [Decisions Made](#decisions-made)
- [Testing & Iteration](#testing--iteration)
- [Next Steps](#next-steps)

---

## Executive Summary

Implemented instant modal skeleton loading for lazy-loaded modals in the HeyDitto SolidJS frontend. The goal was to replace button spinners with a "snappier" UX where modal shells appear instantly with skeleton placeholders, then content loads asynchronously. A key technical challenge was ensuring skeletons only appear during chunk loading, not during subsequent data fetches from solid-query.

The solution involved creating a custom `LazyShow` component and updating `LazyModal` to use `createResource` with `suspense: false` instead of SolidJS `Suspense`, which catches ALL async operations including data fetches.

[back to top](#table-of-contents)

---

## Key Accomplishments

- Created `LazyShow` component for lazy loading without Suspense boundary side effects
- Updated `LazyModal` to use `createResource` with `suspense: false` for chunk-only skeleton display
- Converted skeleton components from Kobalte (lazy-loaded) to plain Tailwind divs (synchronous)
- Implemented instant skeleton loading for Settings, Memories, and Personality modals
- Reduced pulse animation aggressiveness (2s duration, 60% opacity)
- Maintained code splitting benefits while improving perceived performance

[back to top](#table-of-contents)

---

## Technical Changes

### LazyShow Component

Created a new pattern for lazy loading components without Suspense catching internal async operations:

```tsx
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

**Key insight**: SolidJS `Suspense` catches ALL async operations within its boundary, including solid-query data fetches. Using `createResource` with `suspense: false` + `Show` component only triggers the fallback during the initial module load.

### LazyModal Update

Updated `LazyModal` to accept a `load` prop instead of children, using the same `createResource` pattern internally:

```tsx
export default function LazyModal<T extends Component>(
  props: LazyModalProps<T>
) {
  const [mod] = createResource(props.load, { suspense: false })

  return (
    <Modal id={props.id} title={props.title} icon={props.icon}>
      <Show when={mod()} fallback={props.skeleton}>
        {(m) => {
          const Content = m().default
          return <Content />
        }}
      </Show>
    </Modal>
  )
}
```

### Skeleton Component Conversion

Converted skeletons from Kobalte Skeleton component to plain Tailwind divs:

- Kobalte components may be lazy-loaded, defeating the purpose of instant skeletons
- Plain Tailwind divs render synchronously
- Subtle pulse animation: `animate-[pulse_2s_ease-in-out_infinite]` with `bg-muted/60`

### Modal Registry Pattern

| Modal       | Pattern                                 | Reason                           |
| ----------- | --------------------------------------- | -------------------------------- |
| Settings    | `LazyShow` + `SettingsSkeletonModal`    | Renders its own Modal internally |
| Memories    | `LazyModal` with `load` prop            | Uses external Modal wrapper      |
| Personality | `LazyShow` + `PersonalitySkeletonModal` | Renders its own Modal internally |

[back to top](#table-of-contents)

---

## Code References

- Frontend: [`src/App.tsx`](../../src/App.tsx) - Added LazyShow component, skeleton modals, updated modal registry
- Frontend: [`src/components/modals/LazyModal.tsx`](../../src/components/modals/LazyModal.tsx) - Updated to use createResource pattern with load prop
- Frontend: [`src/components/modals/skeletons/MemoriesSkeleton.tsx`](../../src/components/modals/skeletons/MemoriesSkeleton.tsx) - Plain Tailwind skeleton for Memories modal
- Frontend: [`src/components/modals/skeletons/PersonalitySkeleton.tsx`](../../src/components/modals/skeletons/PersonalitySkeleton.tsx) - Plain Tailwind skeleton for Personality modal
- Frontend: [`src/lib/prefetchModals.ts`](../../src/lib/prefetchModals.ts) - Prefetch paths for lazy-loaded modals

[back to top](#table-of-contents)

---

## Challenges & Solutions

### Challenge 1: Suspense Catching Data Fetches

**Problem**: SolidJS `Suspense` catches ALL async operations within its boundary, not just lazy imports. This caused skeletons to reappear during solid-query data refetches, which was undesirable.

**Solution**: Created `LazyShow` component using `createResource` with `suspense: false` option. This bypasses the Suspense boundary, allowing the `Show` component to only react to the module load state, not internal data fetches.

### Challenge 2: Kobalte Skeletons Not Instant

**Problem**: Kobalte Skeleton components were being lazy-loaded themselves, causing a delay before skeletons appeared. User reported seeing "no visible pending state" instead of instant skeleton.

**Solution**: Converted all skeleton components to plain Tailwind divs with `animate-[pulse_2s_ease-in-out_infinite]` class. These render synchronously as part of the main bundle.

### Challenge 3: Aggressive Pulse Animation

**Problem**: Default Tailwind `animate-pulse` was too aggressive with visible scaling/growing effect.

**Solution**: Used custom animation timing `animate-[pulse_2s_ease-in-out_infinite]` with muted opacity `bg-muted/60` for a subtler effect.

### Challenge 4: Modal Shell vs Content Separation

**Problem**: Some modals (Settings, Personality) render their own Modal internally, while others (Memories) use an external wrapper. Different patterns needed for each.

**Solution**:

- For modals rendering their own Modal: Use `LazyShow` with a full skeleton modal as fallback
- For modals using external wrapper: Use `LazyModal` which provides the Modal shell and accepts a `load` prop

[back to top](#table-of-contents)

---

## Decisions Made

1. **Use `createResource` with `suspense: false` over `Suspense`**: Gives control over what triggers skeleton display, avoiding unwanted skeleton reappearance during data fetches.

2. **Plain Tailwind over Kobalte for skeletons**: Ensures synchronous rendering of skeletons without lazy loading overhead.

3. **Separate patterns for different modal types**: `LazyShow` for modals that render their own shell, `LazyModal` for modals needing an external shell.

4. **Keep Personality's internal loading states**: Personality modal has nice internal loading states that should remain for data fetches; skeleton only for chunk load.

5. **Detailed skeletons for Memories**: User specifically wanted to keep the detailed skeleton with search bar, subject chips, and memory cards.

[back to top](#table-of-contents)

---

## Testing & Iteration

### Iteration Cycles

| Iteration | Focus                          | Changes                                           | Result                                        |
| --------- | ------------------------------ | ------------------------------------------------- | --------------------------------------------- |
| 1         | Initial LazyModal + Suspense   | Created LazyModal wrapper with Suspense fallback  | Skeletons appeared during data refetches      |
| 2         | Kobalte to Tailwind conversion | Replaced Kobalte Skeleton with Tailwind divs      | Still showed skeleton during refetches        |
| 3         | Subtle animation               | Changed pulse to 2s with 60% opacity              | Animation improved but refetch issue remained |
| 4         | LazyShow with createResource   | Used `suspense: false` option with Show component | Skeleton only shows during chunk load ✅      |
| 5         | Apply to all modals            | Extended pattern to Memories and Personality      | All modals have instant skeleton loading ✅   |

### Build Verification

- All builds successful after each iteration
- Main bundle: ~597 KB (slightly increased due to inline skeletons)
- Code splitting maintained for modal content chunks

[back to top](#table-of-contents)

---

## Next Steps

1. **User testing**: Verify the "instaclick" feeling is achieved in production environment
2. **Consider applying pattern to other lazy components**: ImageViewer, MemoryNetwork if needed
3. **Monitor prefetch effectiveness**: Ensure modal chunks are prefetched during idle time
4. **Consider skeleton customization**: Allow per-modal skeleton configuration if needed
5. **Performance metrics**: Measure perceived load time improvement

[back to top](#table-of-contents)
