import { useState, useEffect, useCallback } from "react"

interface CameraInfo {
  hasCamera: boolean
  cameraCount: number
  hasMultipleCameras: boolean
  devices: MediaDeviceInfo[]
  isLoading: boolean
  refresh: () => Promise<void>
}

export function useCameraAvailability(): CameraInfo {
  const [info, setInfo] = useState<Omit<CameraInfo, "refresh">>({
    hasCamera: false,
    cameraCount: 0,
    hasMultipleCameras: false,
    devices: [],
    isLoading: true,
  })

  const checkCameraAvailability = useCallback(async () => {
    if (!navigator.mediaDevices?.enumerateDevices) {
      setInfo((prev) => ({
        ...prev,
        hasCamera: false,
        cameraCount: 0,
        hasMultipleCameras: false,
        devices: [],
        isLoading: false,
      }))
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
  }, [])

  useEffect(() => {
    checkCameraAvailability()

    const handleDeviceChange = () => {
      checkCameraAvailability()
    }

    navigator.mediaDevices?.addEventListener("devicechange", handleDeviceChange)
    return () => {
      navigator.mediaDevices?.removeEventListener(
        "devicechange",
        handleDeviceChange
      )
    }
  }, [checkCameraAvailability])

  return { ...info, refresh: checkCameraAvailability }
}
