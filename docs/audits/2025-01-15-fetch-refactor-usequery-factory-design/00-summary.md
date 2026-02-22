# Audit Summary: Fetch Refactor & useQuery Factory Design

**Lead Auditor**: Claude (Coordinator)
**Date**: 2025-01-15
**Audit Type**: Architecture & Boilerplate Reduction
**Scope**: All fetch calls and useQuery patterns in ditto-app

---

## Audit Team

| Auditor            | Specialty           | Status      | Key Finding                        |
| ------------------ | ------------------- | ----------- | ---------------------------------- |
| 🔍 Scout           | Pattern Catalog     | ✅ Complete | 18 queries, ~286 lines reducible   |
| 🏗️ Architect-Alpha | Composition Pattern | ✅ Complete | Small composable primitives        |
| 🔧 Architect-Beta  | Builder Pattern     | ✅ Complete | Fluent API with IDE autocomplete   |
| ⚡ Architect-Gamma | Wrapper Hook        | ✅ Complete | Single useDittoQuery with defaults |

---

## Executive Summary

The audit identified **1 fetch call needing immediate refactoring** and **~286 lines of reducible boilerplate** across 18 useQuery hooks. Three distinct architectural approaches were designed, each with different tradeoffs between explicitness, discoverability, and simplicity.

**Overall Status**: ⚠️ Needs Attention - Significant boilerplate opportunity

---

## Key Findings

### Immediate Action Required

| File                                       | Issue                                              | Priority |
| ------------------------------------------ | -------------------------------------------------- | -------- |
| `src/hooks/useConversationHistory.tsx:122` | Direct `fetch()` bypassing `fetchWithDittoHeaders` | 🔴 High  |

This fetch call is missing Ditto headers (`X-Device-ID`, `X-App-Version`, `X-Platform`, `X-Email`).

### Boilerplate Metrics

| Pattern                    | Occurrences | Lines Each | Total Reducible |
| -------------------------- | ----------- | ---------- | --------------- |
| Auth check + enabled guard | 14          | 3-5        | ~60             |
| Result error handling      | 14          | 4-6        | ~70             |
| Getter-based returns       | 10          | 8-12       | ~100            |
| Zod validation in queryFn  | 8           | 6-8        | ~56             |
| **Total**                  |             |            | **~286 lines**  |

---

## Architecture Proposals Comparison

| Aspect                  | Composition (Alpha) | Builder (Beta) | Wrapper (Gamma) |
| ----------------------- | ------------------- | -------------- | --------------- |
| **Learning Curve**      | Gradual             | Medium         | Minimal         |
| **IDE Discoverability** | Low                 | Excellent      | Good            |
| **Explicitness**        | Maximum             | High           | Medium          |
| **Bundle Size**         | Tree-shakeable      | ~2KB           | ~1KB            |
| **Migration Effort**    | Medium              | Medium         | Low             |
| **Lines Saved**         | 50-70%              | 50-70%         | 60-80%          |

### Recommendation

**Start with Architect-Gamma's `useDittoQuery` wrapper** for immediate impact:

- Lowest friction to adopt
- Covers 95% of use cases
- Can be extended with composition primitives later if needed

---

## Detailed Proposal Summaries

### 🏗️ Architect-Alpha: Composition Pattern

**Philosophy**: Small, composable functions that do one thing well.

**Key Primitives**:

- `createAuthenticatedFetcher` - Fetch + Zod validate
- `toThrowingFn` / `throwOnError` - Result → throwing
- `createAuthGatedQuery` - Query with auto-enabled
- `createValidatedFetch` - Fetch returning Result<T>

**Example**:

```typescript
export function useUser() {
  return createAuthGatedQuery({
    queryKey: (uid) => ["user", uid],
    queryFn: toThrowingFn(getUser),
    staleTime: 10 * 60 * 1000,
  })
}
```

**Best For**: Teams who value explicit control and tree-shaking.

---

### 🔧 Architect-Beta: Builder Pattern

**Philosophy**: Fluent API with IDE autocomplete for discoverability.

**Example**:

```typescript
export function useUser() {
  return createQuery<User>()
    .forKey(["user"])
    .fromUrl((userId) => `${BASE_URL}/api/v2/users/${userId}`)
    .withAuth()
    .withSchema(UserSchema)
    .withCacheTime(10 * 60 * 1000)
    .build()
}
```

**Best For**: Teams who prioritize IDE discoverability and method chaining.

---

### ⚡ Architect-Gamma: Wrapper Hook

**Philosophy**: Sensible defaults with escape hatches.

**Example**:

```typescript
export function useUser() {
  return useDittoQuery({
    queryKey: "user",
    url: (userId) => `/api/v2/users/${userId}`,
    schema: UserSchema,
    staleTime: 10 * 60 * 1000,
  })
}
```

**Best For**: Teams who want maximum boilerplate reduction with minimal learning curve.

---

## Consolidated Recommendations

### Immediate Actions (This Week)

1. [ ] **Fix fetch call** in `useConversationHistory.tsx:122` - _via Scout_
2. [ ] **Choose approach** - Review all three proposals and select one
3. [ ] **Create `src/lib/query/`** or `src/lib/useDittoQuery.ts` - _via chosen Architect_

### Short-Term (Next 2 Weeks)

4. [ ] Implement chosen factory/wrapper
5. [ ] Migrate 3-5 simple hooks as proof of concept
6. [ ] Update CLAUDE.md with new patterns

### Medium-Term (Month)

7. [ ] Migrate remaining 13+ hooks
8. [ ] Centralize query keys in `queryKeys.ts`
9. [ ] Align `prefetchQueries.ts` with new pattern

---

## Individual Reports

- [🔍 Scout's Pattern Catalog](./01-scout-pattern-catalog.md)
- [🏗️ Architect-Alpha's Composition Design](./02-architect-alpha-composition.md)
- [🔧 Architect-Beta's Builder Design](./03-architect-beta-builder.md)
- [⚡ Architect-Gamma's Wrapper Design](./04-architect-gamma-wrapper.md)

---

_Audit coordinated by Claude - Lead Auditor_
