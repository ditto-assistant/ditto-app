import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { z } from "zod"
import {
  createMCPKey,
  DeviceVerifyResponseSchema,
  listMCPKeys,
  MCPAPIKeyListItemSchema,
  MCPAPIKeyListResponseSchema,
  MCPAPIKeySchema,
  MCPKeyRevokeResponseSchema,
  revokeMCPKey,
  verifyDeviceCode,
} from "./mcpKeys"

// ============================================================================
// Mock Setup
// ============================================================================

const mockFetchDittoAPI = vi.fn()
vi.mock("@/lib/fetchDittoAPI", () => ({
  fetchDittoAPI: (...args: unknown[]) => mockFetchDittoAPI(...args),
}))

// ============================================================================
// Test Fixtures
// ============================================================================

function makeMCPAPIKey(
  overrides: Partial<z.infer<typeof MCPAPIKeySchema>> = {}
): z.infer<typeof MCPAPIKeySchema> {
  return {
    id: 1,
    key: "mcp_key_abc123",
    name: "My API Key",
    createdAt: new Date("2026-01-15T10:00:00Z"),
    ...overrides,
  }
}

function makeMCPAPIKeyListItem(
  overrides: Partial<z.infer<typeof MCPAPIKeyListItemSchema>> = {}
): z.infer<typeof MCPAPIKeyListItemSchema> {
  return {
    id: 1,
    name: "My API Key",
    createdAt: new Date("2026-01-15T10:00:00Z"),
    lastUsedAt: new Date("2026-02-01T08:00:00Z"),
    revokedAt: null,
    tools: [],
    chatConnections: [],
    ...overrides,
  }
}

// ============================================================================
// Schema Tests: MCPAPIKeySchema
// ============================================================================

describe("MCPAPIKeySchema", () => {
  it("parses a valid key with all fields", () => {
    const key = makeMCPAPIKey()
    const result = MCPAPIKeySchema.parse(key)
    expect(result.id).toBe(1)
    expect(result.key).toBe("mcp_key_abc123")
    expect(result.name).toBe("My API Key")
    expect(result.createdAt).toBeInstanceOf(Date)
  })

  it("parses a key without optional key field", () => {
    const { key: _, ...keyData } = makeMCPAPIKey()
    const result = MCPAPIKeySchema.parse(keyData)
    expect(result.id).toBe(1)
    expect(result.key).toBeUndefined()
  })

  it("parses a key without optional name field", () => {
    const { name: _, ...keyData } = makeMCPAPIKey()
    const result = MCPAPIKeySchema.parse(keyData)
    expect(result.id).toBe(1)
    expect(result.name).toBeUndefined()
  })

  it("parses a key with only required fields", () => {
    const result = MCPAPIKeySchema.parse({
      id: 42,
      createdAt: "2026-01-01T00:00:00Z",
    })
    expect(result.id).toBe(42)
    expect(result.key).toBeUndefined()
    expect(result.name).toBeUndefined()
    expect(result.createdAt).toBeInstanceOf(Date)
  })

  it("coerces date string to Date object", () => {
    const result = MCPAPIKeySchema.parse({
      id: 1,
      createdAt: "2026-01-15T10:00:00Z",
    })
    expect(result.createdAt).toBeInstanceOf(Date)
    expect(result.createdAt.toISOString()).toBe("2026-01-15T10:00:00.000Z")
  })

  it("coerces numeric timestamp to Date object", () => {
    const ts = new Date("2026-01-15T10:00:00Z").getTime()
    const result = MCPAPIKeySchema.parse({ id: 1, createdAt: ts })
    expect(result.createdAt).toBeInstanceOf(Date)
  })

  it("rejects missing id", () => {
    const result = MCPAPIKeySchema.safeParse({
      createdAt: "2026-01-01T00:00:00Z",
    })
    expect(result.success).toBe(false)
  })

  it("rejects missing createdAt", () => {
    const result = MCPAPIKeySchema.safeParse({ id: 1 })
    expect(result.success).toBe(false)
  })

  it("rejects non-number id", () => {
    const result = MCPAPIKeySchema.safeParse({
      id: "not-a-number",
      createdAt: "2026-01-01T00:00:00Z",
    })
    expect(result.success).toBe(false)
  })

  it("rejects non-string key", () => {
    const result = MCPAPIKeySchema.safeParse({
      id: 1,
      key: 123,
      createdAt: "2026-01-01T00:00:00Z",
    })
    expect(result.success).toBe(false)
  })

  it("rejects non-string name", () => {
    const result = MCPAPIKeySchema.safeParse({
      id: 1,
      name: 456,
      createdAt: "2026-01-01T00:00:00Z",
    })
    expect(result.success).toBe(false)
  })

  it("rejects null input", () => {
    const result = MCPAPIKeySchema.safeParse(null)
    expect(result.success).toBe(false)
  })

  it("rejects undefined input", () => {
    const result = MCPAPIKeySchema.safeParse(undefined)
    expect(result.success).toBe(false)
  })

  it("rejects empty object", () => {
    const result = MCPAPIKeySchema.safeParse({})
    expect(result.success).toBe(false)
  })

  it("accepts empty string for key", () => {
    const result = MCPAPIKeySchema.parse({
      id: 1,
      key: "",
      createdAt: "2026-01-01T00:00:00Z",
    })
    expect(result.key).toBe("")
  })

  it("accepts empty string for name", () => {
    const result = MCPAPIKeySchema.parse({
      id: 1,
      name: "",
      createdAt: "2026-01-01T00:00:00Z",
    })
    expect(result.name).toBe("")
  })

  it("strips unknown properties", () => {
    const result = MCPAPIKeySchema.parse({
      id: 1,
      createdAt: "2026-01-01T00:00:00Z",
      extraField: "should be removed",
    })
    expect("extraField" in result).toBe(false)
  })
})

