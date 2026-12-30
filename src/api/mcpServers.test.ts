import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { z } from "zod"
import {
  completeMCPServerOAuth,
  CompleteMCPServerOAuthResponseSchema,
  createMCPServer,
  CreateMCPServerRequestSchema,
  deleteMCPServer,
  disconnectMCPServerOAuth,
  getMCPServer,
  listMCPServers,
  listMCPServerTools,
  MCPServerConfigSchema,
  MCPServerListResponseSchema,
  MCPServerSchema,
  MCPServerToolsResponseSchema,
  MCPServerTransportSchema,
  MCPToolSchema,
  startMCPServerOAuth,
  StartMCPServerOAuthResponseSchema,
  updateMCPServer,
  UpdateMCPServerRequestSchema,
} from "./mcpServers"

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

function makeMCPServer(
  overrides: Partial<z.infer<typeof MCPServerSchema>> = {}
): z.infer<typeof MCPServerSchema> {
  return {
    id: "server-1",
    user_id: "user-42",
    name: "My MCP Server",
    description: "A test server",
    transport: "sse",
    config: {
      url: "https://mcp.example.com",
      headers: { Authorization: "Bearer token123" },
    },
    enabled: true,
    created_at: new Date("2026-01-15T10:00:00Z"),
    updated_at: new Date("2026-01-15T10:00:00Z"),
    last_used_at: null,
    metadata: { version: "1.0" },
    ...overrides,
  }
}

function makeMCPTool(
  overrides: Partial<z.infer<typeof MCPToolSchema>> = {}
): z.infer<typeof MCPToolSchema> {
  return {
    name: "search",
    description: "Search the web",
    inputSchema: {
      type: "object",
      properties: { query: { type: "string" } },
    },
    ...overrides,
  }
}

// ============================================================================
// Schema Tests: MCPServerTransportSchema
// ============================================================================

describe("MCPServerTransportSchema", () => {
  it("accepts 'sse'", () => {
    expect(MCPServerTransportSchema.parse("sse")).toBe("sse")
  })

  // Production, 2026-11-30: a server added from chat is stored as
  // streamable_http, and rejecting it failed GET /api/v2/mcp/servers.
  it("accepts 'streamable_http'", () => {
    expect(MCPServerTransportSchema.parse("streamable_http")).toBe(
      "streamable_http"
    )
  })

  it("rejects invalid transport", () => {
    const result = MCPServerTransportSchema.safeParse("websocket")
    expect(result.success).toBe(false)
  })

  it("rejects empty string", () => {
    const result = MCPServerTransportSchema.safeParse("")
    expect(result.success).toBe(false)
  })

  it("rejects null", () => {
    const result = MCPServerTransportSchema.safeParse(null)
    expect(result.success).toBe(false)
  })

  it("rejects number", () => {
    const result = MCPServerTransportSchema.safeParse(42)
    expect(result.success).toBe(false)
  })
})

// ============================================================================
// Schema Tests: MCPServerConfigSchema
// ============================================================================

describe("MCPServerConfigSchema", () => {
  it("parses a full config with url and headers", () => {
    const config = {
      url: "https://mcp.example.com",
      headers: { Authorization: "Bearer token" },
    }
    expect(MCPServerConfigSchema.parse(config)).toEqual(config)
  })

  it("parses config with only url", () => {
    const config = { url: "https://mcp.example.com" }
    const result = MCPServerConfigSchema.parse(config)
    expect(result.url).toBe("https://mcp.example.com")
    expect(result.headers).toBeUndefined()
  })

  it("parses config with only headers", () => {
    const config = { headers: { "X-Api-Key": "abc" } }
    const result = MCPServerConfigSchema.parse(config)
    expect(result.url).toBeUndefined()
    expect(result.headers).toEqual({ "X-Api-Key": "abc" })
  })

  it("parses empty object (all fields optional)", () => {
    const result = MCPServerConfigSchema.parse({})
    expect(result.url).toBeUndefined()
    expect(result.headers).toBeUndefined()
  })

  it("parses config with empty headers object", () => {
    const result = MCPServerConfigSchema.parse({ headers: {} })
    expect(result.headers).toEqual({})
  })

  it("parses config with multiple headers", () => {
    const config = {
      headers: {
        Authorization: "Bearer token",
        "Content-Type": "application/json",
        "X-Custom": "value",
      },
    }
    const result = MCPServerConfigSchema.parse(config)
    expect(result.headers).toEqual(config.headers)
  })

  it("rejects headers with non-string values", () => {
    const result = MCPServerConfigSchema.safeParse({
      headers: { key: 123 },
    })
    expect(result.success).toBe(false)
  })

  it("rejects null input", () => {
    const result = MCPServerConfigSchema.safeParse(null)
    expect(result.success).toBe(false)
  })

  it("strips unknown properties", () => {
    const result = MCPServerConfigSchema.parse({ unknownField: "extra" })
    expect("unknownField" in result).toBe(false)
  })
})

