import { AlertCircle, RefreshCw, X } from "lucide-solid"
import { createEffect, createMemo, createSignal, For, Show } from "solid-js"
import {
  type CameraType,
  type CategorizedCamera,
  getCameraGroup,
  getPreferredBackLens,
  setCameraGroup,
  setPreferredBackLens,
  useCameraAvailability,
} from "@/hooks/useCameraAvailability"
import { HapticPattern, triggerHaptic, VibrationPatterns } from "@/lib/haptics"

interface CameraModalProps {
  isOpen: boolean
  onClose: () => void
  onCapture: (imageDataURL: string) => void
}

export default function CameraModal(props: CameraModalProps) {
  const [activeCameraGroup, setActiveCameraGroup] = createSignal<
    "front" | "back"
  >(getCameraGroup())
  const [activeBackLens, setActiveBackLens] = createSignal<CameraType>(
    getPreferredBackLens()
  )
  const [error, setError] = createSignal<string | null>(null)
  const [detectedFacingMode, setDetectedFacingMode] = createSignal<
    string | null
  >(null)

  let videoRef!: HTMLVideoElement
  let canvasRef!: HTMLCanvasElement
  let streamRef: MediaStream | null = null
  let isMountedRef: boolean = true

  const { info: cameraInfo, refresh: refreshDevices } = useCameraAvailability()

  // Derived values from camera info
  const categorized = () => cameraInfo().categorized
  const frontCameras = () => categorized().frontCameras
  const backCameras = () => categorized().backCameras
  const isLoadingDevices = () => cameraInfo().isLoading
  const hasMultipleBackCameras = () => backCameras().length > 1
  const hasFrontCamera = () => frontCameras().length > 0
  const hasBackCamera = () => backCameras().length > 0
  const canFlip = () => hasFrontCamera() && hasBackCamera()

  // Find camera by type from the appropriate group
  const findCamera = (
    group: "front" | "back",
    lensType?: CameraType
  ): CategorizedCamera | undefined => {
    if (group === "front") {
      return frontCameras()[0]
    }
    // For back cameras, find the specific lens type or fall back to wide
    const cameras = backCameras()
    if (lensType) {
      const found = cameras.find((c) => c.type === lensType)
      if (found) return found
    }
    // Fall back to wide lens or first available
    return cameras.find((c) => c.type === "back-wide") || cameras[0]
  }

  // Get currently active camera
  const activeCamera = createMemo(() => {
    if (activeCameraGroup() === "front") {
      return findCamera("front")
    }
    return findCamera("back", activeBackLens())
  })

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
            facingMode:
              activeCameraGroup() === "front" ? "user" : "environment",
            width: { ideal: 1920 },
            height: { ideal: 1080 },
          },
    }

    navigator.mediaDevices
      .getUserMedia(constraints)
      .then((stream) => {
        if (!isMountedRef) {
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
          } else {
            setDetectedFacingMode(null)
          }
        }

        // Refresh devices to get updated labels (after permission granted)
        refreshDevices()

        setError(null)
      })
      .catch((err) => {
        console.error("Error accessing the camera: ", err)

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

  // Track component mount status
  createEffect(() => {
    isMountedRef = true
  })

  // Handle camera lifecycle based on modal open state
  createEffect(() => {
    if (props.isOpen) {
      if (!isLoadingDevices()) {
        // Start with the preferred camera
        const camera = activeCamera()
        if (camera) {
          startCamera(camera.device.deviceId)
        } else {
          // No categorized camera found, start with defaults
          startCamera()
        }
      }
      document.body.style.overflow = "hidden"
    } else {
      stopCameraFeed()
      document.body.style.overflow = ""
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
        context.drawImage(videoRef, 0, 0)
        const imageDataURL = canvasRef.toDataURL("image/png")
        props.onCapture(imageDataURL)
        props.onClose()
      }
    }
  }

  // Flip between front and back camera groups
  const flipCamera = () => {
    if (!canFlip()) return

    triggerHaptic(HapticPattern.Medium)
    const newGroup = activeCameraGroup() === "front" ? "back" : "front"
    setActiveCameraGroup(newGroup)
    setCameraGroup(newGroup)

    // Start the appropriate camera
    const camera = findCamera(
      newGroup,
      newGroup === "back" ? activeBackLens() : undefined
    )
    if (camera) {
      startCamera(camera.device.deviceId)
    }
  }

  // Select a specific back lens
  const selectBackLens = (camera: CategorizedCamera) => {
    if (camera.type === "front") return

    triggerHaptic(HapticPattern.Light)
    setActiveBackLens(camera.type)
    setPreferredBackLens(camera.type)
    startCamera(camera.device.deviceId)
  }

  // Determine if current camera is front-facing (for mirroring preview)
  const isFrontCamera = createMemo(() => {
    const facingMode = detectedFacingMode()
    if (facingMode) {
      return facingMode === "user"
    }
    return activeCameraGroup() === "front"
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
          class="absolute bottom-0 left-0 right-0 flex flex-col items-center gap-4 p-6 z-10 bg-linear-to-t from-black/80 via-black/40 to-transparent"
          style={{
            "padding-bottom": `calc(1.5rem + env(safe-area-inset-bottom, 0px))`,
          }}
        >
          {/* Lens selector - only show when using back cameras and multiple lenses available */}
          <Show
            when={activeCameraGroup() === "back" && hasMultipleBackCameras()}
          >
            <div class="flex items-center justify-center gap-2 mb-2">
              <For each={backCameras()}>
                {(camera) => (
                  <button
                    onClick={(e) => {
                      e.stopPropagation()
                      selectBackLens(camera)
                    }}
                    class={`px-4 py-2 rounded-full text-sm font-medium transition-all ${
                      activeBackLens() === camera.type
                        ? "bg-yellow-500 text-black"
                        : "bg-black/50 backdrop-blur-sm text-white hover:bg-black/70"
                    }`}
                    aria-label={`Switch to ${camera.displayName} camera`}
                  >
                    {camera.zoomLabel || camera.displayName}
                  </button>
                )}
              </For>
            </div>
          </Show>

          {/* Main controls row */}
          <div class="flex justify-around items-center w-full max-w-md">
            {/* Flip camera button */}
            <Show when={canFlip()} fallback={<div class="w-16" />}>
              <button
                onClick={(e) => {
                  e.stopPropagation()
                  flipCamera()
                }}
                class="p-4 rounded-full bg-black/50 backdrop-blur-sm text-white hover:bg-black/70 transition-colors"
                aria-label={
                  activeCameraGroup() === "front"
                    ? "Switch to back camera"
                    : "Switch to front camera"
                }
              >
                <RefreshCw class="h-6 w-6" />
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
              <div class="w-full h-full rounded-full bg-white" />
            </button>

            {/* Spacer to balance layout */}
            <Show when={canFlip()} fallback={<div class="w-16" />}>
              <div class="w-16" />
            </Show>
          </div>
        </div>

        <canvas ref={canvasRef} class="hidden" />
      </div>
    </Show>
  )
}