// ============================================================================
// Schema Tests: MCPAPIKeyListItemSchema
// ============================================================================

describe("MCPAPIKeyListItemSchema", () => {
  it("parses a valid list item with all fields", () => {
    const item = makeMCPAPIKeyListItem()
    const result = MCPAPIKeyListItemSchema.parse(item)
    expect(result.id).toBe(1)
    expect(result.name).toBe("My API Key")
    expect(result.createdAt).toBeInstanceOf(Date)
    expect(result.lastUsedAt).toBeInstanceOf(Date)
    expect(result.revokedAt).toBeNull()
  })

  it("parses item without optional name", () => {
    const { name: _, ...item } = makeMCPAPIKeyListItem()
    const result = MCPAPIKeyListItemSchema.parse(item)
    expect(result.name).toBeUndefined()
  })

  it("parses item with null lastUsedAt", () => {
    const result = MCPAPIKeyListItemSchema.parse(
      makeMCPAPIKeyListItem({ lastUsedAt: null })
    )
    expect(result.lastUsedAt).toBeNull()
  })

  it("parses item without lastUsedAt (undefined)", () => {
    const { lastUsedAt: _, ...item } = makeMCPAPIKeyListItem()
    const result = MCPAPIKeyListItemSchema.parse(item)
    expect(result.lastUsedAt).toBeUndefined()
  })

  it("parses item with Date for lastUsedAt", () => {
    const result = MCPAPIKeyListItemSchema.parse(
      makeMCPAPIKeyListItem({
        lastUsedAt: new Date("2026-02-15T12:00:00Z"),
      })
    )
    expect(result.lastUsedAt).toBeInstanceOf(Date)
  })

  it("coerces lastUsedAt date string to Date", () => {
    const result = MCPAPIKeyListItemSchema.parse({
      id: 1,
      createdAt: "2026-01-01T00:00:00Z",
      lastUsedAt: "2026-02-01T08:00:00Z",
    })
    expect(result.lastUsedAt).toBeInstanceOf(Date)
  })

  it("parses item with revokedAt date", () => {
    const result = MCPAPIKeyListItemSchema.parse(
      makeMCPAPIKeyListItem({
        revokedAt: new Date("2026-02-20T00:00:00Z"),
      })
    )
    expect(result.revokedAt).toBeInstanceOf(Date)
  })

  it("parses item with null revokedAt", () => {
    const result = MCPAPIKeyListItemSchema.parse(
      makeMCPAPIKeyListItem({ revokedAt: null })
    )
    expect(result.revokedAt).toBeNull()
  })

  it("parses item without revokedAt (undefined)", () => {
    const { revokedAt: _, ...item } = makeMCPAPIKeyListItem()
    const result = MCPAPIKeyListItemSchema.parse(item)
    expect(result.revokedAt).toBeUndefined()
  })

  it("coerces createdAt date string to Date", () => {
    const result = MCPAPIKeyListItemSchema.parse({
      id: 1,
      createdAt: "2026-01-15T10:00:00Z",
    })
    expect(result.createdAt).toBeInstanceOf(Date)
    expect(result.createdAt.toISOString()).toBe("2026-01-15T10:00:00.000Z")
  })

  it("rejects missing id", () => {
    const result = MCPAPIKeyListItemSchema.safeParse({
      createdAt: "2026-01-01T00:00:00Z",
    })
    expect(result.success).toBe(false)
  })

  it("rejects missing createdAt", () => {
    const result = MCPAPIKeyListItemSchema.safeParse({ id: 1 })
    expect(result.success).toBe(false)
  })

  it("rejects non-number id", () => {
    const result = MCPAPIKeyListItemSchema.safeParse({
      id: "abc",
      createdAt: "2026-01-01T00:00:00Z",
    })
    expect(result.success).toBe(false)
  })

  it("rejects null input", () => {
    const result = MCPAPIKeyListItemSchema.safeParse(null)
    expect(result.success).toBe(false)
  })

  it("rejects empty object", () => {
    const result = MCPAPIKeyListItemSchema.safeParse({})
    expect(result.success).toBe(false)
  })

  it("strips unknown properties", () => {
    const result = MCPAPIKeyListItemSchema.parse({
      id: 1,
      createdAt: "2026-01-01T00:00:00Z",
      unknownField: "extra",
    })
    expect("unknownField" in result).toBe(false)
  })
})