// ============================================================================
// Schema Tests: MCPServerSchema
// ============================================================================

describe("MCPServerSchema", () => {
  it("parses a valid server object", () => {
    const server = makeMCPServer()
    const result = MCPServerSchema.parse(server)
    expect(result.id).toBe("server-1")
    expect(result.user_id).toBe("user-42")
    expect(result.name).toBe("My MCP Server")
    expect(result.enabled).toBe(true)
  })

  it("parses a server with minimal optional fields", () => {
    const server = {
      id: "s1",
      user_id: "u1",
      name: "Minimal",
      transport: "sse",
      config: {},
      enabled: false,
      created_at: "2026-01-01T00:00:00Z",
      updated_at: "2026-01-01T00:00:00Z",
    }
    const result = MCPServerSchema.parse(server)
    expect(result.description).toBeUndefined()
    expect(result.last_used_at).toBeUndefined()
    expect(result.metadata).toBeUndefined()
  })

  it("coerces date strings to Date objects", () => {
    const server = {
      id: "s1",
      user_id: "u1",
      name: "Test",
      transport: "sse",
      config: {},
      enabled: true,
      created_at: "2026-01-15T10:00:00Z",
      updated_at: "2026-01-20T12:00:00Z",
    }
    const result = MCPServerSchema.parse(server)
    expect(result.created_at).toBeInstanceOf(Date)
    expect(result.updated_at).toBeInstanceOf(Date)
  })

  it("coerces last_used_at date string to Date", () => {
    const server = {
      ...makeMCPServer(),
      last_used_at: "2026-02-01T08:00:00Z",
    }
    const result = MCPServerSchema.parse(server)
    expect(result.last_used_at).toBeInstanceOf(Date)
  })

  it("accepts null for last_used_at", () => {
    const result = MCPServerSchema.parse(makeMCPServer({ last_used_at: null }))
    expect(result.last_used_at).toBeNull()
  })

  it("accepts server with metadata", () => {
    const server = makeMCPServer({
      metadata: { version: "2.0", tags: ["prod"] },
    })
    const result = MCPServerSchema.parse(server)
    expect(result.metadata).toEqual({ version: "2.0", tags: ["prod"] })
  })

  it("rejects missing required field: id", () => {
    const { id: _, ...server } = makeMCPServer()
    const result = MCPServerSchema.safeParse(server)
    expect(result.success).toBe(false)
  })

  it("rejects missing required field: user_id", () => {
    const { user_id: _, ...server } = makeMCPServer()
    const result = MCPServerSchema.safeParse(server)
    expect(result.success).toBe(false)
  })

  it("rejects missing required field: name", () => {
    const { name: _, ...server } = makeMCPServer()
    const result = MCPServerSchema.safeParse(server)
    expect(result.success).toBe(false)
  })

  it("rejects missing required field: transport", () => {
    const { transport: _, ...server } = makeMCPServer()
    const result = MCPServerSchema.safeParse(server)
    expect(result.success).toBe(false)
  })

  it("rejects missing required field: config", () => {
    const { config: _, ...server } = makeMCPServer()
    const result = MCPServerSchema.safeParse(server)
    expect(result.success).toBe(false)
  })

  it("rejects missing required field: enabled", () => {
    const { enabled: _, ...server } = makeMCPServer()
    const result = MCPServerSchema.safeParse(server)
    expect(result.success).toBe(false)
  })

  it("rejects missing required field: created_at", () => {
    const { created_at: _, ...server } = makeMCPServer()
    const result = MCPServerSchema.safeParse(server)
    expect(result.success).toBe(false)
  })

  it("rejects missing required field: updated_at", () => {
    const { updated_at: _, ...server } = makeMCPServer()
    const result = MCPServerSchema.safeParse(server)
    expect(result.success).toBe(false)
  })

  it("rejects wrong type for id (number instead of string)", () => {
    const result = MCPServerSchema.safeParse({ ...makeMCPServer(), id: 123 })
    expect(result.success).toBe(false)
  })

  it("rejects wrong type for enabled (string instead of boolean)", () => {
    const result = MCPServerSchema.safeParse({
      ...makeMCPServer(),
      enabled: "yes",
    })
    expect(result.success).toBe(false)
  })

  it("rejects invalid transport value", () => {
    const result = MCPServerSchema.safeParse({
      ...makeMCPServer(),
      transport: "grpc",
    })
    expect(result.success).toBe(false)
  })

  it("rejects an empty object", () => {
    const result = MCPServerSchema.safeParse({})
    expect(result.success).toBe(false)
  })

  it("rejects null input", () => {
    const result = MCPServerSchema.safeParse(null)
    expect(result.success).toBe(false)
  })

  it("rejects undefined input", () => {
    const result = MCPServerSchema.safeParse(undefined)
    expect(result.success).toBe(false)
  })

  it("strips unknown properties", () => {
    const server = { ...makeMCPServer(), extraProp: "should be removed" }
    const result = MCPServerSchema.parse(server)
    expect("extraProp" in result).toBe(false)
  })

  it("accepts empty string for name", () => {
    const result = MCPServerSchema.parse(makeMCPServer({ name: "" }))
    expect(result.name).toBe("")
  })
})

