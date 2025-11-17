import { useState, useEffect } from "react"

export function useCameraAvailability(): boolean {
  const [hasCamera, setHasCamera] = useState(false)

  useEffect(() => {
    const checkCameraAvailability = async () => {
      if (!navigator.mediaDevices || !navigator.mediaDevices.enumerateDevices) {
        setHasCamera(false)
        return
      }

      try {
        const devices = await navigator.mediaDevices.enumerateDevices()
        const videoDevices = devices.filter(
          (device) => device.kind === "videoinput"
        )
        setHasCamera(videoDevices.length > 0)
      } catch (error) {
        console.error("Error checking camera availability:", error)
        setHasCamera(false)
      }
    }

    checkCameraAvailability()
  }, [])

  return hasCamera
}

