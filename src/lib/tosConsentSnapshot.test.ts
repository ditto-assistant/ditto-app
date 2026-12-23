import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { rememberAcceptedTOS } from "@/api/termsOfServicePolicy"
import { writeMainFeedSnapshot } from "@/lib/mainFeedSnapshot"
import { rememberOnboardingPatch } from "@/lib/onboardingLocalState"
import {
  clearAllTermsConsentSnapshots,
  clearTermsConsentSnapshot,
  hasConsentedAccountHint,
  readTermsConsentSnapshot,
  writeTermsConsentSnapshot,
} from "./tosConsentSnapshot"

const api = vi.hoisted(() => ({ base: "https://api.heyditto.ai" }))
vi.mock("@/firebaseConfig", () => ({
  getAPIBaseURL: () => api.base,
}))

beforeEach(() => {
  localStorage.clear()
  api.base = "https://api.heyditto.ai"
})

afterEach(() => {
  localStorage.clear()
  vi.restoreAllMocks()
})

describe("tosConsentSnapshot", () => {
  it("returns false for a brand-new account with nothing stored", () => {
    expect(readTermsConsentSnapshot("fresh-uid")).toBeNull()
    expect(hasConsentedAccountHint("fresh-uid")).toBe(false)
    expect(hasConsentedAccountHint("fresh-uid", "2.0")).toBe(false)
  })

  it("remembers confirmed acceptance per API base and uid, and checks TOS version", () => {
    writeTermsConsentSnapshot("alice", "consented", "2.0")
    expect(readTermsConsentSnapshot("alice")).toBe("consented")
    expect(hasConsentedAccountHint("alice")).toBe(true)
    expect(hasConsentedAccountHint("alice", "2.0")).toBe(true)
    // A newer published Terms version invalidates the stored consent hint.
    expect(readTermsConsentSnapshot("alice", "3.0")).toBe("owed")
    expect(hasConsentedAccountHint("alice", "3.0")).toBe(false)
    // Isolated per user.
    expect(hasConsentedAccountHint("bob")).toBe(false)
    // Isolated per API base.
    api.base = "https://staging-api.heyditto.ai"
    expect(hasConsentedAccountHint("alice")).toBe(false)
  })

  it("lets an authoritative owed snapshot override older local hints", () => {
    rememberAcceptedTOS("alice", "2.0")
    rememberOnboardingPatch("alice", { completed: true })
    writeMainFeedSnapshot("alice", {
      items: [
        {
          id: "turn-1",
          timestamp: new Date("2026-12-15T12:00:00Z"),
          input: [{ type: "text", content: "hi" }],
          output: [{ type: "text", content: "hello" }],
        },
      ],
      nextCursor: "",
    })
    expect(hasConsentedAccountHint("alice")).toBe(true)

    writeTermsConsentSnapshot("alice", "owed")
    expect(readTermsConsentSnapshot("alice")).toBe("owed")
    expect(hasConsentedAccountHint("alice")).toBe(false)
    expect(hasConsentedAccountHint("alice", "2.0")).toBe(false)
  })

  it("uses pre-deploy history or accepted-version hints when no snapshot exists yet", () => {
    rememberAcceptedTOS("legacy-accepted", "2.0")
    expect(hasConsentedAccountHint("legacy-accepted")).toBe(true)
    expect(hasConsentedAccountHint("legacy-accepted", "2.0")).toBe(true)
    expect(hasConsentedAccountHint("legacy-accepted", "3.0")).toBe(false)

    writeMainFeedSnapshot("legacy-feed", {
      items: [
        {
          id: "turn-1",
          timestamp: new Date("2026-12-15T12:00:00Z"),
          input: [{ type: "text", content: "hi" }],
          output: [{ type: "text", content: "hello" }],
        },
      ],
      nextCursor: "",
    })
    expect(hasConsentedAccountHint("legacy-feed")).toBe(true)
    // Unversioned feed or onboarding history must not satisfy a known Terms
    // version when no versioned acceptance exists for it.
    expect(hasConsentedAccountHint("legacy-feed", "3.0")).toBe(false)

    rememberOnboardingPatch("legacy-onboarding", { completed: true })
    expect(hasConsentedAccountHint("legacy-onboarding")).toBe(true)
    expect(hasConsentedAccountHint("legacy-onboarding", "3.0")).toBe(false)
  })

  it("clears one user across every API base without touching other users", () => {
    writeTermsConsentSnapshot("alice", "consented", "2.0")
    writeTermsConsentSnapshot("bob", "consented", "2.0")
    api.base = "https://staging-api.heyditto.ai"
    writeTermsConsentSnapshot("alice", "consented", "2.0")

    clearTermsConsentSnapshot("alice")
    expect(readTermsConsentSnapshot("alice")).toBeNull()
    api.base = "https://api.heyditto.ai"
    expect(readTermsConsentSnapshot("alice")).toBeNull()
    expect(readTermsConsentSnapshot("bob")).toBe("consented")

    clearAllTermsConsentSnapshots()
    expect(readTermsConsentSnapshot("bob")).toBeNull()
  })

  it("degrades safely when localStorage throws", () => {
    vi.spyOn(localStorage, "getItem").mockImplementation(() => {
      throw new Error("blocked")
    })
    vi.spyOn(localStorage, "setItem").mockImplementation(() => {
      throw new Error("blocked")
    })
    expect(() =>
      writeTermsConsentSnapshot("alice", "consented", "2.0")
    ).not.toThrow()
    expect(hasConsentedAccountHint("alice")).toBe(false)
  })
})
