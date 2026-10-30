import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

const native = vi.hoisted(() => ({
  isNative: false,
  pluginAvailable: true,
  // Set to make every bridge call reject. The rejected promise is built here,
  // not by a spy: vitest attaches handlers to promises a `vi.fn` returns (for
  // `settledResults`), so a spy's rejection could never go unhandled.
  rejectWith: null as Error | null,
  impact: vi.fn(async (_options: { style: string }) => {}),
  selectionStart: vi.fn(async () => {}),
  selectionChanged: vi.fn(async () => {}),
  selectionEnd: vi.fn(async () => {}),
}))

vi.mock("@capacitor/core", () => ({
  Capacitor: {
    isNativePlatform: () => native.isNative,
    isPluginAvailable: (name: string) =>
      name === "Haptics" && native.pluginAvailable,
  },
}))

vi.mock("@capacitor/haptics", () => {
  const bridge = (spy: () => unknown) => {
    spy()
    return native.rejectWith
      ? Promise.reject(native.rejectWith)
      : Promise.resolve()
  }
  return {
    ImpactStyle: { Heavy: "HEAVY", Medium: "MEDIUM", Light: "LIGHT" },
    Haptics: {
      impact: (options: { style: string }) =>
        bridge(() => native.impact(options)),
      selectionStart: () => bridge(native.selectionStart),
      selectionChanged: () => bridge(native.selectionChanged),
      selectionEnd: () => bridge(native.selectionEnd),
    },
  }
})

import {
  HapticPattern,
  hapticsAvailable,
  triggerGestureHaptic,
  triggerHaptic,
  VibrationPatterns,
} from "./haptics"

// ============================================================================
// Tests for haptics.ts
// ============================================================================

