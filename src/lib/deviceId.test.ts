import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { APP_VERSION, clearStorage, getDeviceID } from "./deviceId"

describe("deviceId", () => {
  // Save original localStorage so we can restore it after mocking
  let mockStorage: Record<string, string>

  beforeEach(() => {
    mockStorage = {}

    // Mock localStorage with a simple in-memory store
    const localStorageMock = {
      getItem: vi.fn((key: string) => mockStorage[key] ?? null),
      setItem: vi.fn((key: string, value: string) => {
        mockStorage[key] = value
      }),
      removeItem: vi.fn((key: string) => {
        delete mockStorage[key]
      }),
      clear: vi.fn(() => {
        Object.keys(mockStorage).forEach((key) => delete mockStorage[key])
      }),
      get length() {
        return Object.keys(mockStorage).length
      },
      key: vi.fn((index: number) => Object.keys(mockStorage)[index] ?? null),
    }

    Object.defineProperty(globalThis, "localStorage", {
      value: localStorageMock,
      writable: true,
      configurable: true,
    })
  })

  afterEach(() => {
    vi.restoreAllMocks()
  })

  describe("getDeviceID", () => {
    it("should generate a new device ID when none exists", () => {
      const id = getDeviceID()

      expect(id).toBeTruthy()
      expect(typeof id).toBe("string")
      expect(id.length).toBeGreaterThan(0)
    })

    it("should persist device ID to localStorage", () => {
      const id = getDeviceID()

      expect(localStorage.setItem).toHaveBeenCalledWith("ditto_device_id", id)
    })

    it("should return the same ID on subsequent calls", () => {
      const id1 = getDeviceID()
      const id2 = getDeviceID()

      expect(id1).toBe(id2)
    })

    it("should return existing ID from localStorage if present", () => {
      const existingId = "existing-device-id-12345"
      mockStorage["ditto_device_id"] = existingId

      const id = getDeviceID()

      expect(id).toBe(existingId)
    })

    it("should not overwrite existing device ID in localStorage", () => {
      const existingId = "existing-device-id-12345"
      mockStorage["ditto_device_id"] = existingId

      getDeviceID()

      // setItem should NOT be called since an ID already exists
      expect(localStorage.setItem).not.toHaveBeenCalled()
    })

    it("should generate ID with timestamp-random format", () => {
      const beforeTime = Date.now()
      const id = getDeviceID()
      const afterTime = Date.now()

      // ID format: {timestamp}-{random alphanumeric string}
      const parts = id.split("-")
      expect(parts.length).toBe(2)

      const timestamp = Number(parts[0])
      expect(timestamp).toBeGreaterThanOrEqual(beforeTime)
      expect(timestamp).toBeLessThanOrEqual(afterTime)

      // Random part should be alphanumeric (base36)
      expect(parts[1]).toMatch(/^[a-z0-9]+$/)
    })

    it("should generate unique IDs for different calls (no cached ID)", () => {
      // First call generates an ID
      const id1 = getDeviceID()

      // Clear localStorage to force a new ID generation
      localStorage.clear()

      const id2 = getDeviceID()

      // While theoretically possible to collide, it's astronomically unlikely
      expect(id1).not.toBe(id2)
    })

    it("should generate random part with sufficient length", () => {
      const id = getDeviceID()
      const randomPart = id.split("-")[1]

      // Math.random().toString(36).substring(2, 15) produces up to 13 chars
      expect(randomPart.length).toBeGreaterThan(0)
      expect(randomPart.length).toBeLessThanOrEqual(13)
    })
  })

  describe("clearStorage", () => {
    it("should clear all localStorage", () => {
      // Pre-populate some data
      mockStorage["some-key"] = "some-value"
      mockStorage["another-key"] = "another-value"

      // Ensure there's a device ID
      getDeviceID()

      clearStorage()

      expect(localStorage.clear).toHaveBeenCalled()
    })

    it("should preserve device ID after clearing", () => {
      const id = getDeviceID()

      clearStorage()

      // After clear, the device ID should be re-set
      expect(localStorage.setItem).toHaveBeenCalledWith("ditto_device_id", id)
    })

    it("should keep the same device ID through clear cycles", () => {
      const id1 = getDeviceID()

      clearStorage()

      // Since clearStorage calls getDeviceID() first to capture the ID,
      // then clears, then re-sets it, the ID should persist
      const id2 = getDeviceID()

      expect(id1).toBe(id2)
    })

    it("should remove other stored data but keep device ID", () => {
      // Get device ID first
      const deviceId = getDeviceID()

      // Add other data
      mockStorage["user-preferences"] = '{"theme":"dark"}'
      mockStorage["auth-token"] = "token-123"

      clearStorage()

      // The mock clear will empty mockStorage, then setItem re-adds device ID
      // Verify clear was called and device ID was re-stored
      expect(localStorage.clear).toHaveBeenCalled()
      expect(mockStorage["ditto_device_id"]).toBe(deviceId)
    })

    it("should keep the alerts switched off on this device", () => {
      mockStorage["ditto_muted_push_categories"] = '["ditto_replies"]'
      clearStorage()
      expect(mockStorage["ditto_muted_push_categories"]).toBe(
        '["ditto_replies"]'
      )
    })

    it("should handle clearing when no device ID exists yet", () => {
      // clearStorage will call getDeviceID() which generates a new one,
      // then clear, then re-set it
      clearStorage()

      expect(localStorage.clear).toHaveBeenCalled()
      expect(localStorage.setItem).toHaveBeenCalledWith(
        "ditto_device_id",
        expect.any(String)
      )
    })

    it("should work correctly when called multiple times", () => {
      const id = getDeviceID()

      clearStorage()
      clearStorage()
      clearStorage()

      // After multiple clears, device ID should still be the same
      const finalId = getDeviceID()
      expect(finalId).toBe(id)
    })
  })

  describe("APP_VERSION", () => {
    it("should be a string", () => {
      expect(typeof APP_VERSION).toBe("string")
    })

    it("should be a valid semver format", () => {
      // Standard semver: X.Y.Z
      expect(APP_VERSION).toMatch(/^\d+\.\d+\.\d+/)
    })

    it("should not be empty", () => {
      expect(APP_VERSION.length).toBeGreaterThan(0)
    })
  })

  describe("edge cases", () => {
    it("should handle Date.now() returning different values", () => {
      const mockDate = 1700000000000
      vi.spyOn(Date, "now").mockReturnValue(mockDate)

      const id = getDeviceID()

      expect(id.startsWith(String(mockDate))).toBe(true)
    })

    it("should handle Math.random() returning 0", () => {
      vi.spyOn(Math, "random").mockReturnValue(0)

      const id = getDeviceID()

      // Math.random() = 0, toString(36) = "0", substring(2, 15) = ""
      // So ID becomes "{timestamp}-"
      expect(id).toBeTruthy()
      const parts = id.split("-")
      expect(parts[0]).toBeTruthy() // timestamp part exists
    })

    it("should handle Math.random() returning near-1 value", () => {
      vi.spyOn(Math, "random").mockReturnValue(0.9999999999999999)

      const id = getDeviceID()

      expect(id).toBeTruthy()
      expect(typeof id).toBe("string")
    })

    it("should use the localStorage key 'ditto_device_id'", () => {
      getDeviceID()

      expect(localStorage.getItem).toHaveBeenCalledWith("ditto_device_id")
    })
  })
})
