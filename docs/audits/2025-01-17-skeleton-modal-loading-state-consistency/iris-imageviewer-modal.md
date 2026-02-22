# Iris - ImageViewer Modal Audit Report

**Auditor**: Iris (UI Consistency Auditor)
**Component**: ImageViewer Modal
**Date**: 2025-01-17
**Files Reviewed**:

- `/Users/peyton/code/ditto/ditto-app/src/App.tsx` (lines 84-98 - ImageViewerSkeletonModal)
- `/Users/peyton/code/ditto/ditto-app/src/components/modals/ImageViewer.tsx`

---

## Executive Summary

The ImageViewer skeleton modal has **two significant discrepancies** that will cause visible layout flash when the actual component loads. The most critical issue is the missing download button in the header, which causes header content reflow. A secondary issue is the hardcoded title that does not match the dynamic title used for different media types.

---

## Findings

### HIGH: Missing Header Download Button

**Location**: `App.tsx` line 84-98 (ImageViewerSkeletonModal)

**Skeleton Implementation**:

```tsx
<Modal id={ModalId.imageViewer} title="Image Preview">
  {/* No headerRightContent prop */}
```

**Actual Implementation** (ImageViewer.tsx lines 143-153, 418-422):

```tsx
const HeaderDownloadButton = (
  <Button
    variant="ghost"
    size="icon"
    onClick={handleDownload}
    class="text-muted-foreground hover:text-foreground"
    aria-label="Download image"
  >
    <Download size={18} />
  </Button>
)
// ...
<Modal
  id={ModalId.imageViewer}
  title={`${props.type.charAt(0).toUpperCase() + props.type.slice(1)} Preview`}
  headerRightContent={HeaderDownloadButton}
>
```

**Impact**: When the actual ImageViewer loads, the header will suddenly expand to accommodate the download button. This causes visible reflow in the modal header area.

**Recommendation**: Add a skeleton download button to the skeleton modal:

```tsx
const ImageViewerSkeletonModal = () => (
  <Modal
    id={ModalId.imageViewer}
    title="Image Preview"
    headerRightContent={
      <div class="h-9 w-9 bg-muted/60 rounded animate-[pulse_2s_ease-in-out_infinite]" />
    }
  >
    {/* ... existing content ... */}
  </Modal>
)
```

---

### MEDIUM: Hardcoded Title Does Not Match Dynamic Title

**Location**: `App.tsx` line 85

**Skeleton Implementation**:

```tsx
title = "Image Preview"
```

**Actual Implementation** (ImageViewer.tsx line 420):

```tsx
title={`${props.type.charAt(0).toUpperCase() + props.type.slice(1)} Preview`}
```

**Impact**: The ImageViewer component supports multiple media types: image, pdf, audio, and video. The actual title dynamically changes based on the media type being viewed:

- "Image Preview" (matches skeleton)
- "Pdf Preview" (mismatch)
- "Audio Preview" (mismatch)
- "Video Preview" (mismatch)

When loading a PDF, audio, or video file, users will see "Image Preview" flash briefly before changing to the correct title.

**Recommendation**: Since the skeleton loads before the media URL is known, there are two options:

1. Use a generic title like "Media Preview" for both skeleton and actual component
2. Keep "Image Preview" if images are the most common use case (acceptable trade-off)

For minimal code change, option 2 is acceptable since images are the primary use case. However, if media diversity increases, consider option 1.

---

### LOW: Control Button Placeholders Count May Not Match

**Location**: `App.tsx` lines 92-96

**Skeleton Implementation**:

```tsx
<div class="flex gap-2 mt-4">
  <div class="h-9 w-9 bg-muted/60 rounded animate-[pulse_2s_ease-in-out_infinite]" />
  <div class="h-9 w-9 bg-muted/60 rounded animate-[pulse_2s_ease-in-out_infinite]" />
  <div class="h-9 w-9 bg-muted/60 rounded animate-[pulse_2s_ease-in-out_infinite]" />
</div>
```

**Actual Implementation** (ImageViewer.tsx lines 448-487):

- Image type: 3 buttons (ZoomIn, ZoomOut, Reset) - MATCHES
- Audio type: Different layout (play/pause, progress bar, volume info)
- Video type: Native video controls (no overlay buttons)
- PDF type: No overlay controls

**Impact**: The skeleton assumes image-style controls with 3 buttons. For non-image media types, the control area will look different when loaded. This is a minor issue since:

1. Images are the most common use case
2. The skeleton only shows during chunk loading, not data fetching
3. The controls area is secondary visual content

**Recommendation**: Acceptable as-is for image-focused skeleton. No immediate action required.

---

## Consistency Checklist

| Property             | Skeleton              | Actual                | Status     |
| -------------------- | --------------------- | --------------------- | ---------- |
| Modal ID             | `ModalId.imageViewer` | `ModalId.imageViewer` | PASS       |
| Title                | `"Image Preview"`     | Dynamic (type-based)  | PARTIAL    |
| Icon                 | None                  | None                  | PASS       |
| Header Right Content | None                  | Download button       | FAIL       |
| Min Height           | `min-h-[400px]`       | CSS-defined           | PASS       |
| Content Structure    | Centered placeholder  | Media + controls      | ACCEPTABLE |

---

## Recommended Fixes

### Priority 1 (HIGH - Should Fix)

Add skeleton download button to header:

```tsx
// In App.tsx, update ImageViewerSkeletonModal
const ImageViewerSkeletonModal = () => (
  <Modal
    id={ModalId.imageViewer}
    title="Image Preview"
    headerRightContent={
      <div class="h-9 w-9 bg-muted/60 rounded animate-[pulse_2s_ease-in-out_infinite]" />
    }
  >
    <div class="flex flex-col h-full items-center justify-center p-4 min-h-[400px]">
      {/* ... existing content unchanged ... */}
    </div>
  </Modal>
)
```

### Priority 2 (MEDIUM - Consider)

Optionally update actual component to use static "Media Preview" title, or accept the flash as minor.

---

## Summary

| Severity | Count | Description                                 |
| -------- | ----- | ------------------------------------------- |
| Critical | 0     | -                                           |
| High     | 1     | Missing header download button placeholder  |
| Medium   | 1     | Title mismatch for non-image media types    |
| Low      | 1     | Control button layout differs by media type |

**Overall Assessment**: The ImageViewer skeleton requires a minor update to include a header button placeholder. The HIGH severity finding is straightforward to fix with a single prop addition. The MEDIUM finding is acceptable given that images are the primary use case.
