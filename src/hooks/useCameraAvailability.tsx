import { Accessor, createEffect, createSignal } from "solid-js"

interface CameraInfoData {
  hasCamera: boolean
  cameraCount: number
  hasMultipleCameras: boolean
  devices: MediaDeviceInfo[]
  isLoading: boolean
}

interface CameraInfoResult {
  info: Accessor<CameraInfoData>
  refresh: () => Promise<void>
}

// Storage key for camera preference
const CAMERA_PREFERENCE_KEY = "ditto_camera_preference"

// Helper to safely read from localStorage
const getStoredPreference = (): "user" | "environment" => {
  try {
    const stored = localStorage.getItem(CAMERA_PREFERENCE_KEY)
    return stored === "user" ? "user" : "environment" // Default to back camera
  } catch {
    return "environment" // Default on error
  }
}

// Module-level signal for preferred facing mode (persists across component lifecycles)
const [preferredFacingMode, setPreferredFacingMode] = createSignal<
  "user" | "environment"
>(getStoredPreference())

// Export getters/setters for camera preference
export const getCameraPreference = () => preferredFacingMode()
export const setCameraPreference = (mode: "user" | "environment") => {
  setPreferredFacingMode(mode)
  try {
    localStorage.setItem(CAMERA_PREFERENCE_KEY, mode)
  } catch {
    // Ignore storage errors
  }
}

// Helper to find device index by facing mode preference
export const findDeviceByFacingMode = (
  devices: MediaDeviceInfo[],
  preferredMode: "user" | "environment"
): number => {
  if (devices.length === 0) return 0

  // Check device labels for common patterns
  const index = devices.findIndex((device) => {
    const label = device.label.toLowerCase()
    if (preferredMode === "environment") {
      return (
        label.includes("back") ||
        label.includes("rear") ||
        label.includes("environment")
      )
    }
    return (
      label.includes("front") ||
      label.includes("user") ||
      label.includes("facetime")
    )
  })

  // Fallback: environment cameras are typically last, user cameras first
  if (index === -1 && devices.length > 1) {
    return preferredMode === "environment" ? devices.length - 1 : 0
  }

  return index === -1 ? 0 : index
}

export function useCameraAvailability(): CameraInfoResult {
  const [info, setInfo] = createSignal<CameraInfoData>({
    hasCamera: false,
    cameraCount: 0,
    hasMultipleCameras: false,
    devices: [],
    isLoading: true,
  })

  const checkCameraAvailability = async () => {
    if (!navigator.mediaDevices?.enumerateDevices) {
      // Wrap in promise to avoid synchronous state update in createEffect
      setTimeout(() => {
        setInfo((prev) => ({
          ...prev,
          hasCamera: false,
          cameraCount: 0,
          hasMultipleCameras: false,
          devices: [],
          isLoading: false,
        }))
      }, 0)
      return
    }

    try {
      const devices = await navigator.mediaDevices.enumerateDevices()
      const videoDevices = devices.filter(
        (device) => device.kind === "videoinput"
      )
      const count = videoDevices.length

      setInfo({
        hasCamera: count > 0,
        cameraCount: count,
        hasMultipleCameras: count > 1,
        devices: videoDevices,
        isLoading: false,
      })
    } catch (error) {
      console.error("Error checking camera availability:", error)
      setInfo((prev) => ({
        ...prev,
        hasCamera: false,
        cameraCount: 0,
        hasMultipleCameras: false,
        devices: [],
        isLoading: false,
      }))
    }
  }

  // SolidJS: createEffect auto-tracks deps, use onCleanup for cleanup
  createEffect(() => {
    // Check availability after mount to avoid synchronous state updates
    const timer = setTimeout(() => {
      checkCameraAvailability()
    }, 0)

    const handleDeviceChange = () => {
      checkCameraAvailability()
    }

    navigator.mediaDevices?.addEventListener("devicechange", handleDeviceChange)

    // Cleanup function
    return () => {
      clearTimeout(timer)
      navigator.mediaDevices?.removeEventListener(
        "devicechange",
        handleDeviceChange
      )
    }
  })

  // Return the signal accessor and refresh function
  // Consumers should call info() to get current values
  return {
    info,
    refresh: checkCameraAvailability,
  }
}
