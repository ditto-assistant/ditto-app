import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import {
  acceptTryout,
  AppResponseSchema,
  AppsListResponseSchema,
  createApp,
  deleteApp,
  getPublishRequest,
  getTryoutLink,
  listAppInvites,
  listApps,
  putTryoutLink,
  StoreAppsResponseSchema,
  submitPublishRequest,
  TryoutLinkSchema,
  updateApp,
  uploadAppIcon,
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

describe("AppsListResponseSchema", () => {
  it("parses a list of apps", () => {
    const result = AppsListResponseSchema.parse({
      apps: [{ appID: "a", name: "A", enabled: true, createdAt: "" }],
    })
    expect(result.apps).toHaveLength(1)
  })

  it("defaults apps to empty array", () => {
    const result = AppsListResponseSchema.parse({})
    expect(result.apps).toEqual([])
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

  it("listApps GETs the selected company's apps", async () => {
    mockFetchDittoAPI.mockResolvedValue({ ok: { apps: [] } })
    await listApps("company/id")
    const [url, schema] = mockFetchDittoAPI.mock.calls[0]
    expect(url).toBe("/api/v5/admin/apps?company=company%2Fid")
    expect(schema).toBe(AppsListResponseSchema)
  })

  it("createApp POSTs name and selected company", async () => {
    mockFetchDittoAPI.mockResolvedValue({ ok: {} })
    await createApp("My App", "company-1")
    const [url, schema, options] = mockFetchDittoAPI.mock.calls[0]
    expect(url).toBe("/api/v5/admin/apps")
    expect(schema).toBe(AppResponseSchema)
    expect(options).toEqual({
      method: "POST",
      body: { name: "My App", companyId: "company-1" },
    })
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

describe("per-app dev API functions", () => {
  beforeEach(() => {
    vi.clearAllMocks()
    mockFetchDittoAPI.mockResolvedValue({ ok: {} })
  })

  it("getPublishRequest builds a per-app URL", async () => {
    await getPublishRequest("a/b")
    const [url] = mockFetchDittoAPI.mock.calls[0]
    expect(url).toBe("/api/v5/admin/apps/a%2Fb/publish-request")
  })

  it("submitPublishRequest POSTs to per-app URL", async () => {
    await submitPublishRequest("app-1", { name: "n" })
    const [url, , options] = mockFetchDittoAPI.mock.calls[0]
    expect(url).toBe("/api/v5/admin/apps/app-1/publish-request")
    expect(options.method).toBe("POST")
    expect(options.body).toEqual({ name: "n" })
  })

  it("uploadAppIcon POSTs to per-app icon URL", async () => {
    await uploadAppIcon("app-1", "image/png", "AAAA")
    const [url, , options] = mockFetchDittoAPI.mock.calls[0]
    expect(url).toBe("/api/v5/admin/apps/app-1/icon")
    expect(options.body).toEqual({
      contentType: "image/png",
      dataBase64: "AAAA",
    })
  })

  it("listAppInvites GETs the per-app invites URL", async () => {
    await listAppInvites("app-1")
    const [url] = mockFetchDittoAPI.mock.calls[0]
    expect(url).toBe("/api/v5/admin/apps/app-1/invites")
  })
})

// ============================================================================
// Tryout link (the single per-app invite mechanism; per-user create is retired)
// ============================================================================

describe("TryoutLinkSchema", () => {
  it("parses a full tryout link", () => {
    const result = TryoutLinkSchema.parse({
      appID: "app-1",
      token: "tok",
      acceptURL: "https://x/apps/tryout/tok",
      enabled: true,
      requestedScopes: ["memories:read:app"],
      scopesLocked: true,
      createdAt: "2026-01-01T00:00:00Z",
      rotatedAt: null,
    })
    expect(result.token).toBe("tok")
    expect(result.enabled).toBe(true)
    expect(result.requestedScopes).toEqual(["memories:read:app"])
    expect(result.scopesLocked).toBe(true)
  })

  it("applies tolerant defaults for missing fields", () => {
    const result = TryoutLinkSchema.parse({})
    expect(result.token).toBe("")
    expect(result.enabled).toBe(false)
    expect(result.requestedScopes).toEqual([])
    expect(result.scopesLocked).toBe(false)
  })
})

describe("tryout link API functions", () => {
  beforeEach(() => {
    vi.clearAllMocks()
    mockFetchDittoAPI.mockResolvedValue({ ok: {} })
  })

  it("getTryoutLink GETs the per-app tryout-link URL", async () => {
    await getTryoutLink("a/b")
    const [url] = mockFetchDittoAPI.mock.calls[0]
    expect(url).toBe("/api/v5/admin/apps/a%2Fb/tryout-link")
  })

  it("putTryoutLink PUTs enabled + scopes + rotate", async () => {
    await putTryoutLink("app-1", {
      enabled: true,
      requestedScopes: ["memories:read:app"],
      rotate: true,
    })
    const [url, , options] = mockFetchDittoAPI.mock.calls[0]
    expect(url).toBe("/api/v5/admin/apps/app-1/tryout-link")
    expect(options.method).toBe("PUT")
    expect(options.body).toEqual({
      enabled: true,
      requestedScopes: ["memories:read:app"],
      rotate: true,
    })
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
