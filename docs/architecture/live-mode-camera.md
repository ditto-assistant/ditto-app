# Live Mode camera sharing

Live Mode camera sharing lets a user toggle video on and off during an active
voice call without reconnecting or interrupting audio.

## Lifecycle

- `LiveCameraToggle` (`src/components/VideoPreview.tsx`) invokes
  `live.toggleCamera()` from `LiveModeContext` (`src/contexts/LiveModeContext.tsx`).
- Turning the camera on calls `useLiveModeCamera().startCamera(...)`
  (`src/hooks/useLiveModeCamera.ts`), which acquires a video-only `MediaStream`
  (`audio: false`) and captures scaled JPEG frames (max `640x480`, quality
  `0.7`) every `1000ms`.
- `LiveModeContext.sendImage` sends frames over the existing Live Mode WebSocket
  as `{ type: "image", data, mimeType }` only when `canSendCameraFrame()` is
  true (session active, `"live"` mode, state in `"listening" | "speaking" |
"tool_calling"`, socket `OPEN`, and `bufferedAmount < 256 KiB`). Frames are
  disposable and never queued across reconnects.
- Turning the camera off calls `camera.stopCamera()`, which clears the capture
  interval, detaches the video element, and stops only the video tracks. It does
  not close or recreate the WebSocket, stop audio capture, or reset call state.
- If the Live Mode WebSocket enters `"reconnecting"`, `cameraAvailable()`
  becomes false so frame transmission pauses while the camera toggle remains
  enabled to let the user stop sharing. Full call termination (`cleanupSession`
  and `markResumeUnavailable`) always calls `camera.stopCamera()`.

## Regression coverage

- `src/contexts/LiveModeContext.test.ts` (`Live camera connection safety`):
  verifies permission gating, backpressure drops, and toggling camera on and off
  repeatedly while keeping the same WebSocket and audio capture active. Because
  this suite mocks the WebSocket, it guards client-side camera toggle behavior;
  server-side funded voice video admission and non-fatal frame rejection (the
  root cause of `ditto-assistant/backend#5602`) are guarded by
  `ditto-assistant/backend` (`pkg/api/v2/realtime_resource_admission_test.go`,
  PRs `#5603` and `#5625`).
- `src/hooks/useLiveModeCamera.test.ts`: verifies capture scaling, cancellation,
  device switching, and track cleanup.
- `src/components/chat/PixelLiveControls.camera.test.tsx`: verifies toggle
  button state across connection states and reconnect pausing.
