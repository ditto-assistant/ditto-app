import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { PassportExportEstimateSchema } from "@/api/passport"
import { fetchDittoAPI } from "./mockFetchDittoAPI"

describe("simulator passport export estimate", () => {
  const network = vi.fn()

  beforeEach(() => {
    network.mockReset()
    network.mockRejectedValue(new Error("Unexpected real backend fallthrough"))
    vi.stubGlobal("fetch", network)
  })

  afterEach(() => {
    vi.unstubAllGlobals()
  })

  it.each(["", "?kg=main", "?kg=app_sim_writing"])(
    "loads a schema-valid estimate locally for scope %s",
    async (scope) => {
      const result = await fetchDittoAPI(
        `/api/v5/passport/export/estimate${scope}`,
        PassportExportEstimateSchema
      )

      expect(network).not.toHaveBeenCalled()
      expect(result.err).toBeUndefined()
      expect(result.ok).toEqual({
        memories: 33,
        subjects: 8,
        subject_links: 48,
        approx_bytes: 65536,
      })
    }
  )
})
