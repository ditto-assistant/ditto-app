# Camera Stability Fix and Pinch-to-Zoom Implementation

**Author**: Peyton-Spencer\
**Date**: 2026-01-10\
**Topics Covered**: Camera Modal, iOS PWA, Android, Pinch-to-Zoom, UI Simplification, Button Event Handling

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

This session focused on fixing critical camera bugs in the HeyDitto mobile app and simplifying the camera user experience. The previous multi-camera lens selector implementation (0.5x, 1x, 2x buttons for iPhone cameras) was broken, showing a black screen on iOS, flashing/unstable feed on Android, and displaying 4 duplicate "1x" buttons instead of distinct lens options.

The solution simplified the camera modal by removing the complex lens selector entirely and replacing it with digital pinch-to-zoom functionality. Additional fixes included resolving button event propagation issues that caused unintended form submissions, and updating the Button component to default to `type="button"` to prevent accidental form submissions across the app.

[back to top](#table-of-contents)

---

## Key Accomplishments

- Fixed black camera screen bug on iOS PWA
- Fixed flashing/unstable camera feed on Android
- Removed broken multi-camera lens selector UI (duplicate "1x" buttons)
- Implemented digital pinch-to-zoom (1x-5x range) with visual indicator
- Simplified camera to reliable front/back toggle using `facingMode` constraint
- Fixed button event propagation causing unintended message sends
- Updated Button component to default `type="button"` for safer form handling
- Captured photos now correctly crop to match zoomed view

[back to top](#table-of-contents)

---

## Technical Changes

### CameraModal.tsx - Complete Rewrite

The camera modal was rewritten from scratch to fix stability issues:

**Before (Broken):**

- Complex camera categorization system parsing device labels
- Lens selector UI with 0.5x, 1x, 2x buttons
- Race condition: checked `isLoadingDevices()` but didn't wait for device enumeration
- `activeCamera()` could return `undefined` causing black screen
- Multiple signals for `activeCameraGroup` and `activeBackLens`

**After (Fixed):**

- Simple `facingMode` constraint ("user" | "environment")
- Direct `navigator.mediaDevices.getUserMedia()` call with async/await
- Pinch-to-zoom with CSS transform scaling
- Single `facingMode` signal with localStorage persistence
- Zoom indicator appears during pinch gesture

### Pinch-to-Zoom Implementation

```typescript
// State
const [zoomLevel, setZoomLevel] = createSignal(1)
let initialPinchDistance = 0

// Touch handlers
const handleTouchMove = (e: TouchEvent) => {
  if (e.touches.length === 2 && initialPinchDistance > 0) {
    const currentDistance = getDistance(e.touches[0], e.touches[1])
    const scaleFactor = currentDistance / initialPinchDistance
    setZoomLevel(prev => Math.min(5, Math.max(1, prev * scaleFactor)))
    initialPinchDistance = currentDistance
  }
}

// Video element with zoom transform
<video
  style={{
    transform: `${isFrontCamera() ? "scaleX(-1)" : ""} scale(${zoomLevel()})`,
  }}
/>
```

### Photo Capture with Zoom Cropping

When capturing a photo, the zoom level is applied by cropping the canvas to match the visible zoomed area:

```typescript
const handleSnap = () => {
  const zoom = zoomLevel()
  const visibleWidth = videoWidth / zoom
  const visibleHeight = videoHeight / zoom
  const offsetX = (videoWidth - visibleWidth) / 2
  const offsetY = (videoHeight - visibleHeight) / 2

  canvasRef.width = visibleWidth
  canvasRef.height = visibleHeight

  context.drawImage(
    videoRef,
    offsetX,
    offsetY,
    visibleWidth,
    visibleHeight,
    0,
    0,
    visibleWidth,
    visibleHeight
  )
}
```

### Button Component Default Type

Updated the Button component to default to `type="button"` when rendered as a button element, preventing accidental form submissions:

```typescript
<Polymorphic
  as={local.as || "button"}
  type={local.as ? undefined : "button"}  // New: defaults to "button"
  // ...
/>
```

### SendMessage.tsx Cleanup

Removed redundant `stopPropagation()` and `preventDefault()` calls from camera and attachment buttons since the Button component now defaults to `type="button"`.

[back to top](#table-of-contents)

---

## Code References

- Frontend: [`src/components/modals/CameraModal.tsx`](../../src/components/modals/CameraModal.tsx) - Complete rewrite with pinch-to-zoom
- Frontend: [`src/components/ui/button.tsx`](../../src/components/ui/button.tsx) - Added default `type="button"`
- Frontend: [`src/components/SendMessage.tsx`](../../src/components/SendMessage.tsx) - Removed redundant event handlers
- Hooks: [`src/hooks/useCameraAvailability.tsx`](../../src/hooks/useCameraAvailability.tsx) - Kept for `hasMultipleCameras` check (categorization unused)

[back to top](#table-of-contents)

---

## Challenges & Solutions

### Challenge 1: Black Camera Feed on iOS

**Problem**: The multi-camera implementation had a race condition where the code checked `isLoadingDevices()` but didn't properly wait for device enumeration. The `activeCamera()` memo could return `undefined` if the categorized camera lists were empty.

**Solution**: Simplified to use `facingMode` constraint directly with `getUserMedia()`, eliminating dependency on device enumeration. The browser handles camera selection based on the constraint.

### Challenge 2: Four Duplicate "1x" Buttons

**Problem**: The camera categorization logic parsed device labels to determine camera types (wide, ultra-wide, telephoto). When labels weren't available (common before permission granted), cameras were categorized as "back-unknown" with empty or duplicate zoom labels.

**Solution**: Removed the lens selector UI entirely. Instead of trying to detect and switch between physical lenses, implemented digital pinch-to-zoom which works reliably on all devices.

### Challenge 3: Button Event Propagation

**Problem**: Pressing the camera open button in SendMessage also triggered form submission, sending the message unintentionally.

**Solution**: Initially added `stopPropagation()` to individual buttons, then improved by updating the Button component to default to `type="button"`. In HTML, buttons default to `type="submit"` inside forms, causing unintended submissions.

### Challenge 4: Front Camera Mirroring with Zoom

**Problem**: Front camera preview should be mirrored (selfie view), but the zoom transform needed to work correctly with the mirror transform.

**Solution**: Combined transforms in the style property: `transform: scaleX(-1) scale(${zoomLevel()})`. The mirroring applies first, then the zoom scales from center.

[back to top](#table-of-contents)

---

## Decisions Made

| Decision                                     | Rationale                                                                                                    |
| -------------------------------------------- | ------------------------------------------------------------------------------------------------------------ |
| Remove multi-camera lens selector            | Complexity wasn't worth the benefit; unreliable label parsing, race conditions                               |
| Use digital zoom instead of camera switching | Works on all devices, simpler implementation, better UX                                                      |
| Zoom range 1x-5x                             | Balances usability with image quality; beyond 5x becomes too pixelated                                       |
| Default Button type to "button"              | Prevents accidental form submissions; submit buttons explicitly set `type="submit"`                          |
| Keep useCameraAvailability hook              | Still provides `hasMultipleCameras` for flip button visibility; categorization kept for potential future use |
| Persist camera facing preference             | Users typically prefer one camera (usually back); saves preference to localStorage                           |

[back to top](#table-of-contents)

---

## Testing & Iteration

### Tests Performed

- **Build Verification**: Production build completed successfully
  - Result: Build passes, 70 entries precached for PWA ✅
- **Lint/Type Check**: No TypeScript errors
  - Result: All types valid ✅

### Iteration Cycles

| Iteration | Focus                      | Changes                                        | Result                                  |
| --------- | -------------------------- | ---------------------------------------------- | --------------------------------------- |
| 1         | Multi-camera lens selector | Added camera categorization, lens buttons      | Broken: black screen, duplicate buttons |
| 2         | Bug investigation          | Analyzed race conditions, label parsing issues | Root causes identified                  |
| 3         | Simplification             | Removed lens selector, added pinch-to-zoom     | Clean implementation                    |

### Testing Coverage

- Files modified: 3 (CameraModal.tsx, button.tsx, SendMessage.tsx)
- Manual testing required on iOS and Android devices
- Gaps identified: No automated tests for camera functionality (browser API mocking needed)

[back to top](#table-of-contents)

---

## User Feedback

After testing the implementation, the following feedback was collected:

| Question                             | Response                                                                                                   |
| ------------------------------------ | ---------------------------------------------------------------------------------------------------------- |
| Camera stability on iOS/Android?     | Resolved - works well, pinch-to-zoom feels good                                                            |
| Zoom range (1x-5x)?                  | Good range                                                                                                 |
| Zoom indicator timing (1.5s)?        | Good, though users will need to discover pinch gesture on their own                                        |
| Flip button hidden on single camera? | Correct behavior                                                                                           |
| Button propagation fixed?            | **NO** - Camera button still propagated! Attachment button was fine. Also need ESC key to close on desktop |
| Remember zoom level?                 | No - reset is correct behavior                                                                             |
| Additional features?                 | Flash toggle would be cool - front camera flashes screen white, back camera uses actual flash              |

### Issues Fixed After Feedback

- **Camera button propagation**: Re-added `stopPropagation()` to camera button onClick handler, then wrapped Button in `<span>` to isolate from TooltipTrigger's `asChild` prop merging
- **ESC key support**: Added keyboard event listener to close camera modal on Escape key press (desktop)
- **Tooltips on mobile**: Disabled tooltips on mobile devices - they linger after taps and are annoying UX. Modified `tooltip.tsx` to check `isMobile` and skip tooltip wrapper on mobile.

[back to top](#table-of-contents)

---

## Outstanding Issues & Next Session Plan

The following items should be addressed in the next session:

### 1. Flash Toggle Feature

**Requirements:**

- Add flash button to camera controls
- **Front camera**: Flash screen white briefly before capture (simulates flash)
- **Back camera**: Use device's actual flash/torch via MediaTrack capabilities

**Implementation approach:**

```typescript
// Check if torch is available
const videoTrack = stream.getVideoTracks()[0]
const capabilities = videoTrack.getCapabilities()
const hasTorch = capabilities.torch === true

// Toggle torch for back camera
await videoTrack.applyConstraints({ advanced: [{ torch: true }] })

// Front camera: flash screen white
<div class="absolute inset-0 bg-white animate-flash" />
```

### 2. Pinch-to-Zoom Discoverability

- Users won't know pinch-to-zoom exists without being told
- Consider: subtle hint text on first use, or onboarding tooltip
- Low priority - power users will discover naturally

### 3. Verification Checklist for Next Session

- [ ] Test flash toggle on iOS (front + back)
- [ ] Test flash toggle on Android (front + back)
- [ ] Verify torch API availability detection works correctly
- [ ] Ensure flash doesn't fire during preview, only on capture
- [ ] Test ESC key closes camera on desktop browsers

[back to top](#table-of-contents)
