import { AlertCircle, RefreshCw, X } from "lucide-solid"
import {
  createEffect,
  createMemo,
  createSignal,
  onSettled,
  Show,
} from "solid-js"
import { Portal } from "@solidjs/web"
import { msg, T, useT } from "@/i18n"
import { useCameraAvailability } from "@/hooks/useCameraAvailability"
import { type CameraErrorInfo, classifyCameraError } from "@/lib/cameraErrors"
import { HapticPattern, triggerHaptic, VibrationPatterns } from "@/lib/haptics"
import { activateModalFocusTrap } from "@/lib/modal-accessibility"
import { openNativeAppSettings } from "@/lib/nativeAppSettings"
import { isNativePlatform } from "@/lib/platform"

interface CameraModalProps {
  isOpen: boolean
  onClose: () => void
  onCapture: (imageDataURL: string) => void
}

// Storage key for camera preference
const CAMERA_FACING_KEY = "ditto_camera_facing"

const getStoredFacing = (): "user" | "environment" => {
  try {
    const stored = localStorage.getItem(CAMERA_FACING_KEY)
    if (stored === "user" || stored === "environment") return stored
    return "environment" // Default to back camera
  } catch {
    return "environment"
  }
}

const setStoredFacing = (facing: "user" | "environment") => {
  try {
    localStorage.setItem(CAMERA_FACING_KEY, facing)
  } catch {
    // Ignore storage errors
  }
}

