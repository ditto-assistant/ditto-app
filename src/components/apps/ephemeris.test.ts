import { describe, expect, it } from "vitest"
import { EPHEMERIS_URL, ephemerisRequest, isEphemerisServer } from "./ephemeris"
import { MCPServerSchema } from "@/api/mcpServers"

describe("managed Ephemeris connection", () => {
  it("uses encrypted server-side header configuration and the template namespace", () => {
    const request = ephemerisRequest("  pc_live_fixture  ")
    expect(request.name).toBe("ephemeris")
    expect(request.transport).toBe("streamable_http")
    expect(request.config).toEqual({
      url: EPHEMERIS_URL,
      auth_type: "headers",
      headers: { Authorization: "Bearer pc_live_fixture" },
    })
    expect(request.description).not.toContain("pc_live_fixture")
    expect(JSON.stringify(request.metadata)).not.toContain("pc_live_fixture")
  })
  it("reads streamable connections and does not adopt an arbitrary custom namespace", () => {
    const server = MCPServerSchema.parse({
      ...ephemerisRequest("fixture"),
      id: "s",
      user_id: "u",
      created_at: "2026-10-09T00:00:00Z",
      updated_at: "2026-10-09T00:00:00Z",
    })
    expect(isEphemerisServer(server)).toBe(true)
    expect(isEphemerisServer({ ...server, metadata: {} })).toBe(false)
    expect(
      isEphemerisServer({ ...server, config: { url: EPHEMERIS_URL + ".evil" } })
    ).toBe(false)
  })
})
