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