export default function CameraModal(props: CameraModalProps) {
  const t = useT()
  const [facingMode, setFacingMode] = createSignal<"user" | "environment">(
    getStoredFacing()
  )
  const [error, setError] = createSignal<CameraErrorInfo | null>(null)
  const [zoomLevel, setZoomLevel] = createSignal(1)
  const [showZoomIndicator, setShowZoomIndicator] = createSignal(false)
  const isNativeApp = isNativePlatform()

  let videoRef: HTMLVideoElement | undefined
  let canvasRef: HTMLCanvasElement | undefined
  let modalRef: HTMLDivElement | undefined
  let closeButtonRef: HTMLButtonElement | undefined
  let streamRef: MediaStream | null = null
  let isMountedRef: boolean = true
  let initialPinchDistance = 0
  let zoomIndicatorTimeout: ReturnType<typeof setTimeout> | null = null

  const { info: cameraInfo } = useCameraAvailability()
  const hasMultipleCameras = () => cameraInfo().hasMultipleCameras

  // Calculate distance between two touch points
  const getDistance = (t1: Touch, t2: Touch): number => {
    return Math.hypot(t2.clientX - t1.clientX, t2.clientY - t1.clientY)
  }

  // Touch handlers for pinch-to-zoom
  const handleTouchStart = (e: TouchEvent) => {
    if (e.touches.length === 2) {
      e.preventDefault()
      initialPinchDistance = getDistance(e.touches[0], e.touches[1])
    }
  }

  const handleTouchMove = (e: TouchEvent) => {
    if (e.touches.length === 2 && initialPinchDistance > 0) {
      e.preventDefault()
      const currentDistance = getDistance(e.touches[0], e.touches[1])
      const scaleFactor = currentDistance / initialPinchDistance

      setZoomLevel((prev) => {
        const newZoom = Math.min(5, Math.max(1, prev * scaleFactor))
        return newZoom
      })

      initialPinchDistance = currentDistance

      // Show zoom indicator
      setShowZoomIndicator(true)
      if (zoomIndicatorTimeout) clearTimeout(zoomIndicatorTimeout)
      zoomIndicatorTimeout = setTimeout(() => setShowZoomIndicator(false), 1500)
    }
  }

  const handleTouchEnd = () => {
    initialPinchDistance = 0
  }

  const startCamera = async (direction = facingMode()) => {
    // Stop existing stream first
    if (streamRef) {
      streamRef.getTracks().forEach((track) => track.stop())
      streamRef = null
    }
    if (videoRef) {
      videoRef.srcObject = null
    }

    setError(null)

    const constraints: MediaStreamConstraints = {
      video: {
        facingMode: direction,
        width: { ideal: 1920 },
        height: { ideal: 1080 },
      },
    }

    try {
      const stream = await navigator.mediaDevices.getUserMedia(constraints)

      if (!isMountedRef) {
        stream.getTracks().forEach((track) => track.stop())
        return
      }

      streamRef = stream
      if (videoRef) {
        videoRef.srcObject = stream
      }

      setError(null)
    } catch (err) {
      console.error("Error accessing the camera: ", err)

      setError(classifyCameraError(err, { isNative: isNativeApp }))
    }
  }

  const stopCameraFeed = () => {
    if (streamRef) {
      streamRef.getTracks().forEach((track) => track.stop())
      streamRef = null
    }
    if (videoRef) {
      videoRef.srcObject = null
    }
  }

  // Track component mount status
  onSettled(() => {
    isMountedRef = true
    return () => {
      isMountedRef = false
      stopCameraFeed()
      document.body.style.overflow = ""
      if (zoomIndicatorTimeout) clearTimeout(zoomIndicatorTimeout)
    }
  })

  // Handle camera lifecycle based on modal open state
  createEffect(
    () => props.isOpen,
    (open) => {
      if (open) {
        startCamera()
        document.body.style.overflow = "hidden"
      } else {
        stopCameraFeed()
        document.body.style.overflow = ""
        setError(null)
        setZoomLevel(1) // Reset zoom when closing
      }
    }
  )

  createEffect(
    () => props.isOpen,
    (open) => {
      if (!open || !modalRef) return

      const activeModalRef = modalRef
      const releaseFocusTrap = activateModalFocusTrap({
        initialFocusTarget: closeButtonRef ?? null,
        modalElement: activeModalRef,
        onClose: props.onClose,
      })

      return releaseFocusTrap
    }
  )

  const handleSnap = () => {
    triggerHaptic(VibrationPatterns.Success)
    if (canvasRef && videoRef) {
      const context = canvasRef.getContext("2d")
      if (context) {
        const zoom = zoomLevel()

        // Calculate the cropped area based on zoom
        const videoWidth = videoRef.videoWidth
        const videoHeight = videoRef.videoHeight

        // Calculate the visible area at current zoom level
        const visibleWidth = videoWidth / zoom
        const visibleHeight = videoHeight / zoom
        const offsetX = (videoWidth - visibleWidth) / 2
        const offsetY = (videoHeight - visibleHeight) / 2

        // Set canvas to the cropped dimensions for better quality
        canvasRef.width = visibleWidth
        canvasRef.height = visibleHeight

        // Handle mirror for front camera
        if (facingMode() === "user") {
          context.translate(visibleWidth, 0)
          context.scale(-1, 1)
        }

        // Draw the zoomed/cropped portion of the video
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

        const imageDataURL = canvasRef.toDataURL("image/png")
        props.onCapture(imageDataURL)
        props.onClose()
      }
    }
  }

  const flipCamera = () => {
    triggerHaptic(HapticPattern.Medium)
    const newFacing = facingMode() === "user" ? "environment" : "user"
    setFacingMode(newFacing)
    setStoredFacing(newFacing)
    setZoomLevel(1) // Reset zoom when switching cameras
    void startCamera(newFacing)
  }

  // Determine if current camera is front-facing (for mirroring preview)
  const isFrontCamera = createMemo(() => facingMode() === "user")

  const handleClose = () => {
    triggerHaptic(HapticPattern.Light)
    props.onClose()
  }

  const handleOpenSettings = () => {
    triggerHaptic(HapticPattern.Light)
    void openNativeAppSettings()
  }

  return (
    <Show when={props.isOpen}>
      <Portal mount={document.getElementById("modal-root") ?? document.body}>
        <div
          ref={(el) => {
            modalRef = el
          }}
          data-modal-root="true"
          data-modal-z-index="300"
          class="fixed inset-0 z-[300] bg-[var(--overlay-background-strong)] flex flex-col"
          role="dialog"
          aria-modal="true"
          aria-labelledby="camera-modal-title"
          aria-describedby="camera-modal-description"
          tabindex={-1}
        >
          <h2 id="camera-modal-title" class="sr-only">
            <T>Camera capture</T>
          </h2>
          <p id="camera-modal-description" class="sr-only">
            <T>Capture a photo, switch cameras, or close the camera modal.</T>
          </p>

          {/* Fullscreen video with zoom */}
          <div
            class="w-full h-full overflow-hidden relative"
            onTouchStart={handleTouchStart}
            onTouchMove={handleTouchMove}
            onTouchEnd={handleTouchEnd}
          >
            <video
              ref={(el) => {
                videoRef = el
              }}
              autoplay
              playsinline
              muted
              class="w-full h-full object-cover origin-center"
              style={{
                transform: `${isFrontCamera() ? "scaleX(-1)" : ""} scale(${zoomLevel()})`,
              }}
              onClick={(e) => e.stopPropagation()}
            />

            <Show when={showZoomIndicator() && zoomLevel() > 1}>
              <div class="absolute top-1/2 left-1/2 transform -translate-x-1/2 -translate-y-1/2 bg-[var(--overlay-background)] px-4 py-2 rounded-full">
                <span class="text-[var(--overlay-foreground)] text-lg font-semibold">
                  {zoomLevel().toFixed(1)}x
                </span>
              </div>
            </Show>
          </div>

          <Show when={error()}>
            <div class="absolute inset-0 flex items-center justify-center bg-[var(--overlay-background-strong)] z-10 p-6">
              <div class="flex flex-col items-center gap-4 max-w-sm text-center">
                <AlertCircle class="h-16 w-16 text-destructive" />
                <p class="text-[var(--overlay-foreground)] text-lg font-semibold">
                  {error()?.title ?? t(msg("Camera Error"))}
                </p>
                <p class="text-[var(--overlay-foreground)] text-sm opacity-80">
                  {error()?.message}
                </p>
                <Show when={error()?.canOpenSettings}>
                  <button
                    onClick={handleOpenSettings}
                    class="mt-2 min-h-11 px-6 py-2 rounded-full bg-primary text-primary-foreground hover:bg-primary/90 transition-colors"
                  >
                    <T>Open Settings</T>
                  </button>
                </Show>
                <button
                  onClick={() => {
                    triggerHaptic(HapticPattern.Light)
                    handleClose()
                  }}
                  class="mt-2 min-h-11 px-6 py-2 rounded-full bg-primary/20 text-[var(--overlay-foreground)] hover:bg-primary/30 transition-colors"
                >
                  <T>Close</T>
                </button>
              </div>
            </div>
          </Show>

          <div class="absolute top-0 left-0 right-0 flex justify-end p-4 z-10">
            <button
              ref={(el) => {
                closeButtonRef = el
              }}
              onClick={() => {
                triggerHaptic(HapticPattern.Light)
                handleClose()
              }}
              class="p-3 rounded-full bg-[var(--overlay-background)] text-[var(--overlay-foreground)] hover:bg-[var(--overlay-background-strong)] transition-colors"
              aria-label={t(msg("Close camera"))}
            >
              <X class="h-6 w-6" />
            </button>
          </div>

          <div
            class="absolute bottom-0 left-0 right-0 flex flex-col items-center gap-4 p-6 z-10 bg-[var(--overlay-background)]"
            style={{
              "padding-bottom": `calc(1.5rem + env(safe-area-inset-bottom, 0px))`,
            }}
          >
            <div class="flex justify-around items-center w-full max-w-md">
              <Show when={hasMultipleCameras()} fallback={<div class="w-16" />}>
                <button
                  onClick={(e) => {
                    e.stopPropagation()
                    flipCamera()
                  }}
                  class="p-4 rounded-full bg-[var(--overlay-background)] text-[var(--overlay-foreground)] hover:bg-[var(--overlay-background-strong)] transition-colors"
                  aria-label={
                    isFrontCamera()
                      ? t(msg("Switch to back camera"))
                      : t(msg("Switch to front camera"))
                  }
                >
                  <RefreshCw class="h-6 w-6" />
                </button>
              </Show>

              <button
                onClick={(e) => {
                  e.stopPropagation()
                  triggerHaptic(VibrationPatterns.Success)
                  handleSnap()
                }}
                class="w-20 h-20 rounded-full bg-[var(--overlay-foreground)] border-4 border-primary/30 shadow-lg hover:scale-105 transition-transform"
                aria-label={t(msg("Take photo"))}
              >
                <div class="w-full h-full rounded-full bg-[var(--overlay-foreground)]" />
              </button>

              <Show when={hasMultipleCameras()} fallback={<div class="w-16" />}>
                <div class="w-16" />
              </Show>
            </div>
          </div>

          <canvas
            ref={(el) => {
              canvasRef = el
            }}
            class="hidden"
          />
        </div>
      </Portal>
    </Show>
  )
}
