# Audit Summary: Perf Logs & Commented Code Cleanup

**Lead Auditor**: Claude (Coordinator)
**Date**: 2025-01-15
**Audit Type**: Code Cleanup
**Scope**: Performance logging and commented code in ditto-app/src/

---

## Audit Team

| Auditor | Specialty                     | Status       | Findings                |
| ------- | ----------------------------- | ------------ | ----------------------- |
| Trace   | Performance Logging Detection | Issues Found | 2 high, 7 medium, 1 low |
| Phantom | Commented Code Detection      | Minor Issues | 2 high, 1 medium        |

---

## Executive Summary

The audit identified two main categories of cleanup needed:

1. **Performance logging** in `queryClient.ts` is the most impactful issue - an extensive `perfLog` system with 40+ calls logging every IndexedDB operation to console in production. Firebase initialization also has perf logs.

2. **Commented code** is minimal - primarily remnants from a recent backend refactor in `SendMessage.tsx` where personality/memory stats fetching moved server-side.

The codebase shows good practices overall (dev-guarded logs in many places, a `devLog` utility), but these specific areas need cleanup.

**Overall Status**: Needs Attention

---

## Finding Summary

| Severity | Count | Primary Source                                                                   |
| -------- | ----- | -------------------------------------------------------------------------------- |
| High     | 4     | queryClient.ts, firebase.ts, SendMessage.tsx, firebaseConfig.ts                  |
| Medium   | 8     | updateService.ts, LLM.ts, MemoriesNetworkGraph.tsx, Settings.tsx, HomeScreen.tsx |
| Low      | 1     | SendMessage.tsx (unguarded stop log)                                             |
| Info     | 3     | Intentional patterns (test docs, utils, legacy TODOs)                            |

---

## High Priority Items

### From Trace (Performance Logging)

1. **queryClient.ts:20-278** - `perfLog` function and 40+ calls logging every IndexedDB cache operation with `[QueryClient Perf]` prefix
2. **firebase.ts:8-19** - `[PERF]` startup timing logs for Firebase init and getAuth

### From Phantom (Commented Code)

1. **SendMessage.tsx:38-39, 68-69, 130-133, 498-500** - Commented imports, variables, and prompt options from backend refactor
2. **firebaseConfig.ts:2** - `// const MODE = "staging"` debug toggle

---

## Consolidated Recommendations

### Immediate Actions (High Priority)

1. [ ] Remove or guard `perfLog` in `queryClient.ts` - _via Trace_
2. [ ] Remove `[PERF]` logs from `firebase.ts` - _via Trace_
3. [ ] Remove commented imports/code in `SendMessage.tsx` (keep explanatory comments) - _via Phantom_
4. [ ] Remove `// const MODE = "staging"` from `firebaseConfig.ts` - _via Phantom_

### Short-Term (Medium Priority)

5. [ ] Remove debug console.logs from `MemoriesNetworkGraph.tsx` (5 locations) - _via Trace_
6. [ ] Remove logout/delete logs from `Settings.tsx` - _via Trace_
7. [ ] Guard or remove URL logging in `userContent.ts:193` - _via Trace_
8. [ ] Guard LLM stream cancel logs in `LLM.ts` - _via Trace_
9. [ ] Remove stale comment marker from `MemoriesNetworkGraph.tsx:1616` - _via Phantom_

### Lower Priority

10. [ ] Review `updateService.ts` logger verbosity - _via Trace_
11. [ ] Guard HomeScreen.tsx PWA flag log - _via Trace_
12. [ ] Guard SendMessage.tsx:184 stop generation log - _via Trace_

---

## Individual Reports

- [Trace's Performance Logging Report](./trace-perf-logs.md)
- [Phantom's Commented Code Report](./phantom-commented-code.md)

---

_Audit coordinated by Claude - Lead Auditor_
