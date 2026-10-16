import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { FusionSelectionSchema } from "@/api/fusion"
import { fetchDittoAPIOrThrow } from "./mockFetchDittoAPI"

describe("simulator actor-global Fusion selection", () => {
  const network = vi.fn()
  beforeEach(() => {
    network
      .mockReset()
      .mockRejectedValue(new Error("Unexpected network request"))
    vi.stubGlobal("fetch", network)
  })
  afterEach(() => vi.unstubAllGlobals())
  it.each(["", "?kgId=app_org_owner", "?kgId=app_org%2Fowner"])(
    "handles scoped writes locally and reads the same actor selection (%s)",
    async (query) => {
      const selection = {
        models: ["openai/gpt-6-luna", "google/gemini-2.5-flash"],
        enabled: true,
      }
      expect(
        await fetchDittoAPIOrThrow(
          `/api/v5/models/fusion${query}`,
          FusionSelectionSchema,
          { method: "PUT", body: selection }
        )
      ).toEqual(selection)
      expect(
        await fetchDittoAPIOrThrow(
          "/api/v5/models/fusion",
          FusionSelectionSchema
        )
      ).toEqual(selection)
      expect(network).not.toHaveBeenCalled()
    }
  )
})
