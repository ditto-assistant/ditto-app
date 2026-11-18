import { describe, expect, it } from "vitest"
import type { MCPServer } from "@/api/mcpServers"
import {
  findOfficialMcpServer,
  normalizeMcpServerURL,
  officialMcpAppStatus,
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
})
