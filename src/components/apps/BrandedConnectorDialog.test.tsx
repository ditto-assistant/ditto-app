/// <reference lib="dom" />
import {
  cleanup,
  fireEvent,
  render,
  screen,
  within,
} from "@solidjs/testing-library"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import type { MCPServer } from "@/api/mcpServers"
import { FIXTURE_CONNECTORS } from "@/components/connectors/brandedConnectorsFixture"
import BrandedConnectorDialog from "./BrandedConnectorDialog"
import { officialMcpAppStatus } from "./officialMcpApps"

const mocks = vi.hoisted(() => ({
  showConfirmationDialog: vi.fn(),
  tools: { tools: [] as Array<{ name: string; description?: string }> },
}))

vi.mock("@/components/apps/ConnectionReach", () => ({
  AccountReach: (props: { mcp?: boolean }) => (
    <p data-testid={props.mcp ? "mcp-reach" : "account-reach"} />
  ),
  HistoryReach: (props: { app: string }) => (
    <p data-testid="history-reach">{props.app}</p>
  ),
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
  onSubmitKey: vi.fn(),
  onCancelKey: vi.fn(),
}

// A working connection: signed in, or (an API-key app) sending a key.
const serverFor = (
  connector: (typeof FIXTURE_CONNECTORS)[number],
  overrides: Partial<MCPServer> = {}
): MCPServer => ({
  id: `srv-${connector.id}`,
  user_id: "u1",
  name: "my renamed server",
  transport: "sse",
  ...(connector.api_key
    ? {
        config: {
          url: connector.url,
          headers: { [connector.api_key.header]: "Bearer optia_live_abc" },
        },
      }
    : {
        config: { url: connector.url, auth_type: "oauth" as const },
        oauth_status: "connected" as const,
      }),
  enabled: true,
  created_at: new Date(0),
  updated_at: new Date(0),
  connector,
  ...overrides,
})

const renderDialog = (
  connector: (typeof FIXTURE_CONNECTORS)[number],
  servers: MCPServer[],
  busy = false,
  keyEntry?: { replacing: boolean }
) =>
  render(() => (
    <BrandedConnectorDialog
      app={connector}
      servers={servers}
      status={officialMcpAppStatus(servers[0], connector)}
      busy={busy}
      keyEntry={keyEntry}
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
      expect(within(dialog).getByTestId("mcp-reach")).toBeInTheDocument()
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
          connector.api_key
            ? `Connected with your API key. Ditto can use ${connector.name} in your chats.`
            : `Signed in. Ditto can use ${connector.name} in your chats.`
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

  it("offers sign-in, never a key, for an OAuth app", () => {
    renderDialog(connector, [serverFor(connector)], false, { replacing: false })
    expect(screen.queryByLabelText(/API key/)).toBeNull()
    expect(screen.queryByRole("button", { name: /key/ })).toBeNull()
    expect(screen.getByRole("button", { name: "Sign in again" })).toBeEnabled()
  })

  describe("an API-key app", () => {
    const optia = FIXTURE_CONNECTORS.find((c) => c.auth === "api_key")!
    const keyField = () =>
      screen.getByLabelText(`${optia.name} API key`) as HTMLInputElement

    it("asks for the key in a password field that is never echoed", () => {
      renderDialog(optia, [], false, { replacing: false })
      const field = keyField()
      expect(field.type).toBe("password")
      expect(field.getAttribute("autocomplete")).toBe("new-password")
      expect(
        screen.getByText(optia.api_key!.help!, { exact: false })
      ).toBeInTheDocument()
      const link = screen.getByRole("link", { name: `Open ${optia.name}` })
      expect(link.getAttribute("href")).toBe("https://tryoptia.com/")
      expect(link.getAttribute("rel")).toContain("noopener")
      expect(link.getAttribute("target")).toBe("_blank")
    })

    it("describes the field by its help link when there is no help text", () => {
      renderDialog(
        { ...optia, api_key: { ...optia.api_key!, help: undefined } },
        [],
        false,
        { replacing: false }
      )
      const link = screen.getByRole("link", { name: `Open ${optia.name}` })
      const describedBy = keyField().getAttribute("aria-describedby") ?? ""
      const help = link.closest("p")
      expect(help?.id).toBeTruthy()
      expect(describedBy.split(" ")).toContain(help!.id)
    })

    it("links nowhere when the help page is not https", () => {
      renderDialog(
        {
          ...optia,
          api_key: { ...optia.api_key!, help_url: "http://x.example" },
        },
        [],
        false,
        { replacing: false }
      )
      expect(screen.queryByRole("link")).toBeNull()
    })

    it.each([
      ["sk_live_abc", `${optia.name} keys start with optia_live_.`],
      ["", `Paste your ${optia.name} API key.`],
      ["   ", `Paste your ${optia.name} API key.`],
      ["optia_live_a b", "API keys have no spaces. Copy the key again."],
    ])("refuses %j and says why", async (key, error) => {
      renderDialog(optia, [], false, { replacing: false })
      fireEvent.input(keyField(), { target: { value: key } })
      await fireEvent.click(screen.getByRole("button", { name: "Connect" }))
      expect(await screen.findByRole("alert")).toHaveTextContent(error)
      expect(keyField().getAttribute("aria-invalid")).toBe("true")
      expect(handlers.onSubmitKey).not.toHaveBeenCalled()
    })

    it("sends the trimmed key and empties the field", async () => {
      handlers.onSubmitKey.mockResolvedValue(true)
      renderDialog(optia, [], false, { replacing: false })
      fireEvent.input(keyField(), { target: { value: " optia_live_abc " } })
      await fireEvent.click(screen.getByRole("button", { name: "Connect" }))
      expect(handlers.onSubmitKey).toHaveBeenCalledWith("optia_live_abc")
      await vi.waitFor(() => expect(keyField().value).toBe(""))
      expect(document.body.textContent).not.toContain("optia_live_abc")
    })

    it("keeps the key in the field when saving it fails", async () => {
      handlers.onSubmitKey.mockResolvedValue(false)
      renderDialog(optia, [], false, { replacing: false })
      fireEvent.input(keyField(), { target: { value: "optia_live_abc" } })
      await fireEvent.click(screen.getByRole("button", { name: "Connect" }))
      expect(handlers.onSubmitKey).toHaveBeenCalledWith("optia_live_abc")
      await Promise.resolve()
      await Promise.resolve()
      expect(keyField().value).toBe("optia_live_abc")
      await vi.waitFor(() => expect(document.activeElement).toBe(keyField()))
    })

    it("explains, rather than offering Connect, when the key spec is unreadable", () => {
      renderDialog({ ...optia, api_key: undefined }, [], false, undefined)
      expect(
        screen.queryByRole("button", { name: `Connect ${optia.name}` })
      ).toBeNull()
      expect(
        screen.getByText(
          `${optia.name} needs an API key, but its setup details aren't available right now. Try again later.`
        )
      ).toBeInTheDocument()
    })

    it("keeps the key and raises nothing when saving it throws", async () => {
      handlers.onSubmitKey.mockRejectedValue(new Error("network"))
      renderDialog(optia, [], false, { replacing: false })
      fireEvent.input(keyField(), { target: { value: "optia_live_abc" } })
      await fireEvent.click(screen.getByRole("button", { name: "Connect" }))
      await Promise.resolve()
      await Promise.resolve()
      expect(keyField().value).toBe("optia_live_abc")
    })

    it("moves focus to the key field when the form opens", async () => {
      renderDialog(optia, [], false, { replacing: false })
      await vi.waitFor(() => expect(document.activeElement).toBe(keyField()))
    })

    it("empties the field on cancel", async () => {
      renderDialog(optia, [serverFor(optia)], false, { replacing: true })
      fireEvent.input(keyField(), { target: { value: "optia_live_abc" } })
      await fireEvent.click(screen.getByRole("button", { name: "Cancel" }))
      expect(keyField().value).toBe("")
      expect(handlers.onCancelKey).toHaveBeenCalled()
      expect(handlers.onSubmitKey).not.toHaveBeenCalled()
    })

    it("says a replacement replaces the key", () => {
      renderDialog(optia, [serverFor(optia)], false, { replacing: true })
      expect(
        screen.getByText(/It replaces the key Ditto uses now/)
      ).toBeInTheDocument()
      expect(screen.getByRole("button", { name: "Save key" })).toBeEnabled()
    })

    it("offers to replace the key of a connection, with no sign-in", async () => {
      const server = serverFor(optia)
      renderDialog(optia, [server])
      expect(screen.queryByRole("button", { name: /Sign in/ })).toBeNull()
      await fireEvent.click(screen.getByRole("button", { name: "Replace key" }))
      expect(handlers.onConnect).toHaveBeenCalledWith(server)
      expect(
        screen.getByRole("switch", { name: `Let Ditto use ${optia.name}` })
      ).toBeInTheDocument()
    })

    it("asks for a key on a connection saved without one", () => {
      renderDialog(optia, [serverFor(optia, { config: { url: optia.url } })])
      expect(screen.getByText(/No API key saved yet/)).toBeInTheDocument()
      expect(screen.getByRole("button", { name: "Add key" })).toBeEnabled()
    })

    it("says when the partner refused the key", () => {
      renderDialog(optia, [
        serverFor(optia, {
          connection_health: {
            status: "unavailable",
            reason: "authorization is missing or expired",
          },
        }),
      ])
      expect(
        screen.getByText(
          `${optia.name} didn't accept this key. Replace it to keep using ${optia.name}.`
        )
      ).toBeInTheDocument()
    })

    it("mentions the skills it brings before connecting", () => {
      renderDialog(optia, [])
      expect(
        screen.getByText(
          optia.skills?.length === 1
            ? "Includes 1 skill for agents."
            : `Includes ${optia.skills?.length} skills for agents.`
        )
      ).toBeInTheDocument()
    })

    it("forgets the key on disconnect, in so many words", async () => {
      renderDialog(optia, [serverFor(optia)])
      await fireEvent.click(
        screen.getByRole("button", { name: `Disconnect ${optia.name}` })
      )
      const [[confirm]] = mocks.showConfirmationDialog.mock.calls
      expect(confirm.content).toContain("forgets your API key")
    })
  })
})
