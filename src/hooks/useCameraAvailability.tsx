import { useState, useEffect, useMemo } from "react"

interface CameraInfo {
  hasCamera: boolean
  cameraCount: number
  hasMultipleCameras: boolean
  devices: MediaDeviceInfo[]
  isLoading: boolean
}

export function useCameraAvailability(): CameraInfo {
  const [cameraInfo, setCameraInfo] = useState<CameraInfo>({
    hasCamera: false,
    cameraCount: 0,
    hasMultipleCameras: false,
    devices: [],
    isLoading: true,
  })

  useEffect(() => {
    const checkCameraAvailability = async () => {
      if (!navigator.mediaDevices || !navigator.mediaDevices.enumerateDevices) {
        setCameraInfo({
          hasCamera: false,
          cameraCount: 0,
          hasMultipleCameras: false,
          devices: [],
          isLoading: false,
        })
        return
      }

      try {
        // Request permissions first to get full device labels (on some browsers)
        try {
          await navigator.mediaDevices.getUserMedia({ video: true })
        } catch {
          // Permission denied or other error - still try to enumerate
        }

        const devices = await navigator.mediaDevices.enumerateDevices()
        const videoDevices = devices.filter(
          (device) => device.kind === "videoinput"
        )
        const count = videoDevices.length

        setCameraInfo({
          hasCamera: count > 0,
          cameraCount: count,
          hasMultipleCameras: count > 1,
          devices: videoDevices,
          isLoading: false,
        })
      } catch (error) {
        console.error("Error checking camera availability:", error)
        setCameraInfo({
          hasCamera: false,
          cameraCount: 0,
          hasMultipleCameras: false,
          devices: [],
          isLoading: false,
        })
      }
    }

    checkCameraAvailability()
  }, [])

  return cameraInfo
}
