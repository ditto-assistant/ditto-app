---
name: js-perf-debugging
description: JavaScript and SolidJS performance debugging techniques. Use when diagnosing slow initial load, blocking queries, Loading/stale-content issues, or optimizing hot path rendering. Covers timing instrumentation, network waterfall analysis, and fixing blocking patterns.
---

# JavaScript Performance Debugging

A comprehensive toolkit for diagnosing and fixing performance issues in JavaScript/SolidJS applications.

## Quick Diagnosis Checklist

1. **Add timing instrumentation** to suspect components → [timing-instrumentation.md](timing-instrumentation.md)
2. **Check Network tab** for duplicate/waterfall requests → [network-analysis.md](network-analysis.md)
3. **Identify blocking patterns** (async memos, Query v6 reads) → [blocking-patterns.md](blocking-patterns.md)
4. **Optimize code splitting** (LazyShow, prefetch) → [code-splitting.md](code-splitting.md)
5. **Fix scroll/animation issues** → [scroll-animation.md](scroll-animation.md)
6. **Handle platform issues** (iOS PWA, safe areas) → [ios-pwa.md](ios-pwa.md)

## When to Use This Skill

- Diagnosing slow initial page load
- Finding blocking queries in the hot path
- Debugging Loading boundary ownership and stale-while-revalidate
- Analyzing network request waterfalls
- Optimizing render performance
- Fixing scroll position loss on layout changes
- Debugging animation override issues
- Handling iOS PWA-specific problems

## Key Metrics to Target

| Metric                       | Good                | Source          |
| ---------------------------- | ------------------- | --------------- |
| FCP (First Contentful Paint) | <500ms              | Performance API |
| Main bundle size             | <600KB              | Build output    |
| API call deduplication       | 1 call per endpoint | Network tab     |
| Memory baseline              | Stable, no leaks    | DevTools Memory |

## Historical Results from This Codebase

These are historical measurements, not verified current baselines.

- **Auth blocking fix**: 20+ seconds → <500ms (service worker IndexedDB competition)
- **API deduplication**: 3 calls → 1 call for subjects endpoint
- **Bundle reduction**: 1,335KB → 591KB (56% reduction via code splitting)
- **SolidJS vs React**: 42% faster FCP, 49% less memory, 7.6x faster scripts

## Verification Checklist

After applying fixes:

- [ ] Only 1 API call per endpoint (no duplicates)
- [ ] No waterfall chains (parallel where possible)
- [ ] Skeleton/placeholder shows immediately
- [ ] Main content renders without blocking
- [ ] Console timing shows reasonable values (<500ms)
- [ ] Scroll position preserved on layout changes
- [ ] No animation jank or override conflicts

## Related Skills

- [solidjs-patterns](../solidjs-patterns/SKILL.md) - SolidJS reactivity patterns and anti-patterns