describe("haptics", () => {
  // --------------------------------------------------------------------------
  // HapticPattern enum
  // --------------------------------------------------------------------------

  describe("HapticPattern enum", () => {
    it("should define Light as 10ms", () => {
      expect(HapticPattern.Light).toBe(10)
    })

    it("should define Medium as 15ms", () => {
      expect(HapticPattern.Medium).toBe(15)
    })

    it("should define Heavy as 20ms", () => {
      expect(HapticPattern.Heavy).toBe(20)
    })

    it("should define Success as 25ms", () => {
      expect(HapticPattern.Success).toBe(25)
    })

    it("should define Error as 30ms", () => {
      expect(HapticPattern.Error).toBe(30)
    })

    it("should define Warning as 35ms", () => {
      expect(HapticPattern.Warning).toBe(35)
    })

    it("should have exactly 6 patterns", () => {
      // Numeric enums have both forward and reverse mappings,
      // so filter to only string keys
      const keys = Object.keys(HapticPattern).filter((k) =>
        Number.isNaN(Number(k))
      )
      expect(keys).toHaveLength(6)
    })

    it("should have all values in ascending order of intensity", () => {
      expect(HapticPattern.Light).toBeLessThan(HapticPattern.Medium)
      expect(HapticPattern.Medium).toBeLessThan(HapticPattern.Heavy)
      expect(HapticPattern.Heavy).toBeLessThan(HapticPattern.Success)
      expect(HapticPattern.Success).toBeLessThan(HapticPattern.Error)
      expect(HapticPattern.Error).toBeLessThan(HapticPattern.Warning)
    })

    it("should support reverse mapping from value to name", () => {
      expect(HapticPattern[10]).toBe("Light")
      expect(HapticPattern[15]).toBe("Medium")
      expect(HapticPattern[20]).toBe("Heavy")
      expect(HapticPattern[25]).toBe("Success")
      expect(HapticPattern[30]).toBe("Error")
      expect(HapticPattern[35]).toBe("Warning")
    })
  })

  // --------------------------------------------------------------------------
  // VibrationPatterns
  // --------------------------------------------------------------------------

  describe("VibrationPatterns", () => {
    it("should define Success as a double-pulse pattern", () => {
      expect(VibrationPatterns.Success).toEqual([10, 20])
    })

    it("should define Error as a triple-pulse pattern", () => {
      expect(VibrationPatterns.Error).toEqual([20, 30, 40])
    })

    it("should define Warning pattern", () => {
      expect(VibrationPatterns.Warning).toEqual([15, 50, 15])
    })

    it("should define Complete as a four-element pattern", () => {
      expect(VibrationPatterns.Complete).toEqual([10, 20, 10, 20])
    })

    it("should define Notification pattern", () => {
      expect(VibrationPatterns.Notification).toEqual([5, 30, 10])
    })

    it("should have exactly 5 patterns", () => {
      expect(Object.keys(VibrationPatterns)).toHaveLength(5)
    })

    it("should only contain arrays of positive numbers", () => {
      for (const [, pattern] of Object.entries(VibrationPatterns)) {
        expect(Array.isArray(pattern)).toBe(true)
        for (const value of pattern) {
          expect(typeof value).toBe("number")
          expect(value).toBeGreaterThan(0)
        }
      }
    })

    it("should have named keys matching expected pattern names", () => {
      const keys = Object.keys(VibrationPatterns)
      expect(keys).toContain("Success")
      expect(keys).toContain("Error")
      expect(keys).toContain("Warning")
      expect(keys).toContain("Complete")
      expect(keys).toContain("Notification")
    })
  })

  // --------------------------------------------------------------------------
  // triggerHaptic()
  // --------------------------------------------------------------------------

  describe("triggerHaptic", () => {
    let vibrateMock: ReturnType<typeof vi.fn>

    beforeEach(() => {
      vibrateMock = vi.fn(() => true)
      Object.defineProperty(navigator, "vibrate", {
        value: vibrateMock,
        writable: true,
        configurable: true,
      })
    })

    afterEach(() => {
      vi.restoreAllMocks()
    })

    describe("with HapticPattern enum values", () => {
      it("should call navigator.vibrate with Light pattern", () => {
        triggerHaptic(HapticPattern.Light)
        expect(vibrateMock).toHaveBeenCalledOnce()
        expect(vibrateMock).toHaveBeenCalledWith(10)
      })

      it("should call navigator.vibrate with Medium pattern", () => {
        triggerHaptic(HapticPattern.Medium)
        expect(vibrateMock).toHaveBeenCalledWith(15)
      })

      it("should call navigator.vibrate with Heavy pattern", () => {
        triggerHaptic(HapticPattern.Heavy)
        expect(vibrateMock).toHaveBeenCalledWith(20)
      })

      it("should call navigator.vibrate with Success pattern", () => {
        triggerHaptic(HapticPattern.Success)
        expect(vibrateMock).toHaveBeenCalledWith(25)
      })

      it("should call navigator.vibrate with Error pattern", () => {
        triggerHaptic(HapticPattern.Error)
        expect(vibrateMock).toHaveBeenCalledWith(30)
      })

      it("should call navigator.vibrate with Warning pattern", () => {
        triggerHaptic(HapticPattern.Warning)
        expect(vibrateMock).toHaveBeenCalledWith(35)
      })
    })

    describe("with numeric duration", () => {
      it("should call navigator.vibrate with a custom number", () => {
        triggerHaptic(50)
        expect(vibrateMock).toHaveBeenCalledWith(50)
      })

      it("should call navigator.vibrate with 0", () => {
        triggerHaptic(0)
        expect(vibrateMock).toHaveBeenCalledWith(0)
      })

      it("should call navigator.vibrate with a large duration", () => {
        triggerHaptic(1000)
        expect(vibrateMock).toHaveBeenCalledWith(1000)
      })
    })

    describe("with array pattern", () => {
      it("should call navigator.vibrate with a custom array pattern", () => {
        const pattern = [100, 50, 100]
        triggerHaptic(pattern)
        expect(vibrateMock).toHaveBeenCalledWith(pattern)
      })

      it("should call navigator.vibrate with VibrationPatterns.Success", () => {
        triggerHaptic(VibrationPatterns.Success)
        expect(vibrateMock).toHaveBeenCalledWith([10, 20])
      })

      it("should call navigator.vibrate with VibrationPatterns.Error", () => {
        triggerHaptic(VibrationPatterns.Error)
        expect(vibrateMock).toHaveBeenCalledWith([20, 30, 40])
      })

      it("should call navigator.vibrate with VibrationPatterns.Warning", () => {
        triggerHaptic(VibrationPatterns.Warning)
        expect(vibrateMock).toHaveBeenCalledWith([15, 50, 15])
      })

      it("should call navigator.vibrate with VibrationPatterns.Complete", () => {
        triggerHaptic(VibrationPatterns.Complete)
        expect(vibrateMock).toHaveBeenCalledWith([10, 20, 10, 20])
      })

      it("should call navigator.vibrate with VibrationPatterns.Notification", () => {
        triggerHaptic(VibrationPatterns.Notification)
        expect(vibrateMock).toHaveBeenCalledWith([5, 30, 10])
      })

      it("should call navigator.vibrate with an empty array", () => {
        triggerHaptic([])
        expect(vibrateMock).toHaveBeenCalledWith([])
      })

      it("should call navigator.vibrate with a single-element array", () => {
        triggerHaptic([42])
        expect(vibrateMock).toHaveBeenCalledWith([42])
      })
    })

    describe("when navigator.vibrate is not available", () => {
      it("should not throw when navigator.vibrate is undefined", () => {
        Object.defineProperty(navigator, "vibrate", {
          value: undefined,
          writable: true,
          configurable: true,
        })

        expect(() => triggerHaptic(HapticPattern.Light)).not.toThrow()
      })

      it("should not throw when navigator.vibrate is null", () => {
        Object.defineProperty(navigator, "vibrate", {
          value: null,
          writable: true,
          configurable: true,
        })

        expect(() => triggerHaptic(HapticPattern.Medium)).not.toThrow()
      })

      it("should not call vibrate when it does not exist", () => {
        Object.defineProperty(navigator, "vibrate", {
          value: undefined,
          writable: true,
          configurable: true,
        })

        triggerHaptic(HapticPattern.Heavy)
        expect(vibrateMock).not.toHaveBeenCalled()
      })
    })

    describe("when navigator is undefined", () => {
      it("should not throw when navigator is undefined", () => {
        const originalNavigator = globalThis.navigator
        Object.defineProperty(globalThis, "navigator", {
          value: undefined,
          writable: true,
          configurable: true,
        })

        expect(() => triggerHaptic(HapticPattern.Light)).not.toThrow()

        Object.defineProperty(globalThis, "navigator", {
          value: originalNavigator,
          writable: true,
          configurable: true,
        })
      })
    })

    describe("call behavior", () => {
      it("should call navigator.vibrate exactly once per invocation", () => {
        triggerHaptic(HapticPattern.Light)
        triggerHaptic(HapticPattern.Medium)
        triggerHaptic(HapticPattern.Heavy)
        expect(vibrateMock).toHaveBeenCalledTimes(3)
      })

      it("should pass the pattern argument directly to navigator.vibrate", () => {
        const customPattern = [10, 20, 30, 40, 50]
        triggerHaptic(customPattern)
        expect(vibrateMock.mock.calls[0]?.[0]).toBe(customPattern)
      })
    })
  })

  // --------------------------------------------------------------------------
  // Gesture feedback + the native bridge
  // --------------------------------------------------------------------------

  describe("triggerGestureHaptic", () => {
    let vibrateMock: ReturnType<typeof vi.fn>

    const setNative = (isNative: boolean, pluginAvailable = true) => {
      native.isNative = isNative
      native.pluginAvailable = pluginAvailable
    }

    beforeEach(() => {
      vibrateMock = vi.fn(() => true)
      Object.defineProperty(navigator, "vibrate", {
        value: vibrateMock,
        writable: true,
        configurable: true,
      })
      setNative(false)
      native.impact.mockReset().mockResolvedValue(undefined)
      native.selectionStart.mockReset().mockResolvedValue(undefined)
      native.selectionChanged.mockReset().mockResolvedValue(undefined)
      native.selectionEnd.mockReset().mockResolvedValue(undefined)
    })

    afterEach(() => {
      setNative(false)
      native.rejectWith = null
    })

    it("uses the web vibration pattern when there is no native engine", () => {
      expect(triggerGestureHaptic("menu-open")).toBe(true)
      expect(vibrateMock).toHaveBeenCalledWith(HapticPattern.Medium)
      expect(native.impact).not.toHaveBeenCalled()
    })

    it("distinguishes a reaction from a menu", () => {
      triggerGestureHaptic("reaction-added")
      expect(vibrateMock).toHaveBeenCalledWith(HapticPattern.Light)
    })

    /**
     * The iOS case. There is no `navigator.vibrate` inside the WKWebView the
     * Capacitor shell runs in, so a web-only implementation is silent on the
     * platform whose haptics people actually notice.
     */
    it("prefers the native engine and does not also vibrate", () => {
      setNative(true)

      expect(triggerGestureHaptic("menu-open")).toBe(true)
      expect(native.impact).toHaveBeenCalledWith({ style: "MEDIUM" })

      expect(triggerGestureHaptic("reaction-added")).toBe(true)
      expect(native.impact).toHaveBeenLastCalledWith({ style: "LIGHT" })

      expect(vibrateMock).not.toHaveBeenCalled()
    })

    /**
     * Both native implementations ignore `selectionChanged()` until
     * `selectionStart()` has run: iOS has no feedback generator yet and
     * Android checks a started flag. A bare `selectionChanged()` therefore
     * reported true and played nothing on every device.
     */
    it.each(["selection", "reaction-removed"] as const)(
      "plays %s as a full start/changed/end selection tick",
      (gesture) => {
        setNative(true)
        expect(triggerGestureHaptic(gesture)).toBe(true)

        const start = native.selectionStart.mock.invocationCallOrder[0]
        const changed = native.selectionChanged.mock.invocationCallOrder[0]
        const end = native.selectionEnd.mock.invocationCallOrder[0]
        expect(start).toBeLessThan(changed ?? 0)
        expect(changed).toBeLessThan(end ?? 0)
        expect(vibrateMock).not.toHaveBeenCalled()
      }
    )

    it("falls back to the web pattern when the native plugin is absent", () => {
      // A native shell built before @capacitor/haptics was synced into it.
      setNative(true, false)
      triggerGestureHaptic("menu-open")
      expect(native.impact).not.toHaveBeenCalled()
      expect(vibrateMock).toHaveBeenCalledWith(HapticPattern.Medium)
    })

    it("stays silent, and does not throw, where nothing is available", () => {
      Object.defineProperty(navigator, "vibrate", {
        value: undefined,
        writable: true,
        configurable: true,
      })
      expect(() => triggerGestureHaptic("selection")).not.toThrow()
      expect(triggerGestureHaptic("selection")).toBe(false)
    })

    /**
     * `vibrate()` returns false when the request is REFUSED — no motor, or
     * the sticky-user-activation rule on a page the user has not interacted
     * with yet. This function is documented as reporting whether anything
     * actually played, so swallowing that refusal made the very instrument
     * added to keep haptics claims honest answer a confident true on a device
     * that stayed silent.
     */
    it("reports false when the browser refuses to vibrate", () => {
      vibrateMock.mockReturnValue(false)
      expect(triggerGestureHaptic("reaction-added")).toBe(false)
      expect(vibrateMock).toHaveBeenCalledWith(HapticPattern.Light)
    })

    it("survives a native bridge that throws", () => {
      setNative(true)
      native.impact.mockImplementation(() => {
        throw new Error("no taptic engine")
      })
      expect(() => triggerGestureHaptic("menu-open")).not.toThrow()
      // It still reports honestly that nothing played natively, and the web
      // channel takes over.
      expect(vibrateMock).toHaveBeenCalledWith(HapticPattern.Medium)
    })

    it("does not leak an unhandled rejection from the native bridge", async () => {
      setNative(true)
      const unhandled = vi.fn()
      process.on("unhandledRejection", unhandled)
      native.rejectWith = new Error("plugin refused")

      triggerGestureHaptic("menu-open")
      triggerGestureHaptic("selection")
      await new Promise((resolve) => setTimeout(resolve, 0))

      process.off("unhandledRejection", unhandled)
      expect(unhandled).not.toHaveBeenCalled()
    })
  })

  describe("hapticsAvailable", () => {
    afterEach(() => {
      native.isNative = false
      native.pluginAvailable = true
    })

    it("is true inside a native shell with the plugin, even with no vibrate", () => {
      native.isNative = true
      Object.defineProperty(navigator, "vibrate", {
        value: undefined,
        writable: true,
        configurable: true,
      })
      expect(hapticsAvailable()).toBe(true)
    })

    it("is true when the browser can vibrate", () => {
      Object.defineProperty(navigator, "vibrate", {
        value: vi.fn(),
        writable: true,
        configurable: true,
      })
      expect(hapticsAvailable()).toBe(true)
    })

    it("is false on a device with no haptic channel at all", () => {
      Object.defineProperty(navigator, "vibrate", {
        value: undefined,
        writable: true,
        configurable: true,
      })
      expect(hapticsAvailable()).toBe(false)
    })
  })
})
