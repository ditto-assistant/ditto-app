import { expect, it, vi } from "vitest"
import { fetchDittoAPIOrThrow } from "@/lib/fetchDittoAPI"
import {
  ONBOARDING_PROFILE_PATH,
  patchOnboardingProfile,
} from "./onboardingProfile"

vi.mock("@/lib/fetchDittoAPI", () => ({ fetchDittoAPIOrThrow: vi.fn() }))

it("keeps the account-bound landing write alive across a reload", async () => {
  const patch = { acquisition: { utm_campaign: "test", utm_content: "worlds" } }
  await patchOnboardingProfile(patch, "new-user")
  expect(fetchDittoAPIOrThrow).toHaveBeenLastCalledWith(
    ONBOARDING_PROFILE_PATH,
    expect.anything(),
    {
      method: "PATCH",
      body: patch,
      expectedUserID: "new-user",
      keepalive: true,
    }
  )
})

it("leaves ordinary profile updates on the normal transport", async () => {
  await patchOnboardingProfile({ dismissed: true }, "other")
  expect(fetchDittoAPIOrThrow).toHaveBeenLastCalledWith(
    ONBOARDING_PROFILE_PATH,
    expect.anything(),
    { method: "PATCH", body: { dismissed: true }, expectedUserID: "other" }
  )
})

it.each(["globalPrivacyControl", "doNotTrack", "opt-out"])(
  "drops campaign data at send time for %s while preserving setup",
  async (signal) => {
    const acquisition = {
      intent: "brief",
      utm_campaign: "dec26_crew",
      utm_content: "xad-16k-s2",
      referrer: "example.org",
    }
    try {
      if (signal === "opt-out") {
        window.localStorage.setItem("ditto_analytics_optout", "1")
      } else {
        vi.stubGlobal("navigator", {
          [signal]: signal === "doNotTrack" ? "1" : true,
        })
      }
      await patchOnboardingProfile({ acquisition }, "new-user")
      expect(fetchDittoAPIOrThrow).toHaveBeenLastCalledWith(
        ONBOARDING_PROFILE_PATH,
        expect.anything(),
        expect.objectContaining({
          body: { acquisition: { intent: "brief" } },
        })
      )
    } finally {
      vi.unstubAllGlobals()
      window.localStorage.removeItem("ditto_analytics_optout")
    }
  }
)
