import { flush } from "solid-js"
import { renderHook, waitFor } from "@solidjs/testing-library"
import { beforeEach, describe, expect, it, vi } from "vitest"
import {
  resetAudioInputAvailabilityForTests,
  useAudioInputAvailability,
} from "./useAudioInputAvailability"

function audioInputDevice(): MediaDeviceInfo {
  return {
    deviceId: "microphone",
    groupId: "audio",
    kind: "audioinput",
    label: "Microphone",
    toJSON: () => ({}),
  }
}

describe("useAudioInputAvailability", () => {
  let enumerateDevices: ReturnType<typeof vi.fn>
  let deviceChangeHandler: (() => void) | undefined
  let removeEventListener: ReturnType<typeof vi.fn>

  beforeEach(() => {
    resetAudioInputAvailabilityForTests()
    localStorage.clear()
    enumerateDevices = vi.fn().mockResolvedValue([])
    deviceChangeHandler = undefined
    removeEventListener = vi.fn()

    Object.defineProperty(navigator, "mediaDevices", {
      configurable: true,
      value: {
        enumerateDevices,
        addEventListener: vi.fn(
          (event: string, handler: EventListenerOrEventListenerObject) => {
            if (event === "devicechange" && typeof handler === "function") {
              deviceChangeHandler = handler as () => void
            }
          }
        ),
        removeEventListener,
      },
    })
  })

  it("reports no audio input when enumeration returns none", async () => {
    const { result } = renderHook(useAudioInputAvailability)

    await waitFor(() => expect(enumerateDevices).toHaveBeenCalledOnce())
    flush()
    expect(result.hasAudioInput()).toBe(false)
  })

  it("starts from the last answer so a mic-less machine never flashes voice controls", async () => {
    const first = renderHook(useAudioInputAvailability)
    await waitFor(() => expect(enumerateDevices).toHaveBeenCalledOnce())
    flush()
    expect(first.result.hasAudioInput()).toBe(false)
    first.cleanup()

    // A fresh page load reads the stored answer before enumeration settles.
    resetAudioInputAvailabilityForTests()
    enumerateDevices.mockReturnValue(new Promise<MediaDeviceInfo[]>(() => {}))
    const { result } = renderHook(useAudioInputAvailability)
    expect(result.hasAudioInput()).toBe(false)
  })

  it("keeps controls available until enumeration confirms no input", async () => {
    let resolveEnumeration: (devices: MediaDeviceInfo[]) => void = () => {}
    enumerateDevices.mockReturnValue(
      new Promise<MediaDeviceInfo[]>((resolve) => {
        resolveEnumeration = resolve
      })
    )

    const { result } = renderHook(useAudioInputAvailability)

    await waitFor(() => expect(enumerateDevices).toHaveBeenCalledOnce())
    flush()
    expect(result.hasAudioInput()).toBe(true)

    resolveEnumeration([])
    await waitFor(() => expect(result.hasAudioInput()).toBe(false))
  })

  it("reports an available audio input", async () => {
    enumerateDevices.mockResolvedValue([audioInputDevice()])
    const { result } = renderHook(useAudioInputAvailability)

    await waitFor(() => expect(result.hasAudioInput()).toBe(true))
  })

  it("refreshes availability when audio devices change", async () => {
    const { result } = renderHook(useAudioInputAvailability)
    await waitFor(() => expect(enumerateDevices).toHaveBeenCalledOnce())

    enumerateDevices.mockResolvedValue([audioInputDevice()])
    deviceChangeHandler?.()

    await waitFor(() => expect(result.hasAudioInput()).toBe(true))
  })

  it("polls for audio inputs when the browser misses the device change", async () => {
    vi.useFakeTimers()

    try {
      const { result } = renderHook(useAudioInputAvailability)
      await vi.waitFor(() => expect(enumerateDevices).toHaveBeenCalledOnce())

      enumerateDevices.mockResolvedValue([audioInputDevice()])
      await vi.advanceTimersByTimeAsync(2_000)

      flush()
      expect(result.hasAudioInput()).toBe(true)
    } finally {
      vi.useRealTimers()
    }
  })

  it("keeps controls available when enumeration fails", async () => {
    enumerateDevices.mockRejectedValue(new Error("enumeration failed"))
    const { result } = renderHook(useAudioInputAvailability)

    await waitFor(() => expect(result.hasAudioInput()).toBe(true))
  })
})
