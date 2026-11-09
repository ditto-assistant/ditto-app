import { beforeEach, describe, expect, it, vi } from "vitest"
import { AuthRequiredError, ProblemDetailError } from "@/types/errors"

const fetchDittoAPI = vi.fn()
vi.mock("@/lib/fetchDittoAPI", () => ({
  fetchDittoAPI: (...args: unknown[]) => fetchDittoAPI(...args),
}))

const { fetchRegionAnswer, fetchRegionStatus, isRegionBlockedError } =
  await import("./regionStatus")

const problem = {
  type: "https://heyditto.ai/problems/region-blocked",
  title: "Region Blocked",
  detail: "Ditto is not available in your region.",
  country: "IR",
  status: 451,
  code: "region_blocked",
}

describe("fetchRegionStatus", () => {
  beforeEach(() => fetchDittoAPI.mockReset())

  it("reads the geoblock's 451 problem as blocked", async () => {
    fetchDittoAPI.mockResolvedValue({ err: new ProblemDetailError(problem) })
    await expect(fetchRegionStatus()).resolves.toEqual({
      countryCode: "IR",
      regionNotice: null,
      blocked: true,
    })
  })

  it("never blocks on any other failure", async () => {
    fetchDittoAPI.mockResolvedValue({ err: new AuthRequiredError() })
    await expect(fetchRegionStatus()).resolves.toMatchObject({
      blocked: false,
    })
  })

  it("passes a served region through", async () => {
    fetchDittoAPI.mockResolvedValue({
      ok: { countryCode: "US", regionNotice: null, blocked: false },
    })
    await expect(fetchRegionStatus()).resolves.toMatchObject({
      countryCode: "US",
      blocked: false,
    })
  })
})

describe("fetchRegionAnswer", () => {
  beforeEach(() => fetchDittoAPI.mockReset())

  it("gives no answer when the backend gave none, so it is never cached as served", async () => {
    fetchDittoAPI.mockResolvedValue({ err: new AuthRequiredError() })
    await expect(fetchRegionAnswer()).resolves.toBeNull()
  })

  it("answers blocked for the geoblock's problem", async () => {
    fetchDittoAPI.mockResolvedValue({ err: new ProblemDetailError(problem) })
    await expect(fetchRegionAnswer()).resolves.toMatchObject({ blocked: true })
  })
})

describe("isRegionBlockedError", () => {
  it("matches the problem type and the code", () => {
    expect(isRegionBlockedError(new ProblemDetailError(problem))).toBe(true)
    expect(isRegionBlockedError({ code: "region_blocked" })).toBe(true)
    expect(isRegionBlockedError(new AuthRequiredError())).toBe(false)
  })
})