// ============================================================================
// Schema Tests: MCPAPIKeyListResponseSchema
// ============================================================================

describe("MCPAPIKeyListResponseSchema", () => {
  it("parses a response with keys", () => {
    const response = { keys: [makeMCPAPIKeyListItem()] }
    const result = MCPAPIKeyListResponseSchema.parse(response)
    expect(result.keys).toHaveLength(1)
  })

  it("parses a response with multiple keys", () => {
    const response = {
      keys: [
        makeMCPAPIKeyListItem({ id: 1, name: "Key One" }),
        makeMCPAPIKeyListItem({ id: 2, name: "Key Two" }),
        makeMCPAPIKeyListItem({ id: 3, name: "Key Three" }),
      ],
    }
    const result = MCPAPIKeyListResponseSchema.parse(response)
    expect(result.keys).toHaveLength(3)
  })

  it("parses a response with empty keys array", () => {
    const result = MCPAPIKeyListResponseSchema.parse({ keys: [] })
    expect(result.keys).toEqual([])
  })

  it("rejects missing keys field", () => {
    const result = MCPAPIKeyListResponseSchema.safeParse({})
    expect(result.success).toBe(false)
  })

  it("rejects keys as null", () => {
    const result = MCPAPIKeyListResponseSchema.safeParse({ keys: null })
    expect(result.success).toBe(false)
  })

  it("rejects keys containing invalid items", () => {
    const result = MCPAPIKeyListResponseSchema.safeParse({
      keys: [{ invalid: true }],
    })
    expect(result.success).toBe(false)
  })

  it("rejects non-object input", () => {
    const result = MCPAPIKeyListResponseSchema.safeParse("not an object")
    expect(result.success).toBe(false)
  })

  it("rejects null input", () => {
    const result = MCPAPIKeyListResponseSchema.safeParse(null)
    expect(result.success).toBe(false)
  })

  it("strips unknown properties", () => {
    const result = MCPAPIKeyListResponseSchema.parse({
      keys: [],
      extra: "field",
    })
    expect("extra" in result).toBe(false)
  })
})

// ============================================================================
// Schema Tests: MCPKeyRevokeResponseSchema
// ============================================================================

