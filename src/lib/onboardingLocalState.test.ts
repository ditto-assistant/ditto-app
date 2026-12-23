import { beforeEach, describe, expect, it, vi } from "vitest"
import {
  EMPTY_ONBOARDING_PROFILE,
  type OnboardingProfile,
} from "@/api/onboardingProfile"
import {
  effectiveOnboardingProfile,
  readLocalOnboarding,
  rememberOnboardingPatch,
} from "./onboardingLocalState"

const server = (overrides: Partial<OnboardingProfile> = {}) => ({
  ...EMPTY_ONBOARDING_PROFILE,
  ...overrides,
})

describe("onboarding local mirror", () => {
  beforeEach(() => localStorage.clear())

  it("records every answer per account", () => {
    rememberOnboardingPatch("a", {
      role: "developer",
      steps: { role: "completed" },
    })
    rememberOnboardingPatch("a", { steps: { apps: "skipped" } })
    expect(readLocalOnboarding("a")).toMatchObject({
      role: "developer",
      steps: { role: "completed", apps: "skipped" },
      touched: true,
    })
    expect(readLocalOnboarding("b").touched).toBe(false)
  })

  it("keeps a finished setup finished when the server never heard about it", () => {
    rememberOnboardingPatch("a", { completed: true })
    const effective = effectiveOnboardingProfile(
      "a",
      server({ exists: true }),
      false
    )
    expect(effective.finished).toBe(true)
  })

  it("stands in for an unreachable or older backend", () => {
    rememberOnboardingPatch("a", { role: "sales", dismissed: true })
    const effective = effectiveOnboardingProfile("a", server(), true)
    expect(effective).toMatchObject({
      exists: true,
      role: "sales",
      finished: true,
    })
  })

  it("defers to the server once a resume has been recorded locally", () => {
    rememberOnboardingPatch("a", { completed: true })
    rememberOnboardingPatch("a", { completed: false, dismissed: false })
    const effective = effectiveOnboardingProfile(
      "a",
      server({ exists: true, completedAt: null }),
      false
    )
    expect(effective.finished).toBe(false)
  })

  it("treats a server-side completion as finished on a fresh browser", () => {
    const effective = effectiveOnboardingProfile(
      "a",
      server({ exists: true, completedAt: "2026-09-27T12:00:00Z" }),
      false
    )
    expect(effective.finished).toBe(true)
  })

  it("tells completed from skipped when only this browser knows", () => {
    rememberOnboardingPatch("a", { completed: true })
    const completed = effectiveOnboardingProfile(
      "a",
      server({ exists: true, completedAt: null, dismissedAt: null }),
      false
    )
    expect(completed.completedAt).toBeTruthy()
    expect(completed.dismissedAt).toBeNull()

    localStorage.clear()
    rememberOnboardingPatch("b", { dismissed: true })
    const skipped = effectiveOnboardingProfile("b", server(), true)
    expect(skipped.dismissedAt).toBeTruthy()
    expect(skipped.completedAt).toBeNull()
  })
})

it("keeps the same Google identity separate across production and preview databases", () => {
  localStorage.clear()
  try {
    vi.stubEnv("VITE_PREVIEW_GENERATION", "")
    rememberOnboardingPatch("uid", { completed: true })
    vi.stubEnv("VITE_PREVIEW_GENERATION", "aaaaaaaa")
    expect(readLocalOnboarding("uid").completed).toBe(false)
    rememberOnboardingPatch("uid", { dismissed: true })
    vi.stubEnv("VITE_PREVIEW_GENERATION", "bbbbbbbb")
    expect(readLocalOnboarding("uid").touched).toBe(false)
    vi.stubEnv("VITE_PREVIEW_GENERATION", "aaaaaaaa")
    expect(readLocalOnboarding("uid").dismissed).toBe(true)
    vi.stubEnv("VITE_PREVIEW_GENERATION", "")
    expect(readLocalOnboarding("uid").completed).toBe(true)
  } finally {
    vi.unstubAllEnvs()
    localStorage.clear()
  }
})
