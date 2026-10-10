import { afterEach, describe, expect, it } from "vitest"
import {
  createSimulatorMcpServer,
  listSimulatorMcpServers,
  mcpServerRoutes,
  resetSimulatorMcpServers,
} from "./connectionsMcp"
import { createRouter } from "./router"

const handle = createRouter(mcpServerRoutes)
afterEach(resetSimulatorMcpServers)

describe("Ephemeris simulator validation", () => {
  it("returns key guidance rather than a Ditto sign-in error for either wrong-key route", () => {
    const server = createSimulatorMcpServer({
      name: "ephemeris",
      enabled: true,
      transport: "streamable_http",
      config: {
        url: "https://ephemeris.cascade.industries/api/mcp",
        headers: { Authorization: "Bearer wrong-key" },
      },
    })!
    for (const [url, body] of [
      ["/api/v2/mcp/ephemeris/validate", { api_key: "wrong-key" }],
      [`/api/v2/mcp/servers/${server.id}/ephemeris/validate`, {}],
    ] as const) {
      const response = handle(url, "POST", body)
      expect(response?.status).toBe(400)
      expect(response?.body).toMatchObject({
        message: "Use the simulator-only key pc_live_simulator.",
      })
    }
  })
  it("validates a candidate without writing a connection", () => {
    const before = listSimulatorMcpServers()
    expect(
      handle("/api/v2/mcp/ephemeris/validate", "POST", {
        api_key: "pc_live_simulator",
      })?.body
    ).toEqual({ connected: true })
    expect(listSimulatorMcpServers()).toEqual(before)
  })
})
