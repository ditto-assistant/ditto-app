import { afterEach, expect, it, vi } from "vitest"
import { observeAdConversion } from "./adConversion"
import { fetchDittoAPIOrThrow } from "@/lib/fetchDittoAPI"
import { isAnalyticsSuppressed } from "@/lib/analytics"

vi.mock("@/lib/fetchDittoAPI", () => ({ fetchDittoAPIOrThrow: vi.fn() }))
vi.mock("@/lib/analytics", () => ({
  isAnalyticsSuppressed: vi.fn(() => false),
}))
const restore = () => {
  vi.unstubAllEnvs()
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
  vi.clearAllMocks()
}
afterEach(restore)
function fixture() {
  vi.stubEnv("PROD", true)
  vi.stubGlobal(
    "window",
    Object.assign(new EventTarget(), {
      location: { origin: "https://app.heyditto.ai" },
    })
  )
  vi.spyOn(document, "cookie", "get").mockReturnValue("ditto_x_pending=1")
  vi.spyOn(document, "hidden", "get").mockReturnValue(false)
}
it("keeps previews, privacy signals and missing consent hints inert", () => {
  expect(observeAdConversion("test")).toBeUndefined()
  fixture()
  vi.mocked(isAnalyticsSuppressed).mockReturnValueOnce(true)
  expect(observeAdConversion("test")).toBeUndefined()
  vi.spyOn(document, "cookie", "get").mockReturnValue("")
  expect(observeAdConversion("test")).toBeUndefined()
  expect(fetchDittoAPIOrThrow).not.toHaveBeenCalled()
})
it("discards results after account switch", async () => {
  fixture()
  vi.mocked(fetchDittoAPIOrThrow).mockResolvedValue({
    campaign: "test",
    creative: "a",
    signupMs: 1,
    paid: true,
  })
  const append = vi.spyOn(document.body, "appendChild")
  const stop = observeAdConversion("owner")
  expect(fetchDittoAPIOrThrow).toHaveBeenCalledWith(
    "/api/v5/onboarding/ad-conversion",
    expect.anything(),
    { cache: "no-store", expectedUserID: "owner" }
  )
  stop?.()
  await Promise.resolve()
  expect(append).not.toHaveBeenCalled()
})
