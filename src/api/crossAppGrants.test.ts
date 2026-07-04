import { beforeEach, describe, expect, it, vi } from "vitest"
import {
  CrossAppGrantSchema,
  CrossAppGrantsResponseSchema,
  getCrossAppGrants,
  grantCrossApp,
  revokeCrossApp,
} from "./crossAppGrants"

const mockFetchDittoAPI = vi.fn()
vi.mock("@/lib/fetchDittoAPI", () => ({
  fetchDittoAPI: (...args: unknown[]) => mockFetchDittoAPI(...args),
}))

// ============================================================================
// Schema tests
// ============================================================================

describe("CrossAppGrantSchema", () => {
  it("parses a full specific-granter grant", () => {
    const result = CrossAppGrantSchema.parse({
      id: 7,
      granteeAppID: "app-b",
      granterAppID: "app-a",
      allowAll: false,
      scope: "memories:read:app",
      status: "active",
      grantedAt: "2026-01-01T00:00:00Z",
      revokedAt: null,
    })
    expect(result.id).toBe(7)
    expect(result.granteeAppID).toBe("app-b")
    expect(result.granterAppID).toBe("app-a")
    expect(result.allowAll).toBe(false)
    expect(result.status).toBe("active")
  })

  it("parses an allow-all grant (empty granter)", () => {
    const result = CrossAppGrantSchema.parse({
      id: 8,
      granteeAppID: "app-b",
      allowAll: true,
      status: "active",
    })
    expect(result.granterAppID).toBe("")
    expect(result.allowAll).toBe(true)
  })

  it("applies tolerant defaults for missing fields", () => {
    const result = CrossAppGrantSchema.parse({})
    expect(result.id).toBe(0)
    expect(result.granteeAppID).toBe("")
    expect(result.granterAppID).toBe("")
    expect(result.allowAll).toBe(false)
    expect(result.scope).toBe("memories:read:app")
    expect(result.status).toBe("active")
  })
})

describe("CrossAppGrantsResponseSchema", () => {
  it("defaults grants to empty array", () => {
    expect(CrossAppGrantsResponseSchema.parse({}).grants).toEqual([])
  })
})

// ============================================================================
// API functions — URL + body building
// ============================================================================

describe("cross-app grant API functions", () => {
  beforeEach(() => {
    vi.clearAllMocks()
    mockFetchDittoAPI.mockResolvedValue({ ok: {} })
  })

  it("getCrossAppGrants GETs the grants list", async () => {
    await getCrossAppGrants()
    const [url, schema] = mockFetchDittoAPI.mock.calls[0]
    expect(url).toBe("/api/v5/cross-app-grants")
    expect(schema).toBe(CrossAppGrantsResponseSchema)
  })

  it("grantCrossApp POSTs a specific granter", async () => {
    await grantCrossApp({ granteeAppID: "app-b", granterAppID: "app-a" })
    const [url, , options] = mockFetchDittoAPI.mock.calls[0]
    expect(url).toBe("/api/v5/cross-app-grants")
    expect(options.method).toBe("POST")
    expect(options.body).toEqual({
      granteeAppID: "app-b",
      granterAppID: "app-a",
    })
  })

  it("grantCrossApp omits granterAppID for allow-all", async () => {
    await grantCrossApp({ granteeAppID: "app-b", granterAppID: "" })
    const [, , options] = mockFetchDittoAPI.mock.calls[0]
    expect(options.body).toEqual({ granteeAppID: "app-b" })
  })

  it("grantCrossApp forwards an explicit scope", async () => {
    await grantCrossApp({
      granteeAppID: "app-b",
      granterAppID: "app-a",
      scope: "memories:read:app",
    })
    const [, , options] = mockFetchDittoAPI.mock.calls[0]
    expect(options.body).toEqual({
      granteeAppID: "app-b",
      granterAppID: "app-a",
      scope: "memories:read:app",
    })
  })

  it("revokeCrossApp POSTs to the revoke URL with a specific granter", async () => {
    await revokeCrossApp({ granteeAppID: "app-b", granterAppID: "app-a" })
    const [url, , options] = mockFetchDittoAPI.mock.calls[0]
    expect(url).toBe("/api/v5/cross-app-grants/revoke")
    expect(options.method).toBe("POST")
    expect(options.body).toEqual({
      granteeAppID: "app-b",
      granterAppID: "app-a",
    })
  })

  it("revokeCrossApp omits granterAppID for allow-all revoke", async () => {
    await revokeCrossApp({ granteeAppID: "app-b" })
    const [, , options] = mockFetchDittoAPI.mock.calls[0]
    expect(options.body).toEqual({ granteeAppID: "app-b" })
  })
})
