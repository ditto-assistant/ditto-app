# Solid Query Patterns Audit - Overview

**Date**: January 2026
**Scope**: TanStack Solid Query usage patterns in the Ditto codebase
**Purpose**: Document best practices and common pitfalls for React-to-Solid migrations

---

## Executive Summary

Solid Query (@tanstack/solid-query) requires different patterns than React Query due to SolidJS's fine-grained reactivity model. This audit documents the key differences, common mistakes, and recommended patterns to ensure correct and performant query implementations.

---

## Key Findings

### Critical Differences from React Query

| Aspect            | React Query           | Solid Query                          |
| ----------------- | --------------------- | ------------------------------------ |
| **Result Access** | Destructure freely    | Never destructure - use query object |
| **Reactivity**    | Component re-renders  | Fine-grained property tracking       |
| **Suspense**      | Opt-in via config     | Native integration                   |
| **Options**       | Plain object          | Function returning object            |
| **Optimization**  | `notifyOnChangeProps` | Automatic - not needed               |

### Risk Areas

1. **Destructuring Query Results** (High Risk)
   - Breaks reactivity completely
   - Values become static snapshots
   - Silent failure - no errors, just stale data

2. **Data Access Outside Reactive Context** (High Risk)
   - Accessing `query.data` in component body (not JSX)
   - Values captured once at component creation
   - Must access in JSX, effects, or memos

3. **Missing Suspense Boundaries** (Medium Risk)
   - Queries suspend by default near Suspense
   - Without boundaries, components may not render
   - Can cause blank screens during loading

4. **Waterfall Queries** (Medium Risk)
   - Unnecessary `enabled` dependencies
   - Independent queries should fetch in parallel
   - Review all `enabled` options for actual dependencies

---

## Recommended Patterns

### Query Declaration

```typescript
// Standard pattern
const query = createQuery(() => ({
  queryKey: ["resource", resourceId()],
  queryFn: () => fetchResource(resourceId()),
}))
```

### State Handling

```typescript
// Use Switch/Match for mutually exclusive states
<Switch>
  <Match when={query.isPending}><Skeleton /></Match>
  <Match when={query.isError}><Error error={query.error} /></Match>
  <Match when={query.isSuccess}><Content data={query.data!} /></Match>
</Switch>
```

### Suspense Integration

```typescript
// Wrap query consumers in Suspense
<ErrorBoundary fallback={ErrorPage}>
  <Suspense fallback={<Loading />}>
    <QueryConsumer />
  </Suspense>
</ErrorBoundary>
```

---

## Audit Checklist

When reviewing Solid Query code, check for:

- [ ] No destructuring of query results (`const { data } = createQuery(...)`)
- [ ] Query data accessed only in reactive contexts (JSX, effects, memos)
- [ ] Query keys include all dependencies that affect the fetch
- [ ] `enabled` option only used for actual data dependencies
- [ ] Appropriate Suspense/ErrorBoundary boundaries
- [ ] Loading states handled (via Suspense or explicit checks)
- [ ] Error states handled (via ErrorBoundary or explicit checks)

---

## Documentation Created

As part of this audit, the following skill documentation was created:

- **`/Users/peyton/code/ditto/ditto-app/.claude/skills/solidjs-patterns/solid-query.md`**
  - Comprehensive Solid Query patterns guide
  - Key differences from React Query
  - Core patterns with code examples
  - Common mistakes and corrections
  - Quick reference table

---

## Related Documentation

- `/Users/peyton/code/ditto/ditto-app/.claude/skills/solidjs-patterns/reactivity.md` - Reactivity fundamentals
- `/Users/peyton/code/ditto/ditto-app/.claude/skills/solidjs-patterns/anti-patterns.md` - General SolidJS anti-patterns
- `/Users/peyton/code/ditto/ditto-app/.claude/skills/solidjs-patterns/performance.md` - Performance optimization

---

## Next Steps

1. Review existing query implementations for destructuring anti-pattern
2. Ensure Suspense boundaries exist for all query consumers
3. Audit `enabled` options for unnecessary waterfalls
4. Consider adding ESLint rules to catch destructuring of query results