// ============================================================================
// Schema Tests: MCPServerListResponseSchema
// ============================================================================

describe("MCPServerListResponseSchema", () => {
  it("parses a response with servers", () => {
    const response = { servers: [makeMCPServer()] }
    const result = MCPServerListResponseSchema.parse(response)
    expect(result.servers).toHaveLength(1)
  })

  it("parses a response with multiple servers", () => {
    const response = {
      servers: [
        makeMCPServer({ id: "s1" }),
        makeMCPServer({ id: "s2", name: "Second" }),
      ],
    }
    const result = MCPServerListResponseSchema.parse(response)
    expect(result.servers).toHaveLength(2)
  })

  it("parses a response with empty servers array", () => {
    const result = MCPServerListResponseSchema.parse({ servers: [] })
    expect(result.servers).toEqual([])
  })

  it("rejects missing servers field", () => {
    const result = MCPServerListResponseSchema.safeParse({})
    expect(result.success).toBe(false)
  })

  it("rejects servers as null", () => {
    const result = MCPServerListResponseSchema.safeParse({ servers: null })
    expect(result.success).toBe(false)
  })

  it("rejects servers containing invalid items", () => {
    const result = MCPServerListResponseSchema.safeParse({
      servers: [{ invalid: true }],
    })
    expect(result.success).toBe(false)
  })

  it("rejects non-object input", () => {
    const result = MCPServerListResponseSchema.safeParse("not an object")
    expect(result.success).toBe(false)
  })
})

// ============================================================================
// Schema Tests: MCPToolSchema
// ============================================================================

describe("MCPToolSchema", () => {
  it("parses a valid tool", () => {
    const tool = makeMCPTool()
    const result = MCPToolSchema.parse(tool)
    expect(result.name).toBe("search")
    expect(result.description).toBe("Search the web")
  })

  it("parses a tool without description (optional)", () => {
    const { description: _, ...tool } = makeMCPTool()
    const result = MCPToolSchema.parse(tool)
    expect(result.name).toBe("search")
    expect(result.description).toBeUndefined()
  })

  it("parses a tool with empty inputSchema", () => {
    const tool = makeMCPTool({ inputSchema: {} })
    const result = MCPToolSchema.parse(tool)
    expect(result.inputSchema).toEqual({})
  })

  it("parses a tool with complex inputSchema", () => {
    const tool = makeMCPTool({
      inputSchema: {
        type: "object",
        properties: {
          query: { type: "string" },
          limit: { type: "number" },
        },
        required: ["query"],
      },
    })
    const result = MCPToolSchema.parse(tool)
    expect(result.inputSchema.properties.query.type).toBe("string")
  })

  it("rejects missing name", () => {
    const { name: _, ...tool } = makeMCPTool()
    const result = MCPToolSchema.safeParse(tool)
    expect(result.success).toBe(false)
  })

  it("rejects missing inputSchema", () => {
    const { inputSchema: _, ...tool } = makeMCPTool()
    const result = MCPToolSchema.safeParse(tool)
    expect(result.success).toBe(false)
  })

  it("rejects wrong type for name (number)", () => {
    const result = MCPToolSchema.safeParse({ ...makeMCPTool(), name: 123 })
    expect(result.success).toBe(false)
  })

  it("rejects null input", () => {
    const result = MCPToolSchema.safeParse(null)
    expect(result.success).toBe(false)
  })

  it("rejects empty object", () => {
    const result = MCPToolSchema.safeParse({})
    expect(result.success).toBe(false)
  })
})

