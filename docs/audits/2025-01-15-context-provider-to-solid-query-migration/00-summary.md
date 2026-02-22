# Audit Summary: Context Provider to Solid-Query Migration Analysis

**Lead Auditor**: Claude (Coordinator)
**Date**: 2025-01-15
**Audit Type**: Architecture / Data Fetching Patterns
**Scope**: App.tsx provider stack - determining which context providers could be replaced with solid-query patterns

---

## Audit Team

| Auditor   | Specialty                 | Status                    | Key Finding                                                                 |
| --------- | ------------------------- | ------------------------- | --------------------------------------------------------------------------- |
| Lens      | UI State Pattern Analysis | Well-Designed             | All 7 UI providers are correctly designed - none are solid-query candidates |
| Query     | Data Fetching Providers   | Anti-Patterns Found       | 3 providers are thin wrappers that should be converted to hooks             |
| Sentinel  | External Integrations     | Improvement Opportunities | 1 provider (MemoryNetwork) is solid-query candidate, 2 should remain as-is  |
| Architect | Best Practices            | Strategic Guidance        | Decision framework for provider vs direct query                             |

---

## Executive Summary

This audit analyzed the 15+ context providers in the App.tsx provider stack to determine which could be replaced with solid-query patterns. The core finding: **the providers fall into two distinct categories with different recommendations**:

1. **UI State Providers (7 total)**: All should remain as context providers. They manage local UI state, not server state - solid-query is not appropriate for these.

2. **Data Fetching Providers (5 total)**: **3 are thin wrappers** around solid-query that add no coordination value and should be converted to direct hooks. **2 have legitimate coordination** but should move lower in the component tree.

**Overall Status**: Refactoring Recommended - 3 high-priority conversions, 2 repositioning changes

---

## Finding Summary

| Severity                | Count | Source                                                                  |
| ----------------------- | ----- | ----------------------------------------------------------------------- |
| Critical Anti-Pattern   | 3     | Query - ServicesProvider, PromptStorageProvider, MemoryCountProvider    |
| Should Refactor         | 2     | Query - ModelPreferencesProvider, ConversationProvider                  |
| Improvement Opportunity | 1     | Sentinel - MemoryNetworkProvider                                        |
| Well-Designed           | 10    | Lens (all 7 UI), Sentinel (Auth, Theme), Query (Conversation structure) |

---

## Critical & High Priority Items

### From Query (Data Fetching Providers)

**High Priority - Convert to Hooks:**

1. **ServicesProvider** - Pure wrapper with zero added value
   - File: `src/hooks/useServices.tsx`
   - Issue: Just exposes raw query via context, adds nothing
   - Action: Convert to `usePromptModelsQuery()` hook, delete provider

2. **PromptStorageProvider** - Only adds debounce wrapper
   - File: `src/hooks/usePromptStorage.tsx`
   - Issue: Could be hook called only in ComposeModal
   - Action: Convert to `usePromptDraftStorage()` hook

3. **MemoryCountProvider** - Just wraps query + event listener
   - File: `src/hooks/useMemoryCount.tsx`
   - Issue: Provider adds minimal value beyond query
   - Action: Convert to `useMemoryCountQuery()` hook, move to MemoriesDashboard

**Medium Priority - Move Lower in Tree:**

4. **ModelPreferencesProvider** - Has legitimate coordination but positioned too high
   - File: `src/hooks/useModelPreferences.tsx`
   - Issue: Preference merging, validation, optimistic updates are valid - but executes at app startup
   - Action: Move to wrap only Settings/ModelSwitchModal screens

5. **ConversationProvider** - Complex but positioned too high
   - File: `src/hooks/useConversationHistory.tsx`
   - Issue: 10+ streaming handlers are valid - but executes at app startup
   - Action: Move to wrap only ChatFeed, or split into query + state hooks

### From Sentinel (External Integrations)

6. **MemoryNetworkProvider** - Manual fetches could use solid-query
   - File: `src/hooks/useMemoryNetwork.tsx`
   - Issue: Manual `fetchMemories` + `getComprehensivePairDetails` calls
   - Action: Convert to `useQuery` with dependent queries for caching

---

## Providers By Category

### Keep as Context Providers (No Migration)

| Provider                   | Reason                                                     |
| -------------------------- | ---------------------------------------------------------- |
| AuthProvider               | Firebase subscription - event-driven, not request/response |
| ThemeProvider              | Hybrid (browser API + query) - already uses useUser()      |
| ImageViewerProvider        | UI state coordination for modal display                    |
| FontSizeProvider           | UI state + localStorage + CSS side-effects                 |
| ConfirmationDialogProvider | Renders Dialog UI in provider                              |
| ModalProvider              | Complex modal registry + z-index coordination              |
| ComposeProvider            | Message state + callback registration                      |
| MemoryNodeViewerProvider   | Memory node viewer state (dual pattern)                    |
| ReadAloudProvider          | Audio element lifecycle management                         |

### Convert to Hooks (Remove Provider)

