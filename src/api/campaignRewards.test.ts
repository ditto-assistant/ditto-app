import type { User } from "firebase/auth"
import { beforeEach, describe, expect, it, vi } from "vitest"
const fetch = vi.hoisted(() => vi.fn())
vi.mock("@/lib/fetchDittoAPI", () => ({ fetchDittoAPI: fetch }))
import { previewCampaignReward, redeemCampaignReward } from "./campaignRewards"

describe("recipient-bound reward API", () => {
  beforeEach(() => fetch.mockReset())
  it("pins preview and explicit redemption to the selected Firebase identity, without supplying a grant", async () => {
    const user = { uid: "approved-recipient" } as User
    await previewCampaignReward("private-token", user)
    expect(fetch).toHaveBeenLastCalledWith(
      "/api/v5/campaign-rewards/preview",
      expect.anything(),
      {
        method: "POST",
        body: { token: "private-token" },
        user,
        cache: "no-store",
      }
    )
    await redeemCampaignReward("private-token", user)
    expect(fetch).toHaveBeenLastCalledWith(
      "/api/v5/campaign-rewards/redeem",
      expect.anything(),
      {
        method: "POST",
        body: { token: "private-token" },
        user,
        cache: "no-store",
      }
    )
  })
})