// ============================================================================
// Schema Tests: MCPServerToolsResponseSchema
// ============================================================================

describe("MCPServerToolsResponseSchema", () => {
  it("parses a response with tools", () => {
    const response = { tools: [makeMCPTool()] }
    const result = MCPServerToolsResponseSchema.parse(response)
    expect(result.tools).toHaveLength(1)
  })

  it("parses a response with multiple tools", () => {
    const response = {
      tools: [
        makeMCPTool({ name: "search" }),
        makeMCPTool({ name: "fetch", description: "Fetch URL content" }),
      ],
    }
    const result = MCPServerToolsResponseSchema.parse(response)
    expect(result.tools).toHaveLength(2)
  })

  it("parses a response with empty tools array", () => {
    const result = MCPServerToolsResponseSchema.parse({ tools: [] })
    expect(result.tools).toEqual([])
  })

  it("rejects missing tools field", () => {
    const result = MCPServerToolsResponseSchema.safeParse({})
    expect(result.success).toBe(false)
  })

  it("rejects tools as null", () => {
    const result = MCPServerToolsResponseSchema.safeParse({ tools: null })
    expect(result.success).toBe(false)
  })

  it("rejects tools with invalid items", () => {
    const result = MCPServerToolsResponseSchema.safeParse({
      tools: [{ bad: true }],
    })
    expect(result.success).toBe(false)
  })
})

// ============================================================================
// Schema Tests: CreateMCPServerRequestSchema
// ============================================================================

describe("CreateMCPServerRequestSchema", () => {
  it("parses a valid create request with all fields", () => {
    const request = {
      name: "New Server",
      description: "A new MCP server",
      transport: "sse",
      config: { url: "https://example.com" },
      enabled: true,
      metadata: { version: "1.0" },
    }
    const result = CreateMCPServerRequestSchema.parse(request)
    expect(result.name).toBe("New Server")
    expect(result.transport).toBe("sse")
    expect(result.enabled).toBe(true)
  })

  it("defaults enabled to true when not provided", () => {
    const request = {
      name: "Server",
      transport: "sse",
      config: {},
    }
    const result = CreateMCPServerRequestSchema.parse(request)
    expect(result.enabled).toBe(true)
  })

  it("parses request with minimal fields", () => {
    const request = {
      name: "Minimal",
      transport: "sse",
      config: {},
    }
    const result = CreateMCPServerRequestSchema.parse(request)
    expect(result.name).toBe("Minimal")
    expect(result.description).toBeUndefined()
    expect(result.metadata).toBeUndefined()
  })

  it("accepts enabled=false explicitly", () => {
    const request = {
      name: "Disabled",
      transport: "sse",
      config: {},
      enabled: false,
    }
    const result = CreateMCPServerRequestSchema.parse(request)
    expect(result.enabled).toBe(false)
  })

  it("rejects missing name", () => {
    const result = CreateMCPServerRequestSchema.safeParse({
      transport: "sse",
      config: {},
    })
    expect(result.success).toBe(false)
  })

  it("rejects missing transport", () => {
    const result = CreateMCPServerRequestSchema.safeParse({
      name: "Test",
      config: {},
    })
    expect(result.success).toBe(false)
  })

  it("rejects missing config", () => {
    const result = CreateMCPServerRequestSchema.safeParse({
      name: "Test",
      transport: "sse",
    })
    expect(result.success).toBe(false)
  })

  it("rejects invalid transport", () => {
    const result = CreateMCPServerRequestSchema.safeParse({
      name: "Test",
      transport: "http",
      config: {},
    })
    expect(result.success).toBe(false)
  })

  it("rejects null input", () => {
    const result = CreateMCPServerRequestSchema.safeParse(null)
    expect(result.success).toBe(false)
  })
})

// ============================================================================
// Schema Tests: UpdateMCPServerRequestSchema
// ============================================================================

