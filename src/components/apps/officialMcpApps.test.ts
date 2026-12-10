import { describe, expect, it } from "vitest"
import type { MCPServer } from "@/api/mcpServers"
import {
  BrandedConnectorSchema,
  BrandedConnectorsResponseSchema,
} from "@/lib/brandedConnectorSchema"
import {
  findOfficialMcpServer,
  normalizeMcpServerURL,
  officialMcpAPIKey,
  officialMcpAppStatus,
  officialMcpKeyConfig,
  officialMcpKeyHelpURL,
  officialMcpKeyProblem,
  officialMcpServerRequest,
} from "./officialMcpApps"
import { FIXTURE_CONNECTORS as OFFICIAL_MCP_APPS } from "@/components/connectors/brandedConnectorsFixture"

const granola = OFFICIAL_MCP_APPS.find((app) => app.id === "granola")!

const server = (overrides: Partial<MCPServer> = {}): MCPServer => ({
  id: "srv-1",
  user_id: "u1",
  name: "Granola",
  transport: "sse",
  config: { url: "https://mcp.granola.ai/mcp", auth_type: "oauth" },
  enabled: true,
  created_at: new Date(0),
  updated_at: new Date(0),
  oauth_status: "connected",
  ...overrides,
})

describe("official MCP apps", () => {
  it("lists Granola's official server over https with unique slugs", () => {
    expect(granola).toBeDefined()
    expect(granola.url).toBe("https://mcp.granola.ai/mcp")
    for (const app of OFFICIAL_MCP_APPS) {
      expect(new URL(app.url).protocol).toBe("https:")
    }
    const slugs = OFFICIAL_MCP_APPS.map((app) => app.id)
    expect(new Set(slugs).size).toBe(slugs.length)
  })

  it.each([
    ["netlify", "Netlify", "https://netlify-mcp.netlify.app/mcp"],
    ["wispr-flow", "Wispr Flow", "https://api.wisprflow.ai/connect/mcp"],
    ["highlevel", "HighLevel", "https://services.leadconnectorhq.com/mcp/v2"],
    ["leadpoet", "Leadpoet", "https://leadpoet.com/mcp"],
  ])("lists %s's official server", (slug, name, url) => {
    const app = OFFICIAL_MCP_APPS.find((each) => each.id === slug)
    expect(app).toMatchObject({ name, url })
    expect(officialMcpServerRequest(app!)).toEqual({
      name,
      transport: "sse",
      config: { url, auth_type: "oauth" },
      enabled: true,
      metadata: { official_app: slug },
    })
  })

  it("leaves out vendors whose sign-in the backend cannot complete", () => {
    // Otter.ai's metadata names a different resource than its server URL and
    // Ramp's authorization endpoint carries a query (see officialMcpApps.ts).
    const hosts = OFFICIAL_MCP_APPS.map((app) => new URL(app.url).host)
    expect(hosts).not.toContain("mcp.otter.ai")
    expect(hosts).not.toContain("ramp-mcp-remote.ramp.com")
  })

  it("connects HighLevel through its OAuth MCP v2, not the token server", () => {
    // The un-versioned /mcp/ is HighLevel's Private Integration Token server;
    // the per-client paths refuse Ditto's registration (DITTO-2357).
    const highlevel = OFFICIAL_MCP_APPS.find((app) => app.id === "highlevel")!
    expect(new URL(highlevel.url).pathname).toBe("/mcp/v2")
    const pit = server({
      config: {
        url: "https://services.leadconnectorhq.com/mcp/",
        headers: { Authorization: "Bearer pit" },
      },
    })
    expect(findOfficialMcpServer(highlevel, [pit])).toBeUndefined()
  })

  it("creates an OAuth server, never a header one", () => {
    expect(officialMcpServerRequest(granola)).toEqual({
      name: "Granola",
      transport: "sse",
      config: { url: "https://mcp.granola.ai/mcp", auth_type: "oauth" },
      enabled: true,
      metadata: { official_app: "granola" },
    })
  })

  it("matches an existing server however its URL was typed", () => {
    expect(normalizeMcpServerURL(" https://MCP.Granola.ai/mcp/ ")).toBe(
      "https://mcp.granola.ai/mcp"
    )
    const typed = server({
      config: { url: "https://MCP.granola.ai/mcp/", auth_type: "oauth" },
    })
    expect(findOfficialMcpServer(granola, [typed])?.id).toBe("srv-1")
    expect(normalizeMcpServerURL("mcp.granola.ai/mcp")).toBe(
      "https://mcp.granola.ai/mcp"
    )
    expect(
      findOfficialMcpServer(granola, [
        server({ config: { url: "MCP.granola.ai/mcp/", auth_type: "oauth" } }),
      ])?.id
    ).toBe("srv-1")
    expect(normalizeMcpServerURL("ftp://mcp.granola.ai/mcp")).toBe(
      "ftp://mcp.granola.ai/mcp"
    )
    expect(
      findOfficialMcpServer(granola, [
        server({ config: { url: "https://mcp.granola.ai/other" } }),
      ])
    ).toBeUndefined()
  })

  it("prefers the connected OAuth server among duplicates", () => {
    const headers = server({
      id: "headers",
      config: { url: granola.url, auth_type: "headers" },
      oauth_status: undefined,
    })
    const expired = server({ id: "expired", oauth_status: "expired" })
    const connected = server({ id: "connected" })
    expect(
      findOfficialMcpServer(granola, [headers, expired, connected])?.id
    ).toBe("connected")
    expect(findOfficialMcpServer(granola, [headers, expired])?.id).toBe(
      "expired"
    )
  })

  it("reads connected only from a working OAuth sign-in", () => {
    expect(officialMcpAppStatus(undefined)).toBe("available")
    expect(officialMcpAppStatus(server())).toBe("connected")
    expect(
      officialMcpAppStatus(server({ oauth_status: "not_connected" }))
    ).toBe("available")
    expect(officialMcpAppStatus(server({ oauth_status: "expired" }))).toBe(
      "attention"
    )
    expect(officialMcpAppStatus(server({ enabled: false }))).toBe("attention")
    expect(
      officialMcpAppStatus(
        server({ config: { url: granola.url, auth_type: "headers" } })
      )
    ).toBe("attention")
  })

  describe("API-key connectors", () => {
    const optia = OFFICIAL_MCP_APPS.find((app) => app.auth === "api_key")!
    const spec = optia.api_key!
    const keyServer = (overrides: Partial<MCPServer> = {}): MCPServer =>
      server({
        id: "key-srv",
        name: optia.name,
        config: {
          url: optia.url,
          auth_type: "headers",
          headers: { Authorization: "Bearer optia_live_abc" },
        },
        oauth_status: undefined,
        connector: optia,
        ...overrides,
      })

    it("builds the header from the scheme and the key, with no OAuth", () => {
      expect(officialMcpServerRequest(optia, "optia_live_abc")).toEqual({
        name: optia.name,
        transport: "sse",
        config: {
          url: optia.url,
          auth_type: "headers",
          headers: { Authorization: "Bearer optia_live_abc" },
        },
        enabled: true,
        metadata: { official_app: optia.id },
      })
    })

    it("sends the bare key when the connector names no scheme", () => {
      const bare = { ...optia, api_key: { header: "X-API-Key", help: "" } }
      expect(officialMcpServerRequest(bare, "k1").config).toEqual({
        url: optia.url,
        auth_type: "headers",
        headers: { "X-API-Key": "k1" },
      })
    })

    it("never puts a key on an OAuth connector's server", () => {
      expect(
        officialMcpServerRequest(granola, "optia_live_abc").config
      ).toEqual({ url: granola.url, auth_type: "oauth" })
      expect(officialMcpAPIKey(granola)).toBeUndefined()
    })

    it.each([
      ["", "empty"],
      ["   ", "empty"],
      ["optia_live_a b", "whitespace"],
      ["optia_live_a\tb", "whitespace"],
      ["sk_live_abc", "prefix"],
      ["OPTIA_LIVE_abc", "prefix"],
      ["  optia_live_abc  ", undefined],
    ])("checks the key %j: %s", (key, problem) => {
      expect(officialMcpKeyProblem(spec, key)).toBe(problem)
    })

    it("accepts any key when the connector names no prefix", () => {
      expect(officialMcpKeyProblem({ header: "X-Key" }, "anything")).toBe(
        undefined
      )
    })

    it("replaces the key, keeping the URL and the other headers, and leaves OAuth", () => {
      const existing = keyServer({
        config: {
          url: "https://www.tryoptia.com/api/mcp",
          headers: { authorization: "Bearer old", "X-Trace": "1" },
          auth_type: "oauth",
        },
      })
      expect(
        officialMcpKeyConfig(optia, spec, " optia_live_new ", existing)
      ).toEqual({
        url: "https://www.tryoptia.com/api/mcp",
        auth_type: "headers",
        headers: { "X-Trace": "1", Authorization: "Bearer optia_live_new" },
      })
    })

    it("never writes a key to a plain http URL", () => {
      const insecure = keyServer({
        config: {
          url: "http://tryoptia.com/api/mcp",
          headers: { Authorization: "Bearer old" },
        },
      })
      expect(
        officialMcpKeyConfig(optia, spec, "optia_live_new", insecure).url
      ).toBe(optia.url)
      expect(optia.url.startsWith("https://")).toBe(true)
    })

    it("links only to an https help page", () => {
      expect(officialMcpKeyHelpURL(spec)).toBe("https://tryoptia.com/")
      for (const help_url of [
        "http://tryoptia.com",
        "javascript:alert(1)",
        "not a url",
        "",
      ])
        expect(officialMcpKeyHelpURL({ ...spec, help_url })).toBeUndefined()
    })

    it("is connected while on and sending a key, ignoring oauth_status", () => {
      expect(officialMcpAppStatus(keyServer(), optia)).toBe("connected")
      expect(
        officialMcpAppStatus(keyServer({ oauth_status: "expired" }), optia)
      ).toBe("connected")
      // The server row's own connector says how it connects.
      expect(officialMcpAppStatus(keyServer())).toBe("connected")
    })

    it.each([
      ["disabled", { enabled: false }],
      [
        "saved without a key",
        { config: { url: "https://tryoptia.com/api/mcp" } },
      ],
      [
        "sending an empty key",
        {
          config: {
            url: "https://tryoptia.com/api/mcp",
            headers: { Authorization: " " },
          },
        },
      ],
      [
        "set up for OAuth",
        {
          config: {
            url: "https://tryoptia.com/api/mcp",
            auth_type: "oauth" as const,
            headers: { Authorization: "Bearer optia_live_abc" },
          },
        },
      ],
      [
        "refused by the partner",
        {
          connection_health: {
            status: "unavailable",
            reason: "authorization is missing or expired",
          },
        },
      ],
    ])("needs attention when %s", (_, overrides) => {
      expect(officialMcpAppStatus(keyServer(overrides), optia)).toBe(
        "attention"
      )
    })

    it("stays connected through a failure that is not about the key", () => {
      expect(
        officialMcpAppStatus(
          keyServer({
            connection_health: {
              status: "unavailable",
              reason: "the server did not respond in time",
            },
          }),
          optia
        )
      ).toBe("connected")
    })

    it("prefers the server that sends a key", () => {
      const without = keyServer({ id: "a", config: { url: optia.url } })
      const withKey = keyServer({ id: "b" })
      expect(findOfficialMcpServer(optia, [without, withKey])?.id).toBe("b")
    })
  })

  describe("catalog parsing", () => {
    const entry = {
      id: "x",
      name: "X",
      description: "d",
      categories: [],
      url: "https://x.example/mcp",
      tools: { holds_undeclared_writes: false },
    }

    it("reads an entry without the API-key fields as before", () => {
      const parsed = BrandedConnectorSchema.parse({ ...entry, auth: "oauth" })
      expect(parsed.api_key).toBeUndefined()
      expect(parsed.skills).toBeUndefined()
      expect(officialMcpAPIKey(parsed)).toBeUndefined()
    })

    it("keeps the catalog when an entry has an unknown auth or a bad api_key", () => {
      const parsed = BrandedConnectorsResponseSchema.parse({
        connectors: [
          { ...entry, auth: "magic_link" },
          { ...entry, id: "y", auth: "api_key", api_key: { header: 7 } },
        ],
      }).connectors
      expect(parsed.map((each) => each.id)).toEqual(["x", "y"])
      expect(officialMcpAPIKey(parsed[0])).toBeUndefined()
      expect(parsed[1].api_key).toBeUndefined()
    })
  })
})