| Provider              | New Hook                  | Consumers                                 |
| --------------------- | ------------------------- | ----------------------------------------- |
| ServicesProvider      | `usePromptModelsQuery()`  | ModelList, ModelSwitchModal               |
| PromptStorageProvider | `usePromptDraftStorage()` | ComposeModal, SendMessage                 |
| MemoryCountProvider   | `useMemoryCountQuery()`   | MemoriesDashboard, SubjectsManagementView |

### Keep Provider But Move Lower

| Provider                 | Target Location                                      |
| ------------------------ | ---------------------------------------------------- |
| ModelPreferencesProvider | Wrap Settings, ModelSwitchModal, MemoryControlsModal |
| ConversationProvider     | Wrap ChatFeed + related screens only                 |

### Convert Fetches to Solid-Query

| Provider              | Change                                                    |
| --------------------- | --------------------------------------------------------- |
| MemoryNetworkProvider | Convert manual fetches to `useQuery` with `enabled` flags |

---

## Consolidated Recommendations

### Immediate Actions (Phase 1)

1. [ ] **Convert ServicesProvider to hook** - Simplest, biggest impact
   - Export `usePromptModelsQuery()` from useServices.tsx
   - Update consumers to import hook directly
   - Delete provider and context wrapper

2. [ ] **Convert PromptStorageProvider to hook** - Isolated to compose flow
   - Create `usePromptDraftStorage()` hook
   - Call only in ComposeModal/SendMessage
   - Delete provider

3. [ ] **Convert MemoryCountProvider to hook** - Dashboard-specific
   - Create `useMemoryCountQuery()` with event listener
   - Call in MemoriesDashboard, SubjectsManagementView
   - Delete provider

### Short-Term (Phase 2)

4. [ ] **Move ModelPreferencesProvider lower** - Defer query execution
   - Wrap only Settings + modal screens
   - Preferences query won't execute until user opens settings

5. [ ] **Move ConversationProvider lower** - Defer query execution
   - Wrap only ChatFeed + authenticated main screens
   - Use `<Show>` to prevent execution on login screen

### Medium-Term (Phase 3)

6. [ ] **Convert MemoryNetworkProvider to solid-query** - Add caching
   - Replace `fetchMemories` with `useQuery`
   - Use dependent queries for pair details
   - Gain automatic caching and request deduplication

7. [ ] **Document decision framework** - Prevent future anti-patterns
   - Add to CLAUDE.md: "Provider vs Direct Query" section
   - Reference Architect report for flowchart

---

## Decision Framework (Quick Reference)

**Use Provider when ALL are true:**

- 3+ unrelated components need the data
- Query is expensive/rate-limited
- Real-time invalidation needed across tree
- Global dependency (auth) required

**Use Direct Hook when ANY are true:**

- Only 1-2 components need data
- Component-specific parameters (search terms, IDs)
- Component may not even render (conditional)
- Page-scoped data (not shared across routes)

---

## Expected Outcomes

| Metric                       | Current | After Phase 1 | After Phase 2 |
| ---------------------------- | ------- | ------------- | ------------- |
| Root-level query providers   | 5       | 2             | 0-1           |
| Queries executing at startup | 5       | 2             | 0-1           |
| App startup waterfall risk   | High    | Medium        | Low           |
| Developer friction           | High    | Medium        | Low           |

---

## Individual Reports

- [Lens's UI State Providers Report](./01-lens-ui-state-providers.md) - Analysis of 7 UI state providers
- [Query's Data Fetching Providers Report](./02-query-data-fetching-providers.md) - Analysis of 5 query-wrapping providers
- [Sentinel's External Integrations Report](./03-sentinel-external-integrations.md) - Analysis of Auth, Theme, MemoryNetwork
- [Architect's Best Practices Report](./04-architect-best-practices.md) - Decision framework and patterns
- [Stateless Frontend: Backend Upgrade Requirements](./05-stateless-frontend-backend-upgrade.md) - Analysis of moving top subjects and personality to backend

---

## Addendum: Stateless Frontend Opportunity

**SendMessage.tsx** currently fetches two data dependencies before calling `prompt()`:

| Data                    | Source                                     | Current Flow                             |
| ----------------------- | ------------------------------------------ | ---------------------------------------- |
| **Top Subjects**        | `createMemoryStats()` → `useTopSubjects()` | Frontend fetches, formats, passes to API |
| **Personality Summary** | `usePersonalityAssessments()`              | Frontend fetches, formats, passes to API |

**Problem**: These create client-side queries that must complete before the prompt can be sent.

**Solution**: Backend should fetch these internally using the `userID` already in the request. See [detailed analysis](./05-stateless-frontend-backend-upgrade.md).

**Backend Changes Required**:

1. Add internal fetch for top subjects (KG query)
2. Add internal fetch for personality assessments
3. Port formatting functions (`stringifyTopSubjects`, `formatPersonalitySummary`) to Go
4. Remove `personalitySummary` and `memoryStats` from API request

**Frontend Changes After Backend Update**:

1. Remove `createMemoryStats()` call from SendMessage.tsx
2. Remove `usePersonalityAssessments()` call from SendMessage.tsx
3. Simplify `prompt()` call - just send input

---

_Audit coordinated by Claude - Lead Auditor_
