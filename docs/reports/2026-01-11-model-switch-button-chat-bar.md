# Model Switch Button Implementation - Chat Bar

**Author**: Peyton-Spencer\
**Date**: 2026-01-11\
**Topics Covered**: Frontend UI, Modal Component, State Management, SolidJS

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

Implemented a Model Switch button in the chat bottom bar as a quick shortcut to Settings → Models. The button opens a modal (desktop) or bottom sheet (mobile) allowing users to switch AI models in ≤2 taps without leaving the chat interface. The implementation reuses existing state management hooks (`useModelPreferences` and `useAllServices`) ensuring state consistency with the Settings panel. Model items display visual stat bars for speed/intelligence and support long-press for detailed model info.

[back to top](#table-of-contents)

---

## Key Accomplishments

- Created new `ModelSwitchModal` component with responsive behavior (centered dialog on desktop, bottom sheet on mobile)
- Added Model Switch button to SendMessage.tsx in the left control group, matching existing button styling
- Integrated with existing state management - no duplicate model logic
- Implemented haptic feedback on model selection
- Added long-press gesture to show `ModelDetailSheet` (same as Settings → Models)
- Visual stat bars for speed, intelligence, and image attachment count
- Stable model ordering that doesn't change on selection
- Passed lint and TypeScript checks
- Verified build compiles successfully

[back to top](#table-of-contents)

---

## Technical Changes

### New Modal Component

Created `ModelSwitchModal.tsx` with the following features:

- Uses Kobalte Dialog primitives via shadcn/ui wrapper
- Fetches models via `useAllServices()` hook
- Reads/updates model selection via `useModelPreferences()` hook
- Models sorted by intelligence then speed (stable order, unaffected by selection)
- Each model item shows:
  - Display name
  - Speed stat bar (10-segment visual indicator with Zap icon)
  - Intelligence stat bar (10-segment visual indicator with Brain icon)
  - Image attachment count (`x{count}` with ImageIcon, only if > 0)
  - Checkmark for selected model
  - Loading spinner during model switch
- Long-press (400ms) opens `ModelDetailSheet` for detailed model info
- Responsive layout using conditional Tailwind classes
- Closes immediately on selection with haptic feedback

### SendMessage.tsx Modifications

- Added `Bot` icon from lucide-solid
- Added `isModelSwitchOpen` signal for modal state
- Added button in left control group (after Media dropdown, before Send button area)
- Button matches existing styling: rounded, blue ring/shadow, hover scale effects
- Simple close handler (no focus return to avoid keyboard popup on mobile)

### State Management

The implementation reuses existing hooks:

- `useModelPreferences()` - Context provider with Solid Query for reading/updating model preferences
- `useAllServices()` - Fetches and caches all available models with infinite query pagination
- Optimistic updates ensure instant UI feedback
- State changes reflect immediately in Settings → Models

[back to top](#table-of-contents)

---

## Code References

- Frontend: [`ditto-app/src/components/modals/ModelSwitchModal.tsx`](../../ditto-app/src/components/modals/ModelSwitchModal.tsx) - New modal component for quick model switching
- Frontend: [`ditto-app/src/components/SendMessage.tsx`](../../ditto-app/src/components/SendMessage.tsx) - Added model switch button and modal integration

### Related Files (Read for Context)

- [`ditto-app/src/hooks/useModelPreferences.tsx`](../../ditto-app/src/hooks/useModelPreferences.tsx) - Model preferences context provider
- [`ditto-app/src/hooks/useAllServices.tsx`](../../ditto-app/src/hooks/useAllServices.tsx) - Service/model fetching hook
- [`ditto-app/src/components/ui/dialog.tsx`](../../ditto-app/src/components/ui/dialog.tsx) - Dialog primitive wrapper
- [`ditto-app/src/components/model-preferences/ModelCard.tsx`](../../ditto-app/src/components/model-preferences/ModelCard.tsx) - Reference for stat bar styling and long-press pattern
- [`ditto-app/src/components/model-preferences/ModelDetailSheet.tsx`](../../ditto-app/src/components/model-preferences/ModelDetailSheet.tsx) - Detail sheet shown on long-press

[back to top](#table-of-contents)

---

## Challenges & Solutions

### Challenge 1: Avoiding Duplicate State

**Problem**: Risk of creating duplicate model state that could desync with Settings → Models
**Solution**: Reused existing `useModelPreferences()` and `useAllServices()` hooks. The modal directly calls `modelPrefs.updatePreferences({ mainModel: modelName })` which triggers the same optimistic update flow as Settings.

### Challenge 2: Responsive Modal Behavior

**Problem**: Modal needed to behave differently on mobile (bottom sheet) vs desktop (centered dialog)
**Solution**: Used conditional Tailwind classes based on `getPlatformInfo().isMobile`:

- Mobile: `fixed bottom-0 left-0 right-0 top-auto max-h-[70vh] rounded-t-2xl`
- Desktop: `max-w-md max-h-[60vh]` (centered by Dialog defaults)

### Challenge 3: Button Placement

**Problem**: Button needed to be in the left control group without touching the Send button area (reserved for future Transcribe button)
**Solution**: Inserted button after the Media dropdown and before the closing `</div>` of the left control group, maintaining the existing visual grouping.

### Challenge 4: Keyboard Opening on Modal Close

**Problem**: After switching models, the modal would close and the keyboard would pop up (due to focusing the textarea)
**Solution**: Removed `textAreaRef?.focus()` from the modal close handler. On mobile, this was causing the keyboard to open unexpectedly.

### Challenge 5: Disorienting Model Reordering

**Problem**: When selecting a model, the list would reorder (selected model moved to top), which was disorienting when reopening the modal
**Solution**: Changed sorting to be stable - models sorted by intelligence then speed (descending), unaffected by which model is currently selected.

### Challenge 6: Model Details on Mobile

**Problem**: Users wanted to see detailed model info without navigating to Settings
**Solution**: Implemented long-press gesture (400ms) that opens `ModelDetailSheet`, matching the existing pattern in Settings → Models.

[back to top](#table-of-contents)

---

## Decisions Made

| Decision                   | Rationale                                                                |
| -------------------------- | ------------------------------------------------------------------------ |
| Use `Bot` icon             | Clear representation of "AI model", user preference confirmed            |
| No keyboard shortcut       | User requested removal - can be added later if needed                    |
| No success toast           | UX guideline specified subtle inline confirmation (checkmark) over toast |
| Stable sort order          | Avoids disorienting reordering when selection changes                    |
| Close on selection         | Keeps interaction fast (≤2 taps) per acceptance criteria                 |
| Reuse existing hooks       | Ensures state consistency, avoids duplicate logic                        |
| Stat bars over text labels | Matches Settings → Models visual style, more scannable                   |
| Long-press for details     | Consistent with ModelCard behavior in Settings                           |
| No focus return on close   | Prevents keyboard from opening on mobile                                 |

[back to top](#table-of-contents)

---

## Testing & Iteration

### Tests Performed

- **Lint Check**: Ran `bun lint` on modified files
  - Result: All checks passing ✅
- **TypeScript Check**: Ran `bunx tsc --noEmit`
  - Result: No type errors ✅
- **Build Verification**: Ran `bun run build:dev`
  - Result: Build successful in 5.22s ✅

### Iteration Cycles

| Iteration | Focus                  | Changes                                                              | Result     |
| --------- | ---------------------- | -------------------------------------------------------------------- | ---------- |
| 1         | Initial implementation | Created modal component and button                                   | Passing    |
| 2         | Lint fix               | Removed duplicate `getSpeedLabel` function                           | Clean lint |
| 3         | UX fixes               | Fixed keyboard popup, stable ordering, long-press details, stat bars | Complete   |

### Testing Coverage

- Files tested: `SendMessage.tsx`, `ModelSwitchModal.tsx`
- Manual verification needed: UI behavior, modal open/close, model selection, state sync, long-press on mobile
- Gaps identified: No automated tests for the new modal component

[back to top](#table-of-contents)

---

## Next Steps

1. **Manual QA Testing**: Test button and modal behavior on both desktop and mobile viewports
2. **Long-Press Testing**: Verify long-press opens ModelDetailSheet correctly on mobile devices
3. **State Sync Verification**: Confirm that switching model via the new modal reflects in Settings → Models
4. **Keyboard Shortcut**: Add `Cmd/Ctrl+Shift+M` shortcut if user requests it later
5. **Unit Tests**: Add tests for `ModelSwitchModal` component

[back to top](#table-of-contents)
