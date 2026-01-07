import { createEffect, createSignal } from "solid-js"

interface CameraInfo {
  hasCamera: boolean
  cameraCount: number
  hasMultipleCameras: boolean
  devices: MediaDeviceInfo[]
  isLoading: boolean
  refresh: () => Promise<void>
}

export function useCameraAvailability(): CameraInfo {
  const [info, setInfo] = createSignal<Omit<CameraInfo, "refresh">>({
    hasCamera: false,
    cameraCount: 0,
    hasMultipleCameras: false,
    devices: [],
    isLoading: true,
  })

  const checkCameraAvailability =
    (async () => {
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
    },
    [])

  createEffect(() => {
    // Check availability after mount to avoid synchronous state updates
    const timer = setTimeout(() => {
      checkCameraAvailability()
    }, 0)

    const handleDeviceChange = () => {
      checkCameraAvailability()
    }

    navigator.mediaDevices?.addEventListener("devicechange", handleDeviceChange)
    return () => {
      clearTimeout(timer)
      navigator.mediaDevices?.removeEventListener(
        "devicechange",
        handleDeviceChange
      )
    }
  }, [checkCameraAvailability])

  return { ...info, refresh: checkCameraAvailability }
}
