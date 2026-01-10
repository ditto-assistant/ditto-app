import { Accessor, createEffect, createSignal } from "solid-js"

// Camera type classification
export type CameraType =
  | "front"
  | "back-wide"
  | "back-ultrawide"
  | "back-telephoto"
  | "back-unknown"

export interface CategorizedCamera {
  device: MediaDeviceInfo
  type: CameraType
  displayName: string // "Wide", "Ultra Wide", "Telephoto", "Selfie"
  zoomLabel: string // "0.5x", "1x", "2x", "3x"
}

export interface CategorizedCameras {
  frontCameras: CategorizedCamera[]
  backCameras: CategorizedCamera[]
}

interface CameraInfoData {
  hasCamera: boolean
  cameraCount: number
  hasMultipleCameras: boolean
  devices: MediaDeviceInfo[]
  categorized: CategorizedCameras
  isLoading: boolean
}

interface CameraInfoResult {
  info: Accessor<CameraInfoData>
  refresh: () => Promise<void>
}

// Storage keys for camera preferences
const CAMERA_GROUP_KEY = "ditto_camera_group"
const CAMERA_BACK_LENS_KEY = "ditto_camera_back_lens"
// Legacy key for backwards compatibility
const CAMERA_PREFERENCE_KEY = "ditto_camera_preference"

// Helper to safely read from localStorage
const getStoredCameraGroup = (): "front" | "back" => {
  try {
    const stored = localStorage.getItem(CAMERA_GROUP_KEY)
    if (stored === "front" || stored === "back") return stored
    // Migrate from legacy preference
    const legacy = localStorage.getItem(CAMERA_PREFERENCE_KEY)
    return legacy === "user" ? "front" : "back"
  } catch {
    return "back" // Default to back camera
  }
}

const getStoredBackLens = (): CameraType => {
  try {
    const stored = localStorage.getItem(CAMERA_BACK_LENS_KEY)
    if (
      stored === "back-wide" ||
      stored === "back-ultrawide" ||
      stored === "back-telephoto"
    ) {
      return stored
    }
    return "back-wide" // Default to wide lens
  } catch {
    return "back-wide"
  }
}

// Module-level signals for preferences (persist across component lifecycles)
const [cameraGroup, setCameraGroupSignal] = createSignal<"front" | "back">(
  getStoredCameraGroup()
)
const [preferredBackLens, setPreferredBackLensSignal] =
  createSignal<CameraType>(getStoredBackLens())

// Export getters/setters for camera preferences
export const getCameraGroup = () => cameraGroup()
export const setCameraGroup = (group: "front" | "back") => {
  setCameraGroupSignal(group)
  try {
    localStorage.setItem(CAMERA_GROUP_KEY, group)
  } catch {
    // Ignore storage errors
  }
}

export const getPreferredBackLens = () => preferredBackLens()
export const setPreferredBackLens = (lens: CameraType) => {
  setPreferredBackLensSignal(lens)
  try {
    localStorage.setItem(CAMERA_BACK_LENS_KEY, lens)
  } catch {
    // Ignore storage errors
  }
}

// Legacy exports for backwards compatibility
export const getCameraPreference = (): "user" | "environment" => {
  return getCameraGroup() === "front" ? "user" : "environment"
}
export const setCameraPreference = (mode: "user" | "environment") => {
  setCameraGroup(mode === "user" ? "front" : "back")
}

/**
 * Categorize a camera device based on its label
 */
function categorizeCamera(device: MediaDeviceInfo): CategorizedCamera {
  const label = device.label.toLowerCase()

  // Check for front camera patterns
  if (
    label.includes("front") ||
    label.includes("user") ||
    label.includes("facetime") ||
    label.includes("selfie")
  ) {
    return {
      device,
      type: "front",
      displayName: "Selfie",
      zoomLabel: "",
    }
  }

  // Check for ultra-wide patterns (must check before "wide")
  if (
    label.includes("ultra wide") ||
    label.includes("ultra-wide") ||
    label.includes("ultrawide") ||
    label.includes("0.5")
  ) {
    return {
      device,
      type: "back-ultrawide",
      displayName: "Ultra Wide",
      zoomLabel: "0.5x",
    }
  }

  // Check for telephoto patterns
  if (
    label.includes("telephoto") ||
    label.includes("tele") ||
    label.includes("zoom") ||
    label.includes("2x") ||
    label.includes("3x")
  ) {
    return {
      device,
      type: "back-telephoto",
      displayName: "Telephoto",
      zoomLabel: "2x", // Could be 2x or 3x depending on device
    }
  }

  // Check for back camera patterns (standard wide lens)
  if (
    label.includes("back") ||
    label.includes("rear") ||
    label.includes("environment") ||
    label.includes("wide")
  ) {
    return {
      device,
      type: "back-wide",
      displayName: "Wide",
      zoomLabel: "1x",
    }
  }

  // Unknown camera - try to guess based on position in array
  // This is a fallback when labels aren't available (before permissions granted)
  return {
    device,
    type: "back-unknown",
    displayName: "Camera",
    zoomLabel: "",
  }
}

/**
 * Categorize all cameras into front and back groups
 */
export function categorizeCameras(
  devices: MediaDeviceInfo[]
): CategorizedCameras {
  const frontCameras: CategorizedCamera[] = []
  const backCameras: CategorizedCamera[] = []

  // First pass: categorize by label
  for (const device of devices) {
    const categorized = categorizeCamera(device)
    if (categorized.type === "front") {
      frontCameras.push(categorized)
    } else {
      backCameras.push(categorized)
    }
  }

  // If we couldn't categorize any cameras and have multiple devices,
  // assume first is front, rest are back (common pattern)
  if (
    frontCameras.length === 0 &&
    backCameras.length === 0 &&
    devices.length > 0
  ) {
    if (devices.length === 1) {
      // Single camera - assume back
      backCameras.push({
        device: devices[0],
        type: "back-wide",
        displayName: "Camera",
        zoomLabel: "1x",
      })
    } else {
      // Multiple cameras - first is front, rest are back
      frontCameras.push({
        device: devices[0],
        type: "front",
        displayName: "Selfie",
        zoomLabel: "",
      })
      for (let i = 1; i < devices.length; i++) {
        backCameras.push({
          device: devices[i],
          type: "back-unknown",
          displayName: `Camera ${i}`,
          zoomLabel: `${i}x`,
        })
      }
    }
  }

  // Sort back cameras: ultra-wide (0.5x), wide (1x), telephoto (2x+)
  const typeOrder: Record<CameraType, number> = {
    "back-ultrawide": 0,
    "back-wide": 1,
    "back-telephoto": 2,
    "back-unknown": 3,
    front: 4,
  }
  backCameras.sort((a, b) => typeOrder[a.type] - typeOrder[b.type])

  return { frontCameras, backCameras }
}

// Helper to find device index by facing mode preference (legacy)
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
    categorized: { frontCameras: [], backCameras: [] },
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
          categorized: { frontCameras: [], backCameras: [] },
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
      const categorized = categorizeCameras(videoDevices)

      setInfo({
        hasCamera: count > 0,
        cameraCount: count,
        hasMultipleCameras: count > 1,
        devices: videoDevices,
        categorized,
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
        categorized: { frontCameras: [], backCameras: [] },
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