describe("MCPKeyRevokeResponseSchema", () => {
  it("parses a success response", () => {
    const result = MCPKeyRevokeResponseSchema.parse({
      success: true,
      message: "Key revoked successfully",
    })
    expect(result.success).toBe(true)
    expect(result.message).toBe("Key revoked successfully")
  })

  it("parses a failure response", () => {
    const result = MCPKeyRevokeResponseSchema.parse({
      success: false,
      message: "Key not found",
    })
    expect(result.success).toBe(false)
    expect(result.message).toBe("Key not found")
  })

  it("rejects missing success field", () => {
    const result = MCPKeyRevokeResponseSchema.safeParse({
      message: "test",
    })
    expect(result.success).toBe(false)
  })

  it("rejects missing message field", () => {
    const result = MCPKeyRevokeResponseSchema.safeParse({
      success: true,
    })
    expect(result.success).toBe(false)
  })

  it("rejects non-boolean success", () => {
    const result = MCPKeyRevokeResponseSchema.safeParse({
      success: "yes",
      message: "test",
    })
    expect(result.success).toBe(false)
  })

  it("rejects non-string message", () => {
    const result = MCPKeyRevokeResponseSchema.safeParse({
      success: true,
      message: 123,
    })
    expect(result.success).toBe(false)
  })

  it("rejects empty object", () => {
    const result = MCPKeyRevokeResponseSchema.safeParse({})
    expect(result.success).toBe(false)
  })

  it("rejects null input", () => {
    const result = MCPKeyRevokeResponseSchema.safeParse(null)
    expect(result.success).toBe(false)
  })

  it("accepts empty string message", () => {
    const result = MCPKeyRevokeResponseSchema.parse({
      success: true,
      message: "",
    })
    expect(result.message).toBe("")
  })

  it("strips unknown properties", () => {
    const result = MCPKeyRevokeResponseSchema.parse({
      success: true,
      message: "ok",
      extra: "field",
    })
    expect("extra" in result).toBe(false)
  })
})

// ============================================================================
// Schema Tests: DeviceVerifyResponseSchema
// ============================================================================

describe("DeviceVerifyResponseSchema", () => {
  it("parses a success response", () => {
    const result = DeviceVerifyResponseSchema.parse({
      success: true,
      message: "Device verified",
    })
    expect(result.success).toBe(true)
    expect(result.message).toBe("Device verified")
  })

  it("parses a failure response", () => {
    const result = DeviceVerifyResponseSchema.parse({
      success: false,
      message: "Invalid code",
    })
    expect(result.success).toBe(false)
    expect(result.message).toBe("Invalid code")
  })

  it("rejects missing success field", () => {
    const result = DeviceVerifyResponseSchema.safeParse({
      message: "test",
    })
    expect(result.success).toBe(false)
  })

  it("rejects missing message field", () => {
    const result = DeviceVerifyResponseSchema.safeParse({
      success: true,
    })
    expect(result.success).toBe(false)
  })

  it("rejects non-boolean success", () => {
    const result = DeviceVerifyResponseSchema.safeParse({
      success: 1,
      message: "test",
    })
    expect(result.success).toBe(false)
  })

  it("rejects non-string message", () => {
    const result = DeviceVerifyResponseSchema.safeParse({
      success: true,
      message: null,
    })
    expect(result.success).toBe(false)
  })

  it("rejects empty object", () => {
    const result = DeviceVerifyResponseSchema.safeParse({})
    expect(result.success).toBe(false)
  })

  it("rejects null input", () => {
    const result = DeviceVerifyResponseSchema.safeParse(null)
    expect(result.success).toBe(false)
  })

  it("strips unknown properties", () => {
    const result = DeviceVerifyResponseSchema.parse({
      success: true,
      message: "ok",
      extra: "field",
    })
    expect("extra" in result).toBe(false)
  })
})

// ============================================================================
// API Function Tests
// ============================================================================

