import { Accessor, createSignal, onSettled } from "solid-js"

const AUDIO_INPUT_REFRESH_INTERVAL_MS = 2_000
const AUDIO_INPUT_STORAGE_KEY = "ditto-audio-input-available"

// Start from the last answer this browser gave so a machine without a
// microphone does not flash the voice controls in and out on every load.
// Unknown still means available: never hide recording on a guess.
let lastKnownAudioInput: boolean | undefined

function initialAudioInput(): boolean {
  if (lastKnownAudioInput !== undefined) return lastKnownAudioInput
  try {
    return localStorage.getItem(AUDIO_INPUT_STORAGE_KEY) !== "false"
  } catch {
    return true
  }
}

export function resetAudioInputAvailabilityForTests() {
  lastKnownAudioInput = undefined
}

function rememberAudioInput(available: boolean) {
  if (lastKnownAudioInput === available) return
  lastKnownAudioInput = available
  try {
    localStorage.setItem(AUDIO_INPUT_STORAGE_KEY, String(available))
  } catch {
    // Storage can be unavailable (private mode); the in-memory answer remains.
  }
}

interface AudioInputAvailabilityResult {
  hasAudioInput: Accessor<boolean>
  refresh: () => Promise<void>
}

export function useAudioInputAvailability(): AudioInputAvailabilityResult {
  const [hasAudioInput, setAvailability] = createSignal(initialAudioInput())
  const setHasAudioInput = (available: boolean) => {
    rememberAudioInput(available)
    setAvailability(available)
  }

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

  onSettled(() => {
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

    return () => {
      mediaDevices?.removeEventListener?.("devicechange", handleDeviceChange)
      if (refreshInterval !== undefined) window.clearInterval(refreshInterval)
    }
  })

  return {
    hasAudioInput,
    refresh: checkAudioInputAvailability,
  }
}
