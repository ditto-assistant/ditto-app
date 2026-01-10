import { AlertCircle, FlipVertical, X } from "lucide-solid"
import { createEffect, createMemo, createSignal, Show } from "solid-js"
import {
  findDeviceByFacingMode,
  getCameraPreference,
  setCameraPreference,
  useCameraAvailability,
} from "@/hooks/useCameraAvailability"
import { HapticPattern, triggerHaptic, VibrationPatterns } from "@/lib/haptics"

interface CameraModalProps {
  isOpen: boolean
  onClose: () => void
  onCapture: (imageDataURL: string) => void
}

export default function CameraModal(props: CameraModalProps) {
  const [currentDeviceIndex, setCurrentDeviceIndex] = createSignal(0)
  const [detectedFacingMode, setDetectedFacingMode] = createSignal<
    string | null
  >(null)
  const [error, setError] = createSignal<string | null>(null)
  let videoRef!: HTMLVideoElement
  let canvasRef!: HTMLCanvasElement
  let streamRef: MediaStream | null = null
  let isMountedRef: boolean = true
  const { info: cameraInfo } = useCameraAvailability()
  // Access camera info reactively
  const hasMultipleCameras = () => cameraInfo().hasMultipleCameras
  const availableDevices = () => cameraInfo().devices
  const isLoadingDevices = () => cameraInfo().isLoading

  const startCamera = (deviceId?: string) => {
    // Stop existing stream first
    if (streamRef) {
      const tracks = streamRef.getTracks()
      tracks.forEach((track) => track.stop())
      streamRef = null
    }
    if (videoRef) {
      videoRef.srcObject = null
    }

    // Clear any previous errors
    setError(null)

    const constraints: MediaStreamConstraints = {
      video: deviceId
        ? { deviceId: { exact: deviceId } }
        : {
            // Fallback to facingMode if no deviceId - default to back camera
            facingMode: getCameraPreference(),
            width: { ideal: 1920 },
            height: { ideal: 1080 },
          },
    }

    navigator.mediaDevices
      .getUserMedia(constraints)
      .then((stream) => {
        // Only update refs if component is still mounted
        if (!isMountedRef) {
          // Component unmounted, clean up the stream
          stream.getTracks().forEach((track) => track.stop())
          return
        }
        streamRef = stream
        if (videoRef) {
          videoRef.srcObject = stream
        }

        // Detect actual facing mode from the stream
        const videoTrack = stream.getVideoTracks()[0]
        if (videoTrack) {
          const settings = videoTrack.getSettings()
          if (settings.facingMode) {
            setDetectedFacingMode(settings.facingMode)
            // Persist the preference for next time
            setCameraPreference(settings.facingMode as "user" | "environment")
          } else {
            // Fallback to null if facingMode not available
            setDetectedFacingMode(null)
          }
        }

        // Camera initialized successfully
        setError(null)
        // Note: Don't call refreshDevices() here - it causes infinite loops in SolidJS
      })
      .catch((err) => {
        console.error("Error accessing the camera: ", err)

        // Provide user-friendly error messages
        if (err.name === "NotAllowedError") {
          setError("Camera access denied. Please grant camera permissions.")
        } else if (err.name === "NotFoundError") {
          setError("No camera found on this device.")
        } else if (err.name === "NotReadableError") {
          setError("Camera is in use by another application.")
        } else {
          setError("Failed to access camera. Please try again.")
        }
      })
  }

  const stopCameraFeed = () => {
    if (streamRef) {
      const tracks = streamRef.getTracks()
      tracks.forEach((track) => track.stop())
      streamRef = null
    }
    if (videoRef) {
      videoRef.srcObject = null
    }
  }

  // Track component mount status to prevent memory leaks
  // SolidJS: Use onCleanup for cleanup, not return in createEffect
  createEffect(() => {
    isMountedRef = true
  })

  // Handle camera lifecycle based on modal open state
  createEffect(() => {
    if (props.isOpen) {
      // Only start camera if device enumeration is complete
      // Prevents double initialization race condition
      if (!isLoadingDevices()) {
        const devices = availableDevices()
        // Find device matching saved preference, or use first device
        const preferredIndex = findDeviceByFacingMode(
          devices,
          getCameraPreference()
        )
        setCurrentDeviceIndex(preferredIndex)
        const deviceId = devices[preferredIndex]?.deviceId
        startCamera(deviceId)
      }
      // Prevent body scroll when camera is open
      document.body.style.overflow = "hidden"
    } else {
      // Modal closed - clean up camera and reset transient state
      stopCameraFeed()
      document.body.style.overflow = ""
      // Reset transient state but preserve camera preference
      setDetectedFacingMode(null)
      setError(null)
    }
  })

  const handleSnap = () => {
    triggerHaptic(VibrationPatterns.Success)
    if (canvasRef && videoRef) {
      const context = canvasRef.getContext("2d")
      if (context) {
        canvasRef.width = videoRef.videoWidth
        canvasRef.height = videoRef.videoHeight
        // Draw the video feed directly (non-mirrored) to match native camera saved images
        context.drawImage(videoRef, 0, 0)
        const imageDataURL = canvasRef.toDataURL("image/png")
        props.onCapture(imageDataURL)
        props.onClose()
      }
    }
  }

  const toggleCamera = () => {
    const devices = availableDevices()
    if (devices.length <= 1) return

    triggerHaptic(HapticPattern.Medium)
    // Cycle to next camera device
    const nextIndex = (currentDeviceIndex() + 1) % devices.length
    setCurrentDeviceIndex(nextIndex)
    // Actually switch to the new camera
    const deviceId = devices[nextIndex]?.deviceId
    if (deviceId) {
      startCamera(deviceId)
    }
  }

  // Determine if current camera is front-facing (for mirroring preview)
  // SolidJS: createMemo auto-tracks reactive dependencies, no deps array needed
  const isFrontCamera = createMemo(() => {
    // First priority: Use actual detected facing mode from stream settings
    const facingMode = detectedFacingMode()
    if (facingMode) {
      return facingMode === "user"
    }

    // Fallback: Use device label heuristics
    const deviceIndex = currentDeviceIndex()
    const devices = availableDevices()
    if (devices.length === 0 || deviceIndex >= devices.length) {
      return true // Default to front camera behavior when no devices available
    }

    const label = devices[deviceIndex]?.label?.toLowerCase() || ""

    // Check for common front camera label patterns
    // Note: Removed unreliable currentDeviceIndex === 0 assumption
    return label.includes("front") || label.includes("user")
  })

  const handleClose = () => {
    triggerHaptic(HapticPattern.Light)
    props.onClose()
  }

  return (
    <Show when={props.isOpen}>
      <div class="fixed inset-0 bg-black z-300 flex flex-col">
        {/* Fullscreen video */}
        <video
          ref={videoRef}
          autoplay
          playsinline
          muted
          class="w-full h-full object-cover"
          style={{
            transform: isFrontCamera() ? "scaleX(-1)" : "none",
          }}
          onClick={(e) => e.stopPropagation()}
        />

        {/* Error message */}
        <Show when={error()}>
          <div class="absolute inset-0 flex items-center justify-center bg-black/80 backdrop-blur-sm z-10 p-6">
            <div class="flex flex-col items-center gap-4 max-w-sm text-center">
              <AlertCircle class="h-16 w-16 text-red-500" />
              <p class="text-white text-lg font-semibold">Camera Error</p>
              <p class="text-white/80 text-sm">{error()}</p>
              <button
                onClick={() => {
                  triggerHaptic(HapticPattern.Light)
                  handleClose()
                }}
                class="mt-2 px-6 py-2 rounded-full bg-white/20 backdrop-blur-sm text-white hover:bg-white/30 transition-colors"
              >
                Close
              </button>
            </div>
          </div>
        </Show>

        {/* Top bar with close button */}
        <div class="absolute top-0 left-0 right-0 flex justify-end p-4 z-10">
          <button
            onClick={() => {
              triggerHaptic(HapticPattern.Light)
              handleClose()
            }}
            class="p-3 rounded-full bg-black/50 backdrop-blur-sm text-white hover:bg-black/70 transition-colors"
            aria-label="Close camera"
          >
            <X class="h-6 w-6" />
          </button>
        </div>

        {/* Bottom controls */}
        <div
          class="absolute bottom-0 left-0 right-0 flex justify-around items-center p-6 z-10 bg-linear-to-t from-black/80 via-black/40 to-transparent"
          style={{
            "padding-bottom": `calc(1.5rem + env(safe-area-inset-bottom, 0px))`,
          }}
        >
          {/* Flip camera button - only show if multiple cameras */}
          <Show when={hasMultipleCameras()}>
            <button
              onClick={(e) => {
                e.stopPropagation()
                triggerHaptic(HapticPattern.Medium)
                toggleCamera()
              }}
              class="p-4 rounded-full bg-black/50 backdrop-blur-sm text-white hover:bg-black/70 transition-colors"
              aria-label="Flip camera"
            >
              <FlipVertical class="h-6 w-6" />
            </button>
          </Show>

          {/* Snap button */}
          <button
            onClick={(e) => {
              e.stopPropagation()
              triggerHaptic(VibrationPatterns.Success)
              handleSnap()
            }}
            class="w-20 h-20 rounded-full bg-white border-4 border-white/20 shadow-lg hover:scale-105 transition-transform"
            aria-label="Take photo"
          >
            <div class="w-full h-full rounded-full bg-white"></div>
          </button>

          {/* Spacer to balance layout - only if flip button is shown */}
          <Show when={hasMultipleCameras()} fallback={<div class="w-20" />}>
            <div class="w-16" />
          </Show>
        </div>

        <canvas ref={canvasRef} class="hidden"></canvas>
      </div>
    </Show>
  )
}