describe("API functions", () => {
  beforeEach(() => {
    vi.clearAllMocks()
  })

  afterEach(() => {
    vi.restoreAllMocks()
  })

  // --------------------------------------------------------------------------
  // createMCPKey
  // --------------------------------------------------------------------------

  describe("createMCPKey", () => {
    it("calls fetchDittoAPI with correct URL, schema, and POST method", async () => {
      mockFetchDittoAPI.mockResolvedValue({ ok: makeMCPAPIKey() })

      await createMCPKey("My Key")

      expect(mockFetchDittoAPI).toHaveBeenCalledOnce()
      const [url, schema, options] = mockFetchDittoAPI.mock.calls[0]
      expect(url).toBe("/api/v2/mcp/keys")
      expect(schema).toBe(MCPAPIKeySchema)
      expect(options).toEqual({ method: "POST", body: { name: "My Key" } })
    })

    it("passes name in body when provided", async () => {
      mockFetchDittoAPI.mockResolvedValue({ ok: makeMCPAPIKey() })

      await createMCPKey("Custom Name")

      const [, , options] = mockFetchDittoAPI.mock.calls[0]
      expect(options.body).toEqual({ name: "Custom Name" })
    })

    it("passes undefined body when no name is provided", async () => {
      mockFetchDittoAPI.mockResolvedValue({ ok: makeMCPAPIKey() })

      await createMCPKey()

      const [, , options] = mockFetchDittoAPI.mock.calls[0]
      expect(options.body).toBeUndefined()
    })

    it("passes undefined body when name is undefined", async () => {
      mockFetchDittoAPI.mockResolvedValue({ ok: makeMCPAPIKey() })

      await createMCPKey(undefined)

      const [, , options] = mockFetchDittoAPI.mock.calls[0]
      expect(options.body).toBeUndefined()
    })

    it("returns the created key", async () => {
      const key = makeMCPAPIKey({ id: 5, name: "New Key" })
      mockFetchDittoAPI.mockResolvedValue({ ok: key })

      const result = await createMCPKey("New Key")
      expect(result).toEqual({ ok: key })
    })

    it("returns error result on failure", async () => {
      mockFetchDittoAPI.mockResolvedValue({ err: "Create failed" })

      const result = await createMCPKey("Test")
      expect(result).toEqual({ err: "Create failed" })
    })

    it("passes empty string name in body", async () => {
      mockFetchDittoAPI.mockResolvedValue({ ok: makeMCPAPIKey() })

      await createMCPKey("")

      // Empty string is falsy, so body should be undefined
      const [, , options] = mockFetchDittoAPI.mock.calls[0]
      expect(options.body).toBeUndefined()
    })
  })

  // --------------------------------------------------------------------------
  // listMCPKeys
  // --------------------------------------------------------------------------

  describe("listMCPKeys", () => {
    it("calls fetchDittoAPI with correct URL and schema", async () => {
      mockFetchDittoAPI.mockResolvedValue({ ok: { keys: [] } })

      await listMCPKeys()

      expect(mockFetchDittoAPI).toHaveBeenCalledOnce()
      const [url, schema] = mockFetchDittoAPI.mock.calls[0]
      expect(url).toBe("/api/v2/mcp/keys")
      expect(schema).toBe(MCPAPIKeyListResponseSchema)
    })

    it("does not pass any options (GET by default)", async () => {
      mockFetchDittoAPI.mockResolvedValue({ ok: { keys: [] } })

      await listMCPKeys()

      expect(mockFetchDittoAPI).toHaveBeenCalledWith(
        "/api/v2/mcp/keys",
        MCPAPIKeyListResponseSchema
      )
    })

    it("returns the list of keys", async () => {
      const response = {
        ok: { keys: [makeMCPAPIKeyListItem()] },
      }
      mockFetchDittoAPI.mockResolvedValue(response)

      const result = await listMCPKeys()
      expect(result).toEqual(response)
    })

    it("returns empty keys array", async () => {
      const response = { ok: { keys: [] } }
      mockFetchDittoAPI.mockResolvedValue(response)

      const result = await listMCPKeys()
      expect(result).toEqual(response)
    })

    it("returns error result on failure", async () => {
      mockFetchDittoAPI.mockResolvedValue({ err: "Network error" })

      const result = await listMCPKeys()
      expect(result).toEqual({ err: "Network error" })
    })
  })

  // --------------------------------------------------------------------------
  // revokeMCPKey
  // --------------------------------------------------------------------------

  describe("revokeMCPKey", () => {
    it("calls fetchDittoAPI with DELETE method and key ID in URL", async () => {
      mockFetchDittoAPI.mockResolvedValue({
        ok: { success: true, message: "Revoked" },
      })

      await revokeMCPKey(42)

      expect(mockFetchDittoAPI).toHaveBeenCalledOnce()
      const [url, schema, options] = mockFetchDittoAPI.mock.calls[0]
      expect(url).toBe("/api/v2/mcp/keys/42")
      expect(schema).toBe(MCPKeyRevokeResponseSchema)
      expect(options).toEqual({ method: "DELETE" })
    })

    it("interpolates key ID into URL path", async () => {
      mockFetchDittoAPI.mockResolvedValue({
        ok: { success: true, message: "ok" },
      })

      await revokeMCPKey(99)

      const [url] = mockFetchDittoAPI.mock.calls[0]
      expect(url).toBe("/api/v2/mcp/keys/99")
    })

    it("returns success result", async () => {
      const response = {
        ok: { success: true, message: "Key revoked successfully" },
      }
      mockFetchDittoAPI.mockResolvedValue(response)

      const result = await revokeMCPKey(1)
      expect(result).toEqual(response)
    })

    it("returns error result on failure", async () => {
      mockFetchDittoAPI.mockResolvedValue({ err: "Not found" })

      const result = await revokeMCPKey(999)
      expect(result).toEqual({ err: "Not found" })
    })

    it("handles key ID of 0", async () => {
      mockFetchDittoAPI.mockResolvedValue({
        ok: { success: true, message: "ok" },
      })

      await revokeMCPKey(0)

      const [url] = mockFetchDittoAPI.mock.calls[0]
      expect(url).toBe("/api/v2/mcp/keys/0")
    })
  })

  // --------------------------------------------------------------------------
  // verifyDeviceCode
  // --------------------------------------------------------------------------

  describe("verifyDeviceCode", () => {
    it("sends the exact pair the owner reviewed for inbox recovery", async () => {
      mockFetchDittoAPI.mockResolvedValue({
        ok: { success: true, message: "ok" },
      })
      await verifyDeviceCode("ABCD-1234", {
        confirmedIntent: "mcp_inbox_recovery",
        inboxRecovery: {
          previousAddress: "oauth_old",
          currentAddress: "oauth_new",
        },
      })
      const [, , options] = mockFetchDittoAPI.mock.calls[0]
      expect(options.body).toEqual({
        user_code: "ABCD-1234",
        confirmed_intent: "mcp_inbox_recovery",
        inbox_recovery: {
          previous_address: "oauth_old",
          current_address: "oauth_new",
        },
      })
    })
    it("calls fetchDittoAPI with POST method and user_code in body", async () => {
      mockFetchDittoAPI.mockResolvedValue({
        ok: { success: true, message: "Verified" },
      })

      await verifyDeviceCode("ABC-123", { confirmedIntent: "login" })

      expect(mockFetchDittoAPI).toHaveBeenCalledOnce()
      const [url, schema, options] = mockFetchDittoAPI.mock.calls[0]
      expect(url).toBe("/api/v2/mcp/device-verify")
      expect(schema).toBe(DeviceVerifyResponseSchema)
      expect(options).toEqual({
        method: "POST",
        body: { user_code: "ABC-123", confirmed_intent: "login" },
      })
    })

    it("sends the intent the page showed", async () => {
      mockFetchDittoAPI.mockResolvedValue({
        ok: { success: true, message: "ok" },
      })

      await verifyDeviceCode("ABC-123", { confirmedIntent: "mcp_link" })

      const [, , options] = mockFetchDittoAPI.mock.calls[0]
      expect(options.body).toEqual({
        user_code: "ABC-123",
        confirmed_intent: "mcp_link",
      })
    })

    it("passes user code in body as user_code field", async () => {
      mockFetchDittoAPI.mockResolvedValue({
        ok: { success: true, message: "ok" },
      })

      await verifyDeviceCode("XYZ-789", { confirmedIntent: "login" })

      const [, , options] = mockFetchDittoAPI.mock.calls[0]
      expect(options.body).toEqual({
        user_code: "XYZ-789",
        confirmed_intent: "login",
      })
    })

    it("returns success result", async () => {
      const response = {
        ok: { success: true, message: "Device code verified" },
      }
      mockFetchDittoAPI.mockResolvedValue(response)

      const result = await verifyDeviceCode("CODE-1", {
        confirmedIntent: "login",
      })
      expect(result).toEqual(response)
    })

    it("returns failure result when code is invalid", async () => {
      const response = {
        ok: { success: false, message: "Invalid or expired code" },
      }
      mockFetchDittoAPI.mockResolvedValue(response)

      const result = await verifyDeviceCode("BAD-CODE", {
        confirmedIntent: "login",
      })
      expect(result).toEqual(response)
    })

    it("returns error result on network failure", async () => {
      mockFetchDittoAPI.mockResolvedValue({ err: "Network error" })

      const result = await verifyDeviceCode("CODE-1", {
        confirmedIntent: "login",
      })
      expect(result).toEqual({ err: "Network error" })
    })

    it("handles empty string user code", async () => {
      mockFetchDittoAPI.mockResolvedValue({
        ok: { success: false, message: "Empty code" },
      })

      await verifyDeviceCode("", { confirmedIntent: "login" })

      const [, , options] = mockFetchDittoAPI.mock.calls[0]
      expect(options.body).toEqual({ user_code: "", confirmed_intent: "login" })
    })
  })
})
