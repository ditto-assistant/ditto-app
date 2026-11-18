/// <reference lib="dom" />
import { cleanup, fireEvent, render, screen } from "@solidjs/testing-library"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import type { MCPServer } from "@/api/mcpServers"
import { FIXTURE_CONNECTORS } from "@/components/connectors/brandedConnectorsFixture"
import BrandedConnectorDialog from "./BrandedConnectorDialog"
import { officialMcpAppStatus } from "./officialMcpApps"

const mocks = vi.hoisted(() => ({
  showConfirmationDialog: vi.fn(),
  tools: { tools: [] as Array<{ name: string; description?: string }> },
}))

vi.mock("@/hooks/useConfirmationDialog", () => ({
  useConfirmationDialog: () => ({
    showConfirmationDialog: mocks.showConfirmationDialog,
  }),
}))
vi.mock("@/hooks/useMCPServers", () => ({
  useMCPServerTools: () => ({
    isPending: false,
    isError: false,
    isSuccess: true,
    get data() {
      return mocks.tools
    },
  }),
}))
vi.mock("@/lib/apiBase", () => ({
  getAPIBaseURL: () => "https://api.example.com",
}))

const handlers = {
  onOpenChange: vi.fn(),
  onConnect: vi.fn(),
  onSetEnabled: vi.fn(),
  onDisconnect: vi.fn(),
}

const serverFor = (
  connector: (typeof FIXTURE_CONNECTORS)[number],
  overrides: Partial<MCPServer> = {}
): MCPServer => ({
  id: `srv-${connector.id}`,
  user_id: "u1",
  name: "my renamed server",
  transport: "sse",
  config: { url: connector.url, auth_type: "oauth" },
  enabled: true,
  created_at: new Date(0),
  updated_at: new Date(0),
  oauth_status: "connected",
  connector,
  ...overrides,
})

const renderDialog = (
  connector: (typeof FIXTURE_CONNECTORS)[number],
  servers: MCPServer[],
  busy = false
) =>
  render(() => (
    <BrandedConnectorDialog
      app={connector}
      servers={servers}
      status={officialMcpAppStatus(servers[0])}
      busy={busy}
      {...handlers}
    />
  ))

beforeEach(() => {
  vi.clearAllMocks()
  mocks.tools = { tools: [] }
})
afterEach(cleanup)

// Every connector the backend registry serves is managed as its own app on
// Connectors: its name, logo and copy, never a server's name or URL.
describe("BrandedConnectorDialog", () => {
  it.each(FIXTURE_CONNECTORS.map((c) => [c.id, c] as const))(
    "manages %s as the partner's app",
    (_, connector) => {
      mocks.tools = {
        tools: [{ name: "search_things", description: "Finds things" }],
      }
      renderDialog(connector, [serverFor(connector)])
      const dialog = screen.getByRole("dialog")
      expect(dialog).toHaveTextContent(connector.name)
      expect(dialog).toHaveTextContent(connector.description)
      expect(dialog).not.toHaveTextContent("my renamed server")
      expect(dialog).not.toHaveTextContent(connector.url)
      expect(dialog).not.toHaveTextContent(/MCP/)
      if (connector.logo_url)
        expect(
          dialog.querySelector(
            `img[src="https://api.example.com${connector.logo_url}"]`
          )
        ).not.toBeNull()
      expect(screen.getByText("search_things")).toBeInTheDocument()
      expect(
        screen.getByText(
          `Signed in. Ditto can use ${connector.name} in your chats.`
        )
      ).toBeInTheDocument()
    }
  )

  const [connector] = FIXTURE_CONNECTORS

  it("offers to connect when the person has no connection yet", async () => {
    renderDialog(connector, [])
    await fireEvent.click(
      screen.getByRole("button", { name: `Connect ${connector.name}` })
    )
    expect(handlers.onConnect).toHaveBeenCalledWith()
  })

  it("signs in again to an expired connection", async () => {
    const server = serverFor(connector, { oauth_status: "expired" })
    renderDialog(connector, [server])
    expect(
      screen.getByText(
        `Sign-in expired. Sign in again to keep using ${connector.name}.`
      )
    ).toBeInTheDocument()
    await fireEvent.click(screen.getByRole("button", { name: "Sign in again" }))
    expect(handlers.onConnect).toHaveBeenCalledWith(server)
  })

  it("turns the app off", async () => {
    const server = serverFor(connector)
    renderDialog(connector, [server])
    await fireEvent.click(
      screen.getByRole("switch", { name: `Let Ditto use ${connector.name}` })
    )
    expect(handlers.onSetEnabled).toHaveBeenCalledWith(server, false)
  })

  it("labels the switch with what it is set to", () => {
    renderDialog(connector, [serverFor(connector, { enabled: false })])
    expect(screen.getByText("Off")).toBeInTheDocument()
    expect(screen.queryByText("On")).toBeNull()
  })

  it("asks before disconnecting, then removes the connection", async () => {
    const server = serverFor(connector)
    renderDialog(connector, [server])
    await fireEvent.click(
      screen.getByRole("button", { name: `Disconnect ${connector.name}` })
    )
    expect(handlers.onDisconnect).not.toHaveBeenCalled()
    const [[confirm]] = mocks.showConfirmationDialog.mock.calls
    expect(confirm.title).toBe(`Disconnect ${connector.name}?`)
    confirm.onConfirm()
    expect(handlers.onDisconnect).toHaveBeenCalledWith(server)
  })

  it("explains a connection saved without sign-in and offers only to remove it", () => {
    renderDialog(connector, [
      serverFor(connector, {
        config: { url: connector.url, auth_type: "headers" },
        oauth_status: undefined,
      }),
    ])
    expect(
      screen.getByText(/was added without signing in to/)
    ).toBeInTheDocument()
    expect(screen.queryByRole("switch")).toBeNull()
    expect(screen.queryByRole("button", { name: /Sign in/ })).toBeNull()
    expect(
      screen.getByRole("button", { name: `Disconnect ${connector.name}` })
    ).toBeInTheDocument()
  })

  it("offers nothing else while a sign-in or disconnect is under way", () => {
    renderDialog(connector, [serverFor(connector)], true)
    expect(screen.getByRole("button", { name: "Sign in again" })).toBeDisabled()
    expect(
      screen.getByRole("button", { name: `Disconnect ${connector.name}` })
    ).toBeDisabled()
    expect(
      screen.getByRole("switch", { name: `Let Ditto use ${connector.name}` })
    ).toBeDisabled()
  })

  it("names each connection when the person has more than one", () => {
    renderDialog(connector, [
      serverFor(connector, { id: "a", name: "Work" }),
      serverFor(connector, { id: "b", name: "Personal" }),
    ])
    expect(screen.getByRole("region", { name: "Work" })).toBeInTheDocument()
    expect(screen.getByRole("region", { name: "Personal" })).toBeInTheDocument()
  })
})
