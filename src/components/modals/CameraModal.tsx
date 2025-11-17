import { useRef, useState, useEffect, useCallback } from "react"
import { FlipVertical, X } from "lucide-react"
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
  const videoRef = useRef<HTMLVideoElement>(null)
  const canvasRef = useRef<HTMLCanvasElement>(null)
  const streamRef = useRef<MediaStream | null>(null)
  const prevIsOpenRef = useRef<boolean>(false)
  const { hasMultipleCameras, devices: availableDevices } =
    useCameraAvailability()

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
        streamRef.current = stream
        if (videoRef.current) {
          videoRef.current.srcObject = stream
        }
      })
      .catch((err) => {
        console.error("Error accessing the camera: ", err)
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

  useEffect(() => {
    const wasOpen = prevIsOpenRef.current

    if (isOpen && availableDevices.length > 0) {
      const deviceId = availableDevices[currentDeviceIndex]?.deviceId
      startCamera(deviceId)
      // Prevent body scroll when camera is open
      document.body.style.overflow = "hidden"
    } else if (isOpen) {
      // Fallback if devices not enumerated yet
      startCamera()
      document.body.style.overflow = "hidden"
    } else {
      stopCameraFeed()
      document.body.style.overflow = ""
    }

    prevIsOpenRef.current = isOpen

    return () => {
      stopCameraFeed()
      document.body.style.overflow = ""
      // Reset device index when modal closes (transition from open to closed)
      // wasOpen is the previous state before this effect updated the ref
      if (wasOpen && !isOpen) {
        setCurrentDeviceIndex(0)
      }
    }
  }, [
    isOpen,
    currentDeviceIndex,
    availableDevices,
    startCamera,
    stopCameraFeed,
  ])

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
  const isFrontCamera = (() => {
    if (
      availableDevices.length === 0 ||
      currentDeviceIndex >= availableDevices.length
    ) {
      return true // Default to front camera behavior
    }
    const label =
      availableDevices[currentDeviceIndex]?.label?.toLowerCase() || ""
    return (
      label.includes("front") ||
      label.includes("user") ||
      currentDeviceIndex === 0
    )
  })()

  const handleClose = () => {
    triggerHaptic(HapticPattern.Light)
    onClose()
  }

  if (!isOpen) return null

  return (
    <div
      className="fixed inset-0 bg-black z-300 flex flex-col"
      onClick={handleClose}
    >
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
      />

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
