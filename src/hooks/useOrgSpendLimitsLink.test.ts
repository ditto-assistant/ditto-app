import { createRoot } from "solid-js"
import { afterEach, describe, expect, it, vi } from "vitest"
import { useOrgSpendLimitsLink } from "./useOrgSpendLimitsLink"

const mocks = vi.hoisted(() => ({ native: false, us: false }))
vi.mock("@/lib/platform", () => ({ isNativePlatform: () => mocks.native }))
vi.mock("@/hooks/useAppStorefront", () => ({
  useAppStorefront: () => ({ isUSAppStorefront: () => mocks.us }),
}))

describe("useOrgSpendLimitsLink", () => {
  afterEach(() => {
    mocks.native = false
    mocks.us = false
  })

  it.each([
    { name: "web and desktop", native: false, us: false, want: true },
    { name: "US App Store", native: true, us: true, want: true },
    {
      name: "Android and other storefronts",
      native: true,
      us: false,
      want: false,
    },
  ])("$name: $want", ({ native, us, want }) => {
    mocks.native = native
    mocks.us = us
    createRoot((dispose) => {
      expect(useOrgSpendLimitsLink()()).toBe(want)
      dispose()
    })
  })
})