describe("UpdateMCPServerRequestSchema", () => {
  it("parses a full update request", () => {
    const request = {
      name: "Updated Name",
      description: "Updated desc",
      config: { url: "https://new.example.com" },
      enabled: false,
      metadata: { updated: true },
    }
    const result = UpdateMCPServerRequestSchema.parse(request)
    expect(result.name).toBe("Updated Name")
    expect(result.enabled).toBe(false)
  })

  it("parses empty object (all fields optional)", () => {
    const result = UpdateMCPServerRequestSchema.parse({})
    expect(result.name).toBeUndefined()
    expect(result.description).toBeUndefined()
    expect(result.config).toBeUndefined()
    expect(result.enabled).toBeUndefined()
    expect(result.metadata).toBeUndefined()
  })

  it("parses update with only name", () => {
    const result = UpdateMCPServerRequestSchema.parse({ name: "New Name" })
    expect(result.name).toBe("New Name")
  })

  it("parses update with only enabled", () => {
    const result = UpdateMCPServerRequestSchema.parse({ enabled: true })
    expect(result.enabled).toBe(true)
  })

  it("parses update with only config", () => {
    const result = UpdateMCPServerRequestSchema.parse({
      config: { url: "https://new.example.com", headers: { key: "val" } },
    })
    expect(result.config!.url).toBe("https://new.example.com")
  })

  it("rejects wrong type for name (number)", () => {
    const result = UpdateMCPServerRequestSchema.safeParse({ name: 123 })
    expect(result.success).toBe(false)
  })

  it("rejects wrong type for enabled (string)", () => {
    const result = UpdateMCPServerRequestSchema.safeParse({ enabled: "yes" })
    expect(result.success).toBe(false)
  })

  it("rejects null input", () => {
    const result = UpdateMCPServerRequestSchema.safeParse(null)
    expect(result.success).toBe(false)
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
  // listMCPServers
  // --------------------------------------------------------------------------

  describe("listMCPServers", () => {
    it("calls fetchDittoAPI with correct URL and schema", async () => {
      mockFetchDittoAPI.mockResolvedValue({ ok: { servers: [] } })

      await listMCPServers()

      expect(mockFetchDittoAPI).toHaveBeenCalledOnce()
      const [url, schema] = mockFetchDittoAPI.mock.calls[0]
      expect(url).toBe("/api/v2/mcp/servers")
      expect(schema).toBe(MCPServerListResponseSchema)
    })

    it("returns the result from fetchDittoAPI", async () => {
      const response = { ok: { servers: [makeMCPServer()] } }
      mockFetchDittoAPI.mockResolvedValue(response)

      const result = await listMCPServers()
      expect(result).toEqual(response)
    })

    it("returns error result on failure", async () => {
      mockFetchDittoAPI.mockResolvedValue({ err: "Network error" })

      const result = await listMCPServers()
      expect(result).toEqual({ err: "Network error" })
    })

    it("does not pass any options (GET by default)", async () => {
      mockFetchDittoAPI.mockResolvedValue({ ok: { servers: [] } })

      await listMCPServers()

      expect(mockFetchDittoAPI).toHaveBeenCalledWith(
        "/api/v2/mcp/servers",
        MCPServerListResponseSchema
      )
    })
  })

  // --------------------------------------------------------------------------
  // createMCPServer
  // --------------------------------------------------------------------------

  describe("createMCPServer", () => {
    it("calls fetchDittoAPI with POST method and request body", async () => {
      const request = {
        name: "New Server",
        transport: "sse" as const,
        config: { url: "https://example.com" },
        enabled: true,
      }
      mockFetchDittoAPI.mockResolvedValue({ ok: makeMCPServer() })

      await createMCPServer(request)

      expect(mockFetchDittoAPI).toHaveBeenCalledOnce()
      const [url, schema, options] = mockFetchDittoAPI.mock.calls[0]
      expect(url).toBe("/api/v2/mcp/servers")
      expect(schema).toBe(MCPServerSchema)
      expect(options).toEqual({ method: "POST", body: request })
    })

    it("returns the created server", async () => {
      const server = makeMCPServer({ name: "Created" })
      mockFetchDittoAPI.mockResolvedValue({ ok: server })

      const result = await createMCPServer({
        name: "Created",
        transport: "sse",
        config: {},
        enabled: true,
      })
      expect(result).toEqual({ ok: server })
    })

    it("returns error result on failure", async () => {
      mockFetchDittoAPI.mockResolvedValue({ err: "Create failed" })

      const result = await createMCPServer({
        name: "Test",
        transport: "sse",
        config: {},
        enabled: true,
      })
      expect(result).toEqual({ err: "Create failed" })
    })
  })

  // --------------------------------------------------------------------------
  // getMCPServer
  // --------------------------------------------------------------------------

  describe("getMCPServer", () => {
    it("calls fetchDittoAPI with correct URL including server ID", async () => {
      mockFetchDittoAPI.mockResolvedValue({ ok: makeMCPServer() })

      await getMCPServer("server-abc")

      expect(mockFetchDittoAPI).toHaveBeenCalledOnce()
      const [url, schema] = mockFetchDittoAPI.mock.calls[0]
      expect(url).toBe("/api/v2/mcp/servers/server-abc")
      expect(schema).toBe(MCPServerSchema)
    })

    it("returns the server", async () => {
      const server = makeMCPServer({ id: "s1" })
      mockFetchDittoAPI.mockResolvedValue({ ok: server })

      const result = await getMCPServer("s1")
      expect(result).toEqual({ ok: server })
    })

    it("returns error result on failure", async () => {
      mockFetchDittoAPI.mockResolvedValue({ err: "Not found" })

      const result = await getMCPServer("nonexistent")
      expect(result).toEqual({ err: "Not found" })
    })

    it("encodes the server ID in the URL path", async () => {
      mockFetchDittoAPI.mockResolvedValue({ ok: makeMCPServer() })

      await getMCPServer("id-with-special")

      const [url] = mockFetchDittoAPI.mock.calls[0]
      expect(url).toBe("/api/v2/mcp/servers/id-with-special")
    })
  })

  // --------------------------------------------------------------------------
  // updateMCPServer
  // --------------------------------------------------------------------------

  describe("updateMCPServer", () => {
    it("calls fetchDittoAPI with PATCH method and server ID", async () => {
      mockFetchDittoAPI.mockResolvedValue({ ok: makeMCPServer() })

      await updateMCPServer("server-1", { name: "Updated" })

      expect(mockFetchDittoAPI).toHaveBeenCalledOnce()
      const [url, schema, options] = mockFetchDittoAPI.mock.calls[0]
      expect(url).toBe("/api/v2/mcp/servers/server-1")
      expect(schema).toBe(MCPServerSchema)
      expect(options).toEqual({
        method: "PATCH",
        body: { name: "Updated" },
      })
    })

    it("sends name update in body", async () => {
      mockFetchDittoAPI.mockResolvedValue({ ok: makeMCPServer() })

      await updateMCPServer("s1", { name: "New Name" })

      const [, , options] = mockFetchDittoAPI.mock.calls[0]
      expect(options.body).toEqual({ name: "New Name" })
    })

    it("sends enabled update in body", async () => {
      mockFetchDittoAPI.mockResolvedValue({ ok: makeMCPServer() })

      await updateMCPServer("s1", { enabled: false })

      const [, , options] = mockFetchDittoAPI.mock.calls[0]
      expect(options.body).toEqual({ enabled: false })
    })

    it("sends multiple fields in body", async () => {
      mockFetchDittoAPI.mockResolvedValue({ ok: makeMCPServer() })

      const request = {
        name: "Updated",
        description: "New desc",
        enabled: true,
      }
      await updateMCPServer("s1", request)

      const [, , options] = mockFetchDittoAPI.mock.calls[0]
      expect(options.body).toEqual(request)
    })

    it("sends empty updates object", async () => {
      mockFetchDittoAPI.mockResolvedValue({ ok: makeMCPServer() })

      await updateMCPServer("s1", {})

      const [, , options] = mockFetchDittoAPI.mock.calls[0]
      expect(options.body).toEqual({})
    })

    it("returns the updated server", async () => {
      const updated = makeMCPServer({ name: "Updated" })
      mockFetchDittoAPI.mockResolvedValue({ ok: updated })

      const result = await updateMCPServer("s1", { name: "Updated" })
      expect(result).toEqual({ ok: updated })
    })

    it("returns error result on failure", async () => {
      mockFetchDittoAPI.mockResolvedValue({ err: "Update failed" })

      const result = await updateMCPServer("s1", { name: "x" })
      expect(result).toEqual({ err: "Update failed" })
    })
  })

  // --------------------------------------------------------------------------
  // deleteMCPServer
  // --------------------------------------------------------------------------

  describe("deleteMCPServer", () => {
    it("calls fetchDittoAPI with DELETE method and server ID", async () => {
      mockFetchDittoAPI.mockResolvedValue({
        ok: { success: true, message: "Deleted" },
      })

      await deleteMCPServer("server-99")

      expect(mockFetchDittoAPI).toHaveBeenCalledOnce()
      const [url, schema, options] = mockFetchDittoAPI.mock.calls[0]
      expect(url).toBe("/api/v2/mcp/servers/server-99")
      expect(options).toEqual({ method: "DELETE" })
      // The schema is an inline z.object, just verify it works
      const validResult = schema.safeParse({
        success: true,
        message: "Deleted",
      })
      expect(validResult.success).toBe(true)
    })

    it("returns success result", async () => {
      const response = { ok: { success: true, message: "Server deleted" } }
      mockFetchDittoAPI.mockResolvedValue(response)

      const result = await deleteMCPServer("s1")
      expect(result).toEqual(response)
    })

    it("returns error result on failure", async () => {
      mockFetchDittoAPI.mockResolvedValue({ err: "Delete failed" })

      const result = await deleteMCPServer("s1")
      expect(result).toEqual({ err: "Delete failed" })
    })

    it("uses inline schema that validates success/message shape", async () => {
      mockFetchDittoAPI.mockResolvedValue({
        ok: { success: true, message: "ok" },
      })

      await deleteMCPServer("s1")

      const [, schema] = mockFetchDittoAPI.mock.calls[0]
      // Valid input
      expect(schema.safeParse({ success: true, message: "ok" }).success).toBe(
        true
      )
      // Invalid input
      expect(schema.safeParse({ success: "yes" }).success).toBe(false)
      expect(schema.safeParse({}).success).toBe(false)
    })
  })

  // --------------------------------------------------------------------------
  // listMCPServerTools
  // --------------------------------------------------------------------------

  describe("listMCPServerTools", () => {
    it("calls fetchDittoAPI with correct URL including server ID and /tools", async () => {
      mockFetchDittoAPI.mockResolvedValue({ ok: { tools: [] } })

      await listMCPServerTools("server-abc")

      expect(mockFetchDittoAPI).toHaveBeenCalledOnce()
      const [url, schema] = mockFetchDittoAPI.mock.calls[0]
      expect(url).toBe("/api/v2/mcp/servers/server-abc/tools")
      expect(schema).toBe(MCPServerToolsResponseSchema)
    })

    it("returns tools response", async () => {
      const response = { ok: { tools: [makeMCPTool()] } }
      mockFetchDittoAPI.mockResolvedValue(response)

      const result = await listMCPServerTools("s1")
      expect(result).toEqual(response)
    })

    it("returns empty tools array", async () => {
      const response = { ok: { tools: [] } }
      mockFetchDittoAPI.mockResolvedValue(response)

      const result = await listMCPServerTools("s1")
      expect(result).toEqual(response)
    })

    it("returns error result on failure", async () => {
      mockFetchDittoAPI.mockResolvedValue({ err: "Server not found" })

      const result = await listMCPServerTools("nonexistent")
      expect(result).toEqual({ err: "Server not found" })
    })

    it("does not pass any options (GET by default)", async () => {
      mockFetchDittoAPI.mockResolvedValue({ ok: { tools: [] } })

      await listMCPServerTools("s1")

      expect(mockFetchDittoAPI).toHaveBeenCalledWith(
        "/api/v2/mcp/servers/s1/tools",
        MCPServerToolsResponseSchema
      )
    })
  })
})

// ============================================================================
// OAuth
// ============================================================================

describe("MCPServerConfigSchema auth_type", () => {
  it("parses config with auth_type oauth", () => {
    const result = MCPServerConfigSchema.safeParse({
      url: "https://mcp.example.com",
      auth_type: "oauth",
    })
    expect(result.success).toBe(true)
  })

  it("parses config with auth_type headers", () => {
    const result = MCPServerConfigSchema.safeParse({
      url: "https://mcp.example.com",
      headers: { "X-API-Key": "k" },
      auth_type: "headers",
    })
    expect(result.success).toBe(true)
  })

  it("rejects unknown auth_type", () => {
    const result = MCPServerConfigSchema.safeParse({
      url: "https://mcp.example.com",
      auth_type: "basic",
    })
    expect(result.success).toBe(false)
  })
})

describe("MCPServerSchema oauth_status", () => {
  it.each(["not_connected", "connected", "expired"] as const)(
    "parses oauth_status %s",
    (status) => {
      const result = MCPServerSchema.safeParse(
        makeMCPServer({
          config: { url: "https://mcp.example.com", auth_type: "oauth" },
          oauth_status: status,
        })
      )
      expect(result.success).toBe(true)
    }
  )

  it("rejects unknown oauth_status", () => {
    const result = MCPServerSchema.safeParse({
      ...makeMCPServer(),
      oauth_status: "pending",
    })
    expect(result.success).toBe(false)
  })
})

describe("startMCPServerOAuth", () => {
  beforeEach(() => {
    mockFetchDittoAPI.mockReset()
  })

  it("POSTs to the oauth start endpoint", async () => {
    mockFetchDittoAPI.mockResolvedValue({
      ok: { authorization_url: "https://as.example.com/authorize?x=1" },
    })

    const result = await startMCPServerOAuth("server-abc")

    expect(mockFetchDittoAPI).toHaveBeenCalledWith(
      "/api/v2/mcp/servers/server-abc/oauth/start",
      StartMCPServerOAuthResponseSchema,
      { method: "POST", credentials: "include" }
    )
    expect(result).toEqual({
      ok: { authorization_url: "https://as.example.com/authorize?x=1" },
    })
  })

  it("returns error result on failure", async () => {
    mockFetchDittoAPI.mockResolvedValue({ err: "registration failed" })

    const result = await startMCPServerOAuth("s1")
    expect(result).toEqual({ err: "registration failed" })
  })

  it("offers a loopback port in the body when the caller has one", async () => {
    mockFetchDittoAPI.mockResolvedValue({ ok: { authorization_url: "x" } })
    await startMCPServerOAuth("s1", { loopbackPort: 53682 })
    expect(mockFetchDittoAPI).toHaveBeenCalledWith(
      "/api/v2/mcp/servers/s1/oauth/start",
      StartMCPServerOAuthResponseSchema,
      {
        method: "POST",
        body: { loopback_port: 53682 },
        credentials: "include",
      }
    )
  })

  it("reads the redirect mode, defaulting to web", () => {
    expect(
      StartMCPServerOAuthResponseSchema.parse({ authorization_url: "x" })
        .redirect_mode
    ).toBe("web")
    expect(
      StartMCPServerOAuthResponseSchema.parse({
        authorization_url: "x",
        redirect_mode: "paste",
        redirect_uri: "http://127.0.0.1:53682/callback",
      })
    ).toEqual({
      authorization_url: "x",
      redirect_mode: "paste",
      redirect_uri: "http://127.0.0.1:53682/callback",
    })
    // An unknown mode is refused, not treated as web.
    expect(
      StartMCPServerOAuthResponseSchema.safeParse({
        authorization_url: "x",
        redirect_mode: "something-new",
      }).success
    ).toBe(false)
    // A relay mode without the address to listen on or paste is refused.
    for (const mode of ["loopback", "paste"])
      for (const redirect_uri of [undefined, ""])
        expect(
          StartMCPServerOAuthResponseSchema.safeParse({
            authorization_url: "x",
            redirect_mode: mode,
            redirect_uri,
          }).success
        ).toBe(false)
  })
})

describe("completeMCPServerOAuth", () => {
  beforeEach(() => {
    mockFetchDittoAPI.mockReset()
  })

  it("POSTs the pasted address, scoped to an organization when given", async () => {
    mockFetchDittoAPI.mockResolvedValue({ ok: { success: true } })
    await completeMCPServerOAuth(
      "http://127.0.0.1:53682/callback?code=c&state=s",
      {
        companyId: "co 1",
      }
    )
    expect(mockFetchDittoAPI).toHaveBeenCalledWith(
      "/api/v2/mcp/oauth/complete?company_id=co%201",
      CompleteMCPServerOAuthResponseSchema,
      {
        method: "POST",
        body: { url: "http://127.0.0.1:53682/callback?code=c&state=s" },
      }
    )
  })
})

describe("disconnectMCPServerOAuth", () => {
  beforeEach(() => {
    mockFetchDittoAPI.mockReset()
  })

  it("DELETEs the oauth connection", async () => {
    mockFetchDittoAPI.mockResolvedValue({
      ok: { success: true, message: "MCP server OAuth disconnected" },
    })

    const result = await disconnectMCPServerOAuth("server-abc")

    expect(mockFetchDittoAPI).toHaveBeenCalledOnce()
    const [url, , options] = mockFetchDittoAPI.mock.calls[0]
    expect(url).toBe("/api/v2/mcp/servers/server-abc/oauth")
    expect(options).toEqual({ method: "DELETE" })
    expect(result).toEqual({
      ok: { success: true, message: "MCP server OAuth disconnected" },
    })
  })

  it("returns error result on failure", async () => {
    mockFetchDittoAPI.mockResolvedValue({ err: "not found" })

    const result = await disconnectMCPServerOAuth("nonexistent")
    expect(result).toEqual({ err: "not found" })
  })
})
