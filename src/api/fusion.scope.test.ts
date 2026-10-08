import { describe, expect, it, vi } from "vitest"
const mocks = vi.hoisted(() => ({ fetch: vi.fn() }))
vi.mock("@/lib/fetchDittoAPI", () => ({ fetchDittoAPIOrThrow: mocks.fetch }))
import { updateFusionSelection } from "./fusion"
describe("Fusion payer context", () => {
  it.each([undefined, "app_org-space_owner", "space?other=scope"])(
    "encodes the optional workspace scope %s",
    async (kgId) => {
      const selection = { models: ["provider/model"], enabled: true }
      mocks.fetch.mockResolvedValue(selection)
      await updateFusionSelection(selection, kgId)
      expect(mocks.fetch).toHaveBeenLastCalledWith(
        kgId
          ? `/api/v5/models/fusion?kgId=${encodeURIComponent(kgId)}`
          : "/api/v5/models/fusion",
        expect.anything(),
        { method: "PUT", body: selection }
      )
    }
  )
})
