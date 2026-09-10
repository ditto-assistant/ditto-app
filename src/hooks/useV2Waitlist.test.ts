import { describe, expect, it, vi } from "vitest"
import { createRoot } from "solid-js"

const mocks = vi.hoisted(() => ({
  features: {
    isSuccess: false,
    data: undefined as { features: Record<string, boolean> } | undefined,
  },
  uid: "user-1" as string | undefined,
}))

vi.mock("@/hooks/useFeatures", () => ({
  useFeatures: () => mocks.features,
}))

// The gate latches its last authoritative answer per uid, so it needs one.
vi.mock("@/hooks/useAuth", () => ({
  useAuth: () => ({ user: () => (mocks.uid ? { uid: mocks.uid } : undefined) }),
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

  it("holds its answer through a features reset instead of unmounting the shell", () => {
    // V2AccessGate switches on this with a plain <Switch> whose "resolving"
    // arm is <AppSkeleton/>. If a mid-session reset could push it back to
    // "resolving", the whole shell — #main-content, scroll, focus, any open
    // settings panel — is thrown away and rebuilt. Regression for the
    // simulator-stability scenario
    // `settings-ditto-code-reset-preserves-draft-focus-scroll`.
    mocks.uid = "user-1"
    mocks.features.isSuccess = true
    mocks.features.data = { features: { v2: true } }

    createRoot((dispose) => {
      const access = useV2Access({ localDevBypass: false })
      expect(access()).toBe("granted")

      // resetQueries: back to pending, data cleared.
      mocks.features.isSuccess = false
      mocks.features.data = undefined
      expect(access()).toBe("granted")

      mocks.features.isSuccess = true
      mocks.features.data = { features: { v2: true } }
      expect(access()).toBe("granted")
      dispose()
    })
  })

  it("re-resolves from scratch for a different account", () => {
    mocks.uid = "user-1"
    mocks.features.isSuccess = true
    mocks.features.data = { features: { v2: true } }

    createRoot((dispose) => {
      const access = useV2Access({ localDevBypass: false })
      expect(access()).toBe("granted")

      // Signing in as someone else must not inherit the previous verdict.
      mocks.uid = "user-2"
      mocks.features.isSuccess = false
      mocks.features.data = undefined
      expect(access()).toBe("resolving")
      dispose()
    })
  })
})
