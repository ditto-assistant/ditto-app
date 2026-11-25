import { cleanup, renderHook, waitFor } from "@solidjs/testing-library"
import { afterEach, describe, expect, it, vi } from "vitest"
import { useCameraAvailability } from "./useCameraAvailability"

afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
  Reflect.deleteProperty(navigator, "mediaDevices")
})

describe("useCameraAvailability", () => {
  it.each([true, false])(
    "respects the shell's camera capability when Electron is %s",
    async (desktop) => {
      vi.stubGlobal(
        "dittoDesktop",
        desktop ? { platform: "electron" } : undefined
      )
      const enumerateDevices = vi
        .fn()
        .mockResolvedValue([
          { kind: "videoinput", label: "Fixture camera", deviceId: "camera" },
        ])
      Object.defineProperty(navigator, "mediaDevices", {
        configurable: true,
        value: {
          enumerateDevices,
          addEventListener: vi.fn(),
          removeEventListener: vi.fn(),
        },
      })

      const { result } = renderHook(useCameraAvailability)
      await result.refresh()
      await waitFor(() =>
        expect(result.info()).toMatchObject({
          hasCamera: !desktop,
          isLoading: false,
        })
      )
      if (desktop) expect(enumerateDevices).not.toHaveBeenCalled()
      else expect(enumerateDevices).toHaveBeenCalled()
    }
  )
})
