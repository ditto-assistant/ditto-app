import { Accessor, createSignal, onCleanup, onMount } from "solid-js"

const AUDIO_INPUT_REFRESH_INTERVAL_MS = 2_000

interface AudioInputAvailabilityResult {
  hasAudioInput: Accessor<boolean>
  refresh: () => Promise<void>
}

export function useAudioInputAvailability(): AudioInputAvailabilityResult {
  const [hasAudioInput, setHasAudioInput] = createSignal(true)

  const checkAudioInputAvailability = async () => {
    const mediaDevices = navigator.mediaDevices

    if (!mediaDevices?.enumerateDevices) {
      // Preserve the controls when this browser cannot verify device support.
      setHasAudioInput(true)
      return
    }

    try {
      const devices = await mediaDevices.enumerateDevices()
      setHasAudioInput(devices.some((device) => device.kind === "audioinput"))
    } catch {
      // Enumeration can fail independently of getUserMedia. Keep the controls
      // available so a transient capability check does not disable recording.
      setHasAudioInput(true)
    }
  }

  onMount(() => {
    void checkAudioInputAvailability()

    const mediaDevices = navigator.mediaDevices
    const handleDeviceChange = () => {
      void checkAudioInputAvailability()
    }

    mediaDevices?.addEventListener?.("devicechange", handleDeviceChange)
    // Chromium can miss devicechange when Bluetooth microphones connect or
    // disconnect. Poll as a fallback so the composer updates without a reload.
    const refreshInterval =
      typeof mediaDevices?.enumerateDevices === "function"
        ? window.setInterval(
            handleDeviceChange,
            AUDIO_INPUT_REFRESH_INTERVAL_MS
          )
        : undefined

    onCleanup(() => {
      mediaDevices?.removeEventListener?.("devicechange", handleDeviceChange)
      if (refreshInterval !== undefined) window.clearInterval(refreshInterval)
    })
  })

  return {
    hasAudioInput,
    refresh: checkAudioInputAvailability,
  }
}
