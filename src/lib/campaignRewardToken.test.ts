import { beforeEach, describe, expect, it, vi } from "vitest"
import {
  clearCampaignRewardToken,
  readCampaignRewardToken,
} from "./campaignRewardToken"

describe("private campaign claim link", () => {
  beforeEach(() => {
    vi.restoreAllMocks()
    clearCampaignRewardToken()
    sessionStorage.clear()
    window.history.replaceState({}, "", "/rewards")
  })
  it("removes the token from the URL and carries it through sign-in in this tab", () => {
    const token = "ab".repeat(32)
    window.history.replaceState({}, "", `/rewards#${token}`)
    expect(readCampaignRewardToken()).toBe(token)
    expect(window.location.hash).toBe("")
    window.history.replaceState({}, "", "/login?redirect=%2Frewards")
    expect(readCampaignRewardToken()).toBe(token)
    clearCampaignRewardToken()
    expect(readCampaignRewardToken()).toBe("")
  })
  it("does not accept a token in a query parameter or a malformed fragment", () => {
    window.history.replaceState(
      {},
      "",
      `/rewards?token=${"ab".repeat(32)}#invalid`
    )
    expect(readCampaignRewardToken()).toBe("")
    expect(sessionStorage.length).toBe(0)
  })
  it("can review a fragment with session storage disabled", () => {
    const token = "cd".repeat(32)
    window.history.replaceState({}, "", `/rewards#${token}`)
    vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => {
      throw new Error("disabled")
    })
    expect(readCampaignRewardToken()).toBe(token)
    expect(window.location.hash).toBe(`#${token}`)
    expect(readCampaignRewardToken()).toBe(token)
    window.history.replaceState({}, "", "/login?redirect=%2Frewards")
    expect(readCampaignRewardToken()).toBe(token)
    window.history.replaceState({}, "", "/rewards")
    expect(readCampaignRewardToken()).toBe(token)
    clearCampaignRewardToken()
    expect(readCampaignRewardToken()).toBe("")
  })
})
