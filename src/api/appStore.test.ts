import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import {
  acceptTryout,
  AppResponseSchema,
  deleteApp,
  StoreAppsResponseSchema,
  updateApp,
} from "./appStore"

const mockFetchDittoAPI = vi.fn()
vi.mock("@/lib/fetchDittoAPI", () => ({
  fetchDittoAPI: (...args: unknown[]) => mockFetchDittoAPI(...args),
}))

// ============================================================================
// Schema tests
// ============================================================================

describe("AppResponseSchema", () => {
  it("parses a full app response", () => {
    const result = AppResponseSchema.parse({
      appID: "app-1",
      name: "My App",
      enabled: true,
      createdAt: "2026-01-01T00:00:00Z",
    })
    expect(result.appID).toBe("app-1")
    expect(result.name).toBe("My App")
    expect(result.enabled).toBe(true)
    expect(result.createdAt).toBe("2026-01-01T00:00:00Z")
  })

  it("applies tolerant defaults for missing fields", () => {
    const result = AppResponseSchema.parse({})
    expect(result.appID).toBe("")
    expect(result.name).toBe("")
    expect(result.enabled).toBe(false)
    expect(result.createdAt).toBe("")
  })

  it("defaults enabled to false", () => {
    const result = AppResponseSchema.parse({ appID: "a", name: "n" })
    expect(result.enabled).toBe(false)
  })
})

describe("StoreAppsResponseSchema", () => {
  it("normalizes a null app catalog to an empty list", () => {
    const result = StoreAppsResponseSchema.parse({ apps: null })

    expect(result.apps).toEqual([])
  })
})

// ============================================================================
// API functions — per-app URL building
// ============================================================================

describe("apps API functions", () => {
  beforeEach(() => {
    vi.clearAllMocks()
  })
  afterEach(() => {
    vi.restoreAllMocks()
  })

  it("updateApp PATCHes encoded appId with updates", async () => {
    mockFetchDittoAPI.mockResolvedValue({ ok: {} })
    await updateApp("app id/1", { name: "X", enabled: true })
    const [url, , options] = mockFetchDittoAPI.mock.calls[0]
    expect(url).toBe("/api/v5/admin/apps/app%20id%2F1")
    expect(options).toEqual({
      method: "PATCH",
      body: { name: "X", enabled: true },
    })
  })

  it("updateApp can archive", async () => {
    mockFetchDittoAPI.mockResolvedValue({ ok: {} })
    await updateApp("a1", { archived: true })
    const [, , options] = mockFetchDittoAPI.mock.calls[0]
    expect(options).toEqual({ method: "PATCH", body: { archived: true } })
  })

  it("deleteApp DELETEs the encoded appId", async () => {
    mockFetchDittoAPI.mockResolvedValue({ ok: { ok: true } })
    await deleteApp("app id/1")
    const [url, , options] = mockFetchDittoAPI.mock.calls[0]
    expect(url).toBe("/api/v5/admin/apps/app%20id%2F1")
    expect(options).toEqual({ method: "DELETE" })
  })
})

describe("tryout acceptance API", () => {
  beforeEach(() => {
    vi.clearAllMocks()
    mockFetchDittoAPI.mockResolvedValue({ ok: {} })
  })

  it("acceptTryout POSTs the encoded token with selected scopes", async () => {
    await acceptTryout("t ok/1", ["memories:read:app"])
    const [url, , options] = mockFetchDittoAPI.mock.calls[0]
    expect(url).toBe("/api/v5/tryout/t%20ok%2F1/accept")
    expect(options.method).toBe("POST")
    expect(options.body).toEqual({ selectedScopes: ["memories:read:app"] })
  })

  it("acceptTryout sends an empty subset by default", async () => {
    await acceptTryout("tok", [])
    const [, , options] = mockFetchDittoAPI.mock.calls[0]
    expect(options.body).toEqual({ selectedScopes: [] })
  })
})
