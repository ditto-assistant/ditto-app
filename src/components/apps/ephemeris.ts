import type { CreateMCPServerRequest, MCPServer } from "@/api/mcpServers"

export const EPHEMERIS_URL = "https://ephemeris.cascade.industries/api/mcp"
export const EPHEMERIS_NAME = "Cascade Ephemeris"

export function isEphemerisServer(server: MCPServer) {
  return (
    server.metadata?.integration === "ephemeris" &&
    server.config.url?.replace(/\/+$/, "") === EPHEMERIS_URL
  )
}

// The fixed name establishes ephemeris__* for the shared template catalog.
export function ephemerisRequest(key: string): CreateMCPServerRequest {
  return {
    name: "ephemeris",
    description: "Cascade Ephemeris probabilistic time-series forecasting",
    transport: "streamable_http",
    enabled: true,
    config: {
      url: EPHEMERIS_URL,
      auth_type: "headers",
      headers: { Authorization: `Bearer ${key.trim()}` },
    },
    metadata: { integration: "ephemeris" },
  }
}
