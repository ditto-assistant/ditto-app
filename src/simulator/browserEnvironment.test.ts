import { afterEach, describe, expect, it, vi } from "vitest"
import { z } from "zod"
import { fetchDittoAPI } from "./mockFetchDittoAPI"

afterEach(() => vi.unstubAllGlobals())

describe("offline browser environment sync", () => {
  it.each([
    { platform: "macOS", locale: "en-US", timezone: "America/New_York" },
    { platform: "Android", locale: "en-GB", timezone: "Europe/London" },
  ])(
    "acknowledges $platform environment updates without a backend",
    async (body) => {
      const network = vi.fn().mockRejectedValue(new Error("Network escaped"))
      vi.stubGlobal("fetch", network)
      const result = await fetchDittoAPI(
        "/api/v5/desktop/egress/environment",
        z.object({ ok: z.boolean() }),
        { method: "PUT", body }
      )
      expect(result.err).toBeUndefined()
      expect(result.ok).toEqual({ ok: true })
      expect(network).not.toHaveBeenCalled()
    }
  )
})
