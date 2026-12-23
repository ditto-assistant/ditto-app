import { afterEach, describe, expect, it } from "vitest"
import { FIXTURE_CONNECTORS } from "@/components/connectors/brandedConnectorsFixture"
import {
  createSimulatorMcpServer,
  listSimulatorMcpServers,
  resetSimulatorMcpServers,
} from "./connectionsMcp"

afterEach(() => resetSimulatorMcpServers())

// As the backend does, every server response carries the branded connector
// its URL belongs to: the create response as well as the list.
describe("simulator branded connectors", () => {
  it.each(FIXTURE_CONNECTORS.map((c) => [c.id, c] as const))(
    "brands a %s server on create and in the list",
    (_, connector) => {
      const created = createSimulatorMcpServer({
        name: "anything",
        transport: "sse",
        config: { url: connector.url, auth_type: "oauth" },
        enabled: true,
      })
      expect(created?.connector?.id).toBe(connector.id)
      expect(created?.connector?.logo_url).toBeUndefined()
      expect(listSimulatorMcpServers()[0]?.connector?.id).toBe(connector.id)
    }
  )

  it("leaves a custom server unbranded", () => {
    const created = createSimulatorMcpServer({
      name: "custom",
      transport: "sse",
      config: { url: "https://mcp.example.com/mcp" },
      enabled: true,
    })
    expect(created?.connector).toBeUndefined()
  })
})
