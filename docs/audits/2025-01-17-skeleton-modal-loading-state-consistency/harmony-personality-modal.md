# Skeleton Modal Audit: Personality Assessments Modal

**Auditor**: Harmony
**Date**: 2025-01-17
**Audit Type**: Skeleton Loading State Consistency
**Component**: Personality Assessments Modal

---

## Executive Summary

**Status**: INCONSISTENT - Title mismatch detected

The `PersonalitySkeletonModal` in `App.tsx` does not match the actual `PersonalityAssessmentOverlay` component. This will cause a visible "flash" when the lazy-loaded component replaces the skeleton, degrading user experience.

---

## Files Analyzed

| File         | Location                                                                                                                           |
| ------------ | ---------------------------------------------------------------------------------------------------------------------------------- |
| Skeleton     | `/Users/peyton/code/ditto/ditto-app/src/App.tsx` (lines 74-81)                                                                     |
| Actual Modal | `/Users/peyton/code/ditto/ditto-app/src/components/modals/PersonalityAssessments/PersonalityAssessmentOverlay.tsx` (lines 702-705) |

---

## Comparison Matrix

| Property       | Skeleton Value                    | Actual Modal Value               | Match? |
| -------------- | --------------------------------- | -------------------------------- | ------ |
| Modal ID       | `ModalId.personalityAssessments`  | `ModalId.personalityAssessments` | YES    |
| Title          | `"How Well Does Ditto Know You?"` | `"Ditto's Personality"`          | **NO** |
| Icon           | None                              | None                             | YES    |
| Header Buttons | None                              | None                             | YES    |

---

## Issue Details

### Issue 1: Title Mismatch (HIGH PRIORITY)

**Skeleton (App.tsx lines 74-81):**

```tsx
const PersonalitySkeletonModal = () => (
  <Modal
    id={ModalId.personalityAssessments}
    title="How Well Does Ditto Know You?"
  >
    <PersonalitySkeleton />
  </Modal>
)
```

**Actual Modal (PersonalityAssessmentOverlay.tsx lines 702-705):**

```tsx
<Modal
  id={ModalId.personalityAssessments}
  title="Ditto's Personality"
>
```

**Impact**: When the modal opens, users will see "How Well Does Ditto Know You?" in the title bar during the skeleton loading phase. Once the actual component loads, the title abruptly changes to "Ditto's Personality". This creates a jarring visual flash that undermines the purpose of skeleton loading states.

---

## Observations

1. **Internal Header vs Modal Title**: The actual modal uses "Ditto's Personality" as the Modal title but displays "How Well Does Ditto Know You?" as an internal header within the content (line 712). The skeleton title appears to have been copied from this internal header rather than the Modal's actual title prop.

2. **No Icon Specified**: Neither the skeleton nor the actual modal specify an icon prop. This is consistent, but it's worth noting that other modals in the codebase (like the Memories modal) do use icons.

---

## Recommended Fix

Update the skeleton title in `App.tsx` to match the actual modal:

```tsx
// In App.tsx, lines 74-81
const PersonalitySkeletonModal = () => (
  <Modal
    id={ModalId.personalityAssessments}
    title="Ditto's Personality" // Changed from "How Well Does Ditto Know You?"
  >
    <PersonalitySkeleton />
  </Modal>
)
```

---

## Severity Assessment

| Issue          | Severity | User Impact                                                           |
| -------------- | -------- | --------------------------------------------------------------------- |
| Title mismatch | **High** | Visible flash/jump when modal content loads, disrupts user experience |

---

## Conclusion

The Personality Assessments modal skeleton requires a title update to match the actual modal. This is a straightforward one-line fix that will eliminate the layout flash during lazy loading.
