<!-- cc4893a1-9531-49b6-b4f9-c96b7add1e52 b7400021-91f0-4ea6-ab80-3f6498c33196 -->

# Dead Code Removal Part 2 - ts-prune Findings

## Analysis Summary

After running `ts-prune`, we identified 60 potentially unused exports. Through systematic verification, we've categorized them into:

### Confirmed Unused (Safe to Remove)

- 6 hooks from MemoriesDashboard/hooks.ts
- 1 hook from useServices.tsx (useImageModels)
- 1 duplicate utility function (formatCount)
- 4 constants
- 5 utility functions
- Multiple type exports (used only internally)

### False Positives (Keep)

- fetch-event-source types (used via re-export)
- Component default exports that are imported
- Types used internally for type inference

## Removal Plan

### Phase 1: Remove Unused Hooks

#### MemoriesDashboard Hooks (src/components/modals/MemoriesDashboard/hooks.ts)

Remove 6 unused hook exports:

- `useDashboardState` (line 23)
- `useMemorySearch` (line 96)
- `useSubjectManagement` (line 200)
- `usePairManagement` (line 283)
- `useSubjectEditing` (line 400)
- `useMemoryUtils` (line 477)

**Verification**: None of these hooks are imported anywhere in the codebase. The MemoriesDashboardOverlay component implements its own state management instead.

#### Services Hook (src/hooks/useServices.tsx)

- Remove `useImageModels` export (line 110-113)
- Similar pattern to `usePromptModels` removed in Part 1

### Phase 2: Remove Unused Utility Functions

#### MemoriesDashboard Utils (src/components/modals/MemoriesDashboard/utils.ts)

- Remove `formatCount` export (line 5-13)
- **Reason**: Duplicated locally in MemoriesDashboardOverlay.tsx (line 509-513)
- Keep other exports: `deduplicateSubjects`, `deduplicatePairs`, `flattenMemoriesForList` (these are used)

#### General Utils (src/lib/utils.ts)

- Remove `formatFileSize` export (line 45-53)
- **Verification**: Not imported anywhere

#### Tool Utils (src/lib/toolUtils.ts)

- Remove `getToolLabel` export (line 40-47)
- Remove `isValidToolType` export (line 49-56)
- **Verification**: Not imported anywhere

#### Time Utils (src/lib/time.ts)

- Remove `isSupportedContentType` export (line 28-36)
- Remove `getContentTypeCategory` export (line 41-49)
- **Verification**: Not imported anywhere

### Phase 3: Remove Unused Constants

#### Constants (src/constants.ts)

Remove 4 unused constants:

- `IMAGE_PLACEHOLDER_IMAGE` (line 4)
- `DITTO_LOGO` (line 5)
- `BRAND_TEXT` (line 6)
- `NOT_FOUND_IMAGE` (line 9)

**Verification**: These constants are defined but never imported or referenced anywhere.

### Phase 4: Review Type Exports (Defer)

The following type exports are marked as unused but may be used for type inference:

- `WhatsNewPreferences` - Used internally in appPreferences.ts
- `CreateImageResult` - Used internally via schema in getMemories.ts
- `UserPreferences` - Used internally in getUser.ts
- `ReadAloudJSONResponse` - May be used internally
- `getSubjectsForPairs` - Function, not type
- `SubjectsForPairsResponse` - Used internally in subjects.ts
- `SyncStatusResponse` - Used internally in sync.ts
- `UploadImageResponse`, `UploadImageRequest` - Used internally in userContent.ts
- `UserDraftRequest` - Used internally in userDrafts.ts

**Decision**: Keep these as they're used internally for type inference and schema validation. ts-prune marks them as unused because they're not explicitly imported elsewhere, but they serve important internal purposes.

### Phase 5: Verify Default Exports (Defer)

Many component default exports were flagged. These need individual verification:

- Most model preference components ARE used (imported in ModelPreferencesModal.tsx)
- RouterErrorBoundary IS used (in App.tsx)
- useFontSize default IS used (in App.tsx)
- MemoryVisualization IS used (in MemoryControlsModal.tsx)
- ModelPreferencesModal IS used (in Settings.tsx)

**Decision**: Keep all verified component exports. The default export pattern is standard for React components.

## Files to Modify

1. `src/components/modals/MemoriesDashboard/hooks.ts` - Remove 6 unused hook exports
2. `src/hooks/useServices.tsx` - Remove `useImageModels` export
3. `src/components/modals/MemoriesDashboard/utils.ts` - Remove `formatCount` export
4. `src/lib/utils.ts` - Remove `formatFileSize` export
5. `src/lib/toolUtils.ts` - Remove `getToolLabel` and `isValidToolType` exports
6. `src/lib/time.ts` - Remove `isSupportedContentType` and `getContentTypeCategory` exports
7. `src/constants.ts` - Remove 4 unused constants

## Verification Steps

After each phase:

1. Run `bun run build` to verify no build errors
2. Run `bun run lint` to check for new warnings
3. Verify no runtime errors in development mode

## Expected Impact

- **Removed**: ~15 unused exports
- **Files Modified**: 7 files
- **Risk Level**: Low (all items verified as unused)
- **Breaking Changes**: None (no imports found)

## Notes

- Type exports marked "used in module" are intentionally kept
- Component default exports are kept (standard React pattern)
- fetch-event-source types are kept (used via re-export)
- Some utility functions may be candidates for future use but are currently unused

### To-dos

- [ ] Remove 6 unused hook exports from MemoriesDashboard/hooks.ts
- [ ] Remove useImageModels export from useServices.tsx
- [ ] Remove formatCount export from MemoriesDashboard/utils.ts
- [ ] Remove formatFileSize export from lib/utils.ts
- [ ] Remove getToolLabel and isValidToolType exports from lib/toolUtils.ts
- [ ] Remove isSupportedContentType and getContentTypeCategory exports from lib/time.ts
- [ ] Remove 4 unused constants from constants.ts
- [ ] Run build and lint to verify no errors after all removals
