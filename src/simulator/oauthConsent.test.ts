import { afterEach, describe, expect, it, vi } from "vitest"
import { ConsentProfileSchema } from "@/api/oauth"
import { getErrorStatus } from "@/types/errors"
import { fetchDittoAPI } from "./mockFetchDittoAPI"

afterEach(() => vi.unstubAllGlobals())

describe("offline OAuth consent profiles", () => {
  it.each([
    "https://claude.ai/.well-known/mcp-oauth-client-metadata",
    "unknown-app",
  ])("keeps the missing profile for %s off the network", async (clientId) => {
    const network = vi.fn().mockRejectedValue(new Error("Network escaped"))
    vi.stubGlobal("fetch", network)
    const result = await fetchDittoAPI(
      `/api/v5/consent-profile/${encodeURIComponent(clientId)}`,
      ConsentProfileSchema
    )
    expect(getErrorStatus(result.err)).toBe(404)
    expect(result.ok).toBeUndefined()
    expect(network).not.toHaveBeenCalled()
  })

  it("still returns the registered app profile", async () => {
    const network = vi.fn().mockRejectedValue(new Error("Network escaped"))
    vi.stubGlobal("fetch", network)
    const result = await fetchDittoAPI(
      "/api/v5/consent-profile/simulator-app",
      ConsentProfileSchema
    )
    expect(result.err).toBeUndefined()
    expect(result.ok).toMatchObject({
      appID: "simulator-app",
      enabled: true,
      rationale: { "memory:read": "Use selected memories in the app." },
    })
    expect(network).not.toHaveBeenCalled()
  })
})
