import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import {
  AdminKeyListResponseSchema,
  AdminKeySchema,
  createAdminKey,
  CreateAdminKeyResponseSchema,
  listAdminKeys,
  revokeAdminKey,
  RevokeAdminKeyResponseSchema,
  updateAdminKey,
} from "./adminKeys"

const mockFetchDittoAPI = vi.fn()
vi.mock("@/lib/fetchDittoAPI", () => ({
  fetchDittoAPI: (...args: unknown[]) => mockFetchDittoAPI(...args),
}))

// ============================================================================
// Schema tests
// ============================================================================

describe("AdminKeySchema", () => {
  it("parses a key with defaults", () => {
    const result = AdminKeySchema.parse({
      id: 1,
      createdAt: "2026-01-01T00:00:00Z",
    })
    expect(result.id).toBe(1)
    expect(result.name).toBe("")
    expect(result.scopes).toEqual([])
    expect(result.revoked).toBe(false)
    expect(result.createdAt).toBeInstanceOf(Date)
  })

  it("rejects missing id", () => {
    expect(
      AdminKeySchema.safeParse({ createdAt: "2026-01-01T00:00:00Z" }).success
    ).toBe(false)
  })
})

describe("AdminKeyListResponseSchema", () => {
  it("defaults keys to empty array", () => {
    expect(AdminKeyListResponseSchema.parse({}).keys).toEqual([])
  })
})

// ============================================================================
// API functions — per-app URL building (with encodeURIComponent)
// ============================================================================

describe("per-app admin key API functions", () => {
  beforeEach(() => {
    vi.clearAllMocks()
    mockFetchDittoAPI.mockResolvedValue({ ok: {} })
  })
  afterEach(() => {
    vi.restoreAllMocks()
  })

  it("listAdminKeys GETs the per-app keys URL", async () => {
    await listAdminKeys("app-1")
    const [url, schema] = mockFetchDittoAPI.mock.calls[0]
    expect(url).toBe("/api/v5/admin/apps/app-1/keys")
    expect(schema).toBe(AdminKeyListResponseSchema)
  })

  it("listAdminKeys encodes the appId", async () => {
    await listAdminKeys("a/b c")
    const [url] = mockFetchDittoAPI.mock.calls[0]
    expect(url).toBe("/api/v5/admin/apps/a%2Fb%20c/keys")
  })

  it("createAdminKey POSTs to the per-app keys URL", async () => {
    await createAdminKey("app-1", { name: "k", scopes: ["*"] })
    const [url, schema, options] = mockFetchDittoAPI.mock.calls[0]
    expect(url).toBe("/api/v5/admin/apps/app-1/keys")
    expect(schema).toBe(CreateAdminKeyResponseSchema)
    expect(options).toEqual({
      method: "POST",
      body: { name: "k", scopes: ["*"] },
    })
  })

  it("updateAdminKey PATCHes the per-app key URL", async () => {
    await updateAdminKey("app-1", 7, { name: "renamed" })
    const [url, schema, options] = mockFetchDittoAPI.mock.calls[0]
    expect(url).toBe("/api/v5/admin/apps/app-1/keys/7")
    expect(schema).toBe(AdminKeySchema)
    expect(options).toEqual({ method: "PATCH", body: { name: "renamed" } })
  })

  it("revokeAdminKey POSTs to the per-app revoke URL", async () => {
    await revokeAdminKey("app-1", 9)
    const [url, schema, options] = mockFetchDittoAPI.mock.calls[0]
    expect(url).toBe("/api/v5/admin/apps/app-1/keys/9/revoke")
    expect(schema).toBe(RevokeAdminKeyResponseSchema)
    expect(options).toEqual({ method: "POST" })
  })
})
