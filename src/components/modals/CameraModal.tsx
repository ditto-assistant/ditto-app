import { AlertCircle, RefreshCw, X } from "lucide-solid"
import {
  createEffect,
  createMemo,
  createSignal,
  onCleanup,
  Show,
} from "solid-js"
import { Portal } from "solid-js/web"
import { useCameraAvailability } from "@/hooks/useCameraAvailability"
import { HapticPattern, triggerHaptic, VibrationPatterns } from "@/lib/haptics"
import {
  getFocusableElements,
  isTopmostModalElement,
  lockAppRootForModal,
} from "@/lib/modal-accessibility"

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
  const [facingMode, setFacingMode] = createSignal<"user" | "environment">(
    getStoredFacing()
  )
  const [error, setError] = createSignal<string | null>(null)
  const [zoomLevel, setZoomLevel] = createSignal(1)
  const [showZoomIndicator, setShowZoomIndicator] = createSignal(false)

  let videoRef: HTMLVideoElement | undefined
  let canvasRef: HTMLCanvasElement | undefined
  let modalRef: HTMLDivElement | undefined
  let closeButtonRef: HTMLButtonElement | undefined
  let releaseAppRootLock: (() => void) | null = null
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

  const startCamera = async () => {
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
        facingMode: facingMode(),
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

      if (err instanceof Error) {
        if (err.name === "NotAllowedError") {
          setError("Camera access denied. Please grant camera permissions.")
        } else if (err.name === "NotFoundError") {
          setError("No camera found on this device.")
        } else if (err.name === "NotReadableError") {
          setError("Camera is in use by another application.")
        } else {
          setError("Failed to access camera. Please try again.")
        }
      } else {
        setError("Failed to access camera. Please try again.")
      }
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
  createEffect(() => {
    isMountedRef = true
    onCleanup(() => {
      isMountedRef = false
      if (zoomIndicatorTimeout) clearTimeout(zoomIndicatorTimeout)
    })
  })

  // Handle camera lifecycle based on modal open state
  createEffect(() => {
    if (props.isOpen) {
      startCamera()
      document.body.style.overflow = "hidden"
    } else {
      stopCameraFeed()
      document.body.style.overflow = ""
      setError(null)
      setZoomLevel(1) // Reset zoom when closing
    }
  })

  createEffect(() => {
    if (!props.isOpen || !modalRef) return

    const activeModalRef = modalRef

    if (!releaseAppRootLock) {
      releaseAppRootLock = lockAppRootForModal()
    }

    const previouslyFocusedElement =
      document.activeElement instanceof HTMLElement
        ? document.activeElement
        : null

    queueMicrotask(() => {
      if (closeButtonRef) {
        closeButtonRef.focus()
        return
      }

      modalRef?.focus()
    })

    const handleKeyDown = (event: KeyboardEvent) => {
      if (!isTopmostModalElement(activeModalRef)) return

      if (event.key === "Escape") {
        event.preventDefault()
        props.onClose()
        return
      }

      if (event.key !== "Tab") return

      const focusableElements = getFocusableElements(activeModalRef)
      if (focusableElements.length === 0) {
        event.preventDefault()
        activeModalRef.focus()
        return
      }

      const firstElement = focusableElements[0]
      const lastElement = focusableElements[focusableElements.length - 1]
      const activeElement = document.activeElement

      if (event.shiftKey) {
        if (activeElement === firstElement || activeElement === modalRef) {
          event.preventDefault()
          lastElement.focus()
        }
        return
      }

      if (activeElement === lastElement) {
        event.preventDefault()
        firstElement.focus()
      }
    }

    window.addEventListener("keydown", handleKeyDown)

    onCleanup(() => {
      window.removeEventListener("keydown", handleKeyDown)
      releaseAppRootLock?.()
      releaseAppRootLock = null
      if (previouslyFocusedElement?.isConnected) {
        queueMicrotask(() => previouslyFocusedElement.focus())
      }
    })
  })

  createEffect(() => {
    if (!props.isOpen && releaseAppRootLock) {
      releaseAppRootLock()
      releaseAppRootLock = null
    }
  })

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
    startCamera()
  }

  // Determine if current camera is front-facing (for mirroring preview)
  const isFrontCamera = createMemo(() => facingMode() === "user")

  const handleClose = () => {
    triggerHaptic(HapticPattern.Light)
    props.onClose()
  }

  return (
    <Show when={props.isOpen}>
      <Portal mount={document.getElementById("modal-root")!}>
        <div
          ref={(el) => {
            modalRef = el
          }}
          data-modal-root="true"
          data-modal-z-index="300"
          class="fixed inset-0 z-[300] bg-black flex flex-col"
          role="dialog"
          aria-modal="true"
          aria-labelledby="camera-modal-title"
          aria-describedby="camera-modal-description"
          tabIndex={-1}
        >
          <h2 id="camera-modal-title" class="sr-only">
            Camera capture
          </h2>
          <p id="camera-modal-description" class="sr-only">
            Capture a photo, switch cameras, or close the camera modal.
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
              <div class="absolute top-1/2 left-1/2 transform -translate-x-1/2 -translate-y-1/2 bg-black/60 backdrop-blur-sm px-4 py-2 rounded-full">
                <span class="text-white text-lg font-semibold">
                  {zoomLevel().toFixed(1)}x
                </span>
              </div>
            </Show>
          </div>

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

          <div class="absolute top-0 left-0 right-0 flex justify-end p-4 z-10">
            <button
              ref={(el) => {
                closeButtonRef = el
              }}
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

          <div
            class="absolute bottom-0 left-0 right-0 flex flex-col items-center gap-4 p-6 z-10 bg-linear-to-t from-black/80 via-black/40 to-transparent"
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
                  class="p-4 rounded-full bg-black/50 backdrop-blur-sm text-white hover:bg-black/70 transition-colors"
                  aria-label={
                    isFrontCamera()
                      ? "Switch to back camera"
                      : "Switch to front camera"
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
                class="w-20 h-20 rounded-full bg-white border-4 border-white/20 shadow-lg hover:scale-105 transition-transform"
                aria-label="Take photo"
              >
                <div class="w-full h-full rounded-full bg-white" />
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
