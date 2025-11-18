import { useRef, useState, useEffect, useCallback, useMemo } from "react"
import { FlipVertical, X, Loader2, AlertCircle } from "lucide-react"
import { HapticPattern, VibrationPatterns, triggerHaptic } from "@/lib/haptics"
import { useCameraAvailability } from "@/hooks/useCameraAvailability"

interface CameraModalProps {
  isOpen: boolean
  onClose: () => void
  onCapture: (imageDataURL: string) => void
}

export default function CameraModal({
  isOpen,
  onClose,
  onCapture,
}: CameraModalProps) {
  const [currentDeviceIndex, setCurrentDeviceIndex] = useState(0)
  const [detectedFacingMode, setDetectedFacingMode] = useState<string | null>(
    null
  )
  const [error, setError] = useState<string | null>(null)
  const [isInitializing, setIsInitializing] = useState(false)
  const videoRef = useRef<HTMLVideoElement>(null)
  const canvasRef = useRef<HTMLCanvasElement>(null)
  const streamRef = useRef<MediaStream | null>(null)
  const isMountedRef = useRef<boolean>(true)
  const {
    hasMultipleCameras,
    devices: availableDevices,
    isLoading: isLoadingDevices,
  } = useCameraAvailability()

  const startCamera = useCallback((deviceId?: string) => {
    // Stop existing stream first
    if (streamRef.current) {
      const tracks = streamRef.current.getTracks()
      tracks.forEach((track) => track.stop())
      streamRef.current = null
    }
    if (videoRef.current) {
      videoRef.current.srcObject = null
    }

    // Clear any previous errors and set loading state
    setError(null)
    setIsInitializing(true)

    const constraints: MediaStreamConstraints = {
      video: deviceId
        ? { deviceId: { exact: deviceId } }
        : {
            // Fallback to facingMode if no deviceId
            facingMode: "user",
            width: { ideal: 1920 },
            height: { ideal: 1080 },
          },
    }

    navigator.mediaDevices
      .getUserMedia(constraints)
      .then((stream) => {
        // Only update refs if component is still mounted
        if (!isMountedRef.current) {
          // Component unmounted, clean up the stream
          stream.getTracks().forEach((track) => track.stop())
          return
        }
        streamRef.current = stream
        if (videoRef.current) {
          videoRef.current.srcObject = stream
        }

        // Detect actual facing mode from the stream
        const videoTrack = stream.getVideoTracks()[0]
        if (videoTrack) {
          const settings = videoTrack.getSettings()
          if (settings.facingMode) {
            setDetectedFacingMode(settings.facingMode)
          } else {
            // Fallback to null if facingMode not available
            setDetectedFacingMode(null)
          }
        }

        // Camera initialized successfully
        setIsInitializing(false)
        setError(null)
      })
      .catch((err) => {
        console.error("Error accessing the camera: ", err)
        setIsInitializing(false)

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
  }, [])

  const stopCameraFeed = useCallback(() => {
    if (streamRef.current) {
      const tracks = streamRef.current.getTracks()
      tracks.forEach((track) => track.stop())
      streamRef.current = null
    }
    if (videoRef.current) {
      videoRef.current.srcObject = null
    }
  }, [])

  // Track component mount status to prevent memory leaks
  useEffect(() => {
    isMountedRef.current = true
    return () => {
      isMountedRef.current = false
    }
  }, [])

  // Handle camera lifecycle based on modal open state
  useEffect(() => {
    if (isOpen) {
      // Only start camera if device enumeration is complete
      // Prevents double initialization race condition
      if (!isLoadingDevices && availableDevices.length > 0) {
        const deviceId = availableDevices[currentDeviceIndex]?.deviceId
        startCamera(deviceId)
      }
      // Prevent body scroll when camera is open
      document.body.style.overflow = "hidden"
    } else {
      // Modal closed - clean up camera and reset state
      stopCameraFeed()
      document.body.style.overflow = ""
      // Reset all state for next open
      setCurrentDeviceIndex(0)
      setDetectedFacingMode(null)
      setError(null)
      setIsInitializing(false)
    }

    return () => {
      // Cleanup only handles camera stop and scroll restoration
      // State reset is handled above when isOpen becomes false
      if (isOpen) {
        stopCameraFeed()
        document.body.style.overflow = ""
      }
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isOpen, currentDeviceIndex, availableDevices.length, isLoadingDevices])
  // Note: startCamera and stopCameraFeed are stable callbacks, omitted from deps

  const handleSnap = () => {
    triggerHaptic(VibrationPatterns.Success)
    if (canvasRef.current && videoRef.current) {
      const context = canvasRef.current.getContext("2d")
      if (context) {
        canvasRef.current.width = videoRef.current.videoWidth
        canvasRef.current.height = videoRef.current.videoHeight
        // Draw the video feed directly (non-mirrored) to match native camera saved images
        context.drawImage(videoRef.current, 0, 0)
        const imageDataURL = canvasRef.current.toDataURL("image/png")
        onCapture(imageDataURL)
        onClose()
      }
    }
  }

  const toggleCamera = () => {
    if (availableDevices.length <= 1) return

    triggerHaptic(HapticPattern.Medium)
    // Cycle to next camera device
    setCurrentDeviceIndex((prev) => (prev + 1) % availableDevices.length)
  }

  // Determine if current camera is front-facing (for mirroring preview)
  const isFrontCamera = useMemo(() => {
    // First priority: Use actual detected facing mode from stream settings
    if (detectedFacingMode) {
      return detectedFacingMode === "user"
    }

    // Fallback: Use device label heuristics
    if (
      availableDevices.length === 0 ||
      currentDeviceIndex >= availableDevices.length
    ) {
      return true // Default to front camera behavior when no devices available
    }

    const label =
      availableDevices[currentDeviceIndex]?.label?.toLowerCase() || ""

    // Check for common front camera label patterns
    // Note: Removed unreliable currentDeviceIndex === 0 assumption
    return label.includes("front") || label.includes("user")
  }, [detectedFacingMode, availableDevices, currentDeviceIndex])

  const handleClose = () => {
    triggerHaptic(HapticPattern.Light)
    onClose()
  }

  if (!isOpen) return null

  return (
    <div className="fixed inset-0 bg-black z-300 flex flex-col">
      {/* Fullscreen video */}
      <video
        ref={videoRef}
        autoPlay
        playsInline
        muted
        className="w-full h-full object-cover"
        style={{
          transform: isFrontCamera ? "scaleX(-1)" : "none",
        }}
        onClick={(e) => e.stopPropagation()}
      />

      {/* Loading spinner */}
      {(isInitializing || isLoadingDevices) && !error && (
        <div className="absolute inset-0 flex items-center justify-center bg-black/50 backdrop-blur-sm z-10">
          <div className="flex flex-col items-center gap-3">
            <Loader2 className="h-12 w-12 text-white animate-spin" />
            <p className="text-white text-sm">Initializing camera...</p>
          </div>
        </div>
      )}

      {/* Error message */}
      {error && (
        <div className="absolute inset-0 flex items-center justify-center bg-black/80 backdrop-blur-sm z-10 p-6">
          <div className="flex flex-col items-center gap-4 max-w-sm text-center">
            <AlertCircle className="h-16 w-16 text-red-500" />
            <p className="text-white text-lg font-semibold">Camera Error</p>
            <p className="text-white/80 text-sm">{error}</p>
            <button
              onClick={handleClose}
              className="mt-2 px-6 py-2 rounded-full bg-white/20 backdrop-blur-sm text-white hover:bg-white/30 transition-colors"
            >
              Close
            </button>
          </div>
        </div>
      )}

      {/* Top bar with close button */}
      <div className="absolute top-0 left-0 right-0 flex justify-end p-4 z-10">
        <button
          onClick={handleClose}
          className="p-3 rounded-full bg-black/50 backdrop-blur-sm text-white hover:bg-black/70 transition-colors"
          aria-label="Close camera"
        >
          <X className="h-6 w-6" />
        </button>
      </div>

      {/* Bottom controls */}
      <div
        className="absolute bottom-0 left-0 right-0 flex justify-around items-center p-6 z-10 bg-linear-to-t from-black/80 via-black/40 to-transparent"
        style={{
          paddingBottom: `calc(1.5rem + env(safe-area-inset-bottom, 0px))`,
        }}
      >
        {/* Flip camera button - only show if multiple cameras */}
        {hasMultipleCameras && (
          <button
            onClick={(e) => {
              e.stopPropagation()
              toggleCamera()
            }}
            className="p-4 rounded-full bg-black/50 backdrop-blur-sm text-white hover:bg-black/70 transition-colors"
            aria-label="Flip camera"
          >
            <FlipVertical className="h-6 w-6" />
          </button>
        )}

        {/* Snap button */}
        <button
          onClick={(e) => {
            e.stopPropagation()
            handleSnap()
          }}
          className="w-20 h-20 rounded-full bg-white border-4 border-white/20 shadow-lg hover:scale-105 transition-transform"
          aria-label="Take photo"
        >
          <div className="w-full h-full rounded-full bg-white"></div>
        </button>

        {/* Spacer to balance layout - only if flip button is shown */}
        {hasMultipleCameras ? (
          <div className="w-16" />
        ) : (
          <div className="w-20" />
        )}
      </div>

      <canvas ref={canvasRef} className="hidden"></canvas>
    </div>
  )
}
