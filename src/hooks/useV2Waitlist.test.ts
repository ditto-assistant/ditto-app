import { describe, expect, it, vi } from "vitest"
import { createRoot } from "solid-js"

const mocks = vi.hoisted(() => ({
  features: {
    isSuccess: false,
    data: undefined as { features: Record<string, boolean> } | undefined,
  },
}))

vi.mock("@/hooks/useFeatures", () => ({
  useFeatures: () => mocks.features,
}))

const { shouldBypassV2Access, useV2Access } = await import("./useV2Waitlist")

describe("useV2Access", () => {
  it("stays 'resolving' while the features query is pending", () => {
    // The whole point of this hook. useFeature() would return false here, and
    // the gate would flash the waitlist at a user who actually has V2 on every
    // cold load before snapping to the app.
    mocks.features.isSuccess = false
    mocks.features.data = undefined

    createRoot((dispose) => {
      expect(useV2Access({ localDevBypass: false })()).toBe("resolving")
      dispose()
    })
  })

  it("grants access when the v2 flag resolves on", () => {
    mocks.features.isSuccess = true
    mocks.features.data = { features: { v2: true } }

    createRoot((dispose) => {
      expect(useV2Access({ localDevBypass: false })()).toBe("granted")
      dispose()
    })
  })

  it("waitlists when the flag resolves off", () => {
    mocks.features.isSuccess = true
    mocks.features.data = { features: { v2: false } }

    createRoot((dispose) => {
      expect(useV2Access({ localDevBypass: false })()).toBe("waitlisted")
      dispose()
    })
  })

  it("waitlists when the flag is absent entirely", () => {
    // A backend that has not run the migration yet omits the key. Absent must
    // mean waitlisted, never granted — the gate fails closed once resolved.
    mocks.features.isSuccess = true
    mocks.features.data = { features: {} }

    createRoot((dispose) => {
      expect(useV2Access({ localDevBypass: false })()).toBe("waitlisted")
      dispose()
    })
  })

  it("bypasses the rollout gate only for local development origins", () => {
    expect(shouldBypassV2Access(true, "localhost")).toBe(true)
    expect(shouldBypassV2Access(true, "127.0.0.1")).toBe(true)
    expect(shouldBypassV2Access(true, "[::1]")).toBe(true)
    expect(shouldBypassV2Access(false, "localhost")).toBe(false)
    expect(shouldBypassV2Access(true, "staging.heydittomobile.com")).toBe(false)
    expect(shouldBypassV2Access(true, "localhost", true)).toBe(false)
  })

  it("grants a local development session while flags are unresolved", () => {
    mocks.features.isSuccess = false
    mocks.features.data = undefined

    createRoot((dispose) => {
      expect(useV2Access({ localDevBypass: true })()).toBe("granted")
      dispose()
    })
  })
})
