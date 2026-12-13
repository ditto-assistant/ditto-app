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
