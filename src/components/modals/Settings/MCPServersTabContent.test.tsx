import { readFileSync } from "node:fs"
import { resolve } from "node:path"
import { createSignal, flush } from "solid-js"
/// <reference lib="dom" />
import { QueryClient, QueryClientProvider } from "@tanstack/solid-query"
import {
  cleanup,
  fireEvent,
  render,
  screen,
  within,
} from "@solidjs/testing-library"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import type { MCPServer } from "@/api/mcpServers"
import { DittoHTTPError } from "@/types/errors"
import MCPServersTabContent from "./MCPServersTabContent"
import { clearMCPReconnect, openMCPReconnect } from "@/lib/mcpReconnect"
import { FIXTURE_CONNECTORS } from "@/components/connectors/brandedConnectorsFixture"

const mocks = vi.hoisted(() => ({
  servers: [] as MCPServer[],
  listError: null as Error | null,
  createServer: vi.fn(),
  updateServer: vi.fn(),
  toggleServer: vi.fn(),
  deleteServer: vi.fn(),
  startOAuth: vi.fn(),
  disconnectOAuth: vi.fn(),
  refreshTools: vi.fn(),
  showConfirmationDialog: vi.fn(),
  refetch: vi.fn(),
  dataUpdatedAt: undefined as (() => number) | undefined,
  toastSuccess: vi.fn(),
  requestSettings: vi.fn(),
  requestConnectorManager: vi.fn(),
}))

vi.mock("@/components/apps/ConnectionReach", () => ({
  AccountReach: (props: { mcp?: boolean }) => (
    <p data-testid={props.mcp ? "mcp-reach" : "account-reach"} />
  ),
  HistoryReach: (props: { app: string }) => (
    <p data-testid="history-reach">{props.app}</p>
  ),
}))
vi.mock("@/hooks/useHomeScreen", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/hooks/useHomeScreen")>()),
  requestSettings: mocks.requestSettings,
}))

vi.mock("@/components/apps/connectorManagerRequest", () => ({
  requestConnectorManager: mocks.requestConnectorManager,
}))

const routerMocks = vi.hoisted(() => ({
  searchParams: {} as Record<string, string | undefined>,
  setSearchParams: vi.fn(),
}))

vi.mock("@solidjs/router", () => ({
  useSearchParams: () => [
    routerMocks.searchParams,
    routerMocks.setSearchParams,
  ],
}))

vi.mock("@/lib/toast", () => ({
  toast: { success: mocks.toastSuccess, error: vi.fn(), info: vi.fn() },
}))

vi.mock("@/hooks/useAuth", () => ({
  useAuth: () => ({
    isLoading: () => false,
    user: () => ({ uid: "test-user" }),
  }),
}))

vi.mock("@/hooks/useConfirmationDialog", () => ({
  useConfirmationDialog: () => ({
    showConfirmationDialog: mocks.showConfirmationDialog,
  }),
}))

vi.mock("@/hooks/useMCPServers", () => ({
  useMCPServersList: () => ({
    isLoading: false,
    isPending: false,
    get isError() {
      return mocks.listError !== null
    },
    get error() {
      return mocks.listError
    },
    get data() {
      return { servers: mocks.servers }
    },
    get dataUpdatedAt() {
      return mocks.dataUpdatedAt?.()
    },
    refetch: mocks.refetch,
  }),
  useMCPServerTools: () => ({
    isLoading: false,
    isPending: false,
    error: null,
    data: { tools: [] },
  }),
  useCreateMCPServer: () => ({
    isPending: false,
    mutate: mocks.createServer,
    mutateAsync: mocks.createServer,
  }),
  useUpdateMCPServer: () => ({
    isPending: false,
    mutate: mocks.toggleServer,
    mutateAsync: mocks.updateServer,
  }),
  useDeleteMCPServer: () => ({ mutate: mocks.deleteServer }),
  useStartMCPServerOAuth: () => ({
    isPending: false,
    mutate: mocks.startOAuth,
    mutateAsync: mocks.startOAuth,
  }),
  useDisconnectMCPServerOAuth: () => ({
    mutate: mocks.disconnectOAuth,
  }),
  useRefreshMCPServerTools: () => ({
    isPending: false,
    mutate: mocks.refreshTools,
    mutateAsync: mocks.refreshTools,
  }),
}))

vi.mock("@/lib/analytics", () => ({
  track: vi.fn(),
  ANALYTICS_DOMAIN: "test",
}))

vi.mock("@/lib/apiBase", () => ({
  getAPIBaseURL: () => "https://api.example.com",
}))

const makeServer = (overrides: Partial<MCPServer> = {}): MCPServer => ({
  id: "server-1",
  user_id: "test-user",
  name: "Test server",
  description: "A test MCP server",
  transport: "sse",
  config: { url: "https://mcp.example.com" },
  enabled: true,
  created_at: new Date("2026-08-01T12:00:00Z"),
  updated_at: new Date("2026-08-01T12:00:00Z"),
  last_used_at: null,
  ...overrides,
})

const renderTab = (queryClient = new QueryClient(), cached = true) => {
  // The tab keeps its rows in an effect-owned store fed from the authenticated
  // cache entry, so a background refresh cannot blank them (#2628). Seed the
  // same key the component reads.
  if (cached)
    queryClient.setQueryData(["mcpServers", "test-user"], {
      servers: mocks.servers,
    })
  return render(() => (
    <QueryClientProvider client={queryClient}>
      <MCPServersTabContent />
    </QueryClientProvider>
  ))
}

describe("MCPServersTabContent", () => {
  beforeEach(() => {
    vi.clearAllMocks()
    mocks.servers = []
  })

  afterEach(cleanup)

  it("uses a flat connected-servers group and shared empty state", () => {
    const { container } = renderTab()

    const group = screen.getByRole("region", { name: "Connected servers" })
    expect(
      within(group).getByRole("button", { name: "Add server" })
    ).toBeInTheDocument()
    expect(
      within(group).getByText("No third-party servers yet")
    ).toBeInTheDocument()
    // Who can read the answers is said before a server is added.
    expect(within(group).getByTestId("mcp-reach")).toBeInTheDocument()
    expect(container.querySelector('[data-slot="card"]')).toBeNull()
  })

  it("exposes each server as a controlled disclosure with separate actions", () => {
    mocks.servers = [makeServer()]
    renderTab()

    const disclosure = screen.getByRole("button", {
      name: "Expand details for Test server",
    })
    const edit = screen.getByRole("button", { name: "Edit server" })
    expect(disclosure).toHaveAttribute("aria-expanded", "false")
    expect(disclosure.contains(edit)).toBe(false)

    fireEvent.click(disclosure)
    flush()

    expect(disclosure).toHaveAttribute("aria-expanded", "true")
    expect(screen.getByText("Created:")).toBeInTheDocument()
    expect(
      screen.getByRole("button", { name: "Disable server" })
    ).toBeInTheDocument()
    expect(
      screen.getByRole("button", { name: "Delete server" })
    ).toBeInTheDocument()
  })

  it("moves focus into the Create server form and back to Add server on Cancel", async () => {
    renderTab()

    const add = screen.getByRole("button", { name: "Add server" })
    add.focus()
    fireEvent.click(add)
    flush()

    const name = await screen.findByLabelText("Name *")
    await vi.waitFor(() => expect(document.activeElement).toBe(name))
    expect(screen.queryByRole("button", { name: "Add server" })).toBeNull()

    fireEvent.click(screen.getByRole("button", { name: "Cancel" }))
    flush()

    // Add server comes back as a new node; focus lands on it, not <body>.
    await vi.waitFor(() =>
      expect(document.activeElement).toBe(
        screen.getByRole("button", { name: "Add server" })
      )
    )
  })

  it("returns focus to the server's Edit button when the edit form is cancelled", async () => {
    mocks.servers = [makeServer()]
    renderTab()

    const edit = screen.getByRole("button", { name: "Edit server" })
    edit.focus()
    fireEvent.click(edit)
    flush()

    const name = await screen.findByLabelText("Name *")
    await vi.waitFor(() => expect(document.activeElement).toBe(name))

    fireEvent.click(screen.getByRole("button", { name: "Cancel" }))
    flush()

    await vi.waitFor(() => expect(document.activeElement).toBe(edit))
  })

  it("refreshes custom MCP server tools from both the row action and expanded panel with per-row loading state", async () => {
    let resolveRefresh!: (value: unknown) => void
    mocks.refreshTools.mockImplementation(
      () =>
        new Promise((resolve) => {
          resolveRefresh = resolve
        })
    )
    mocks.servers = [
      makeServer({
        id: "srv-backroom",
        name: "sn118_backroom",
        tool_count: 2,
      }),
      makeServer({
        id: "srv-disabled",
        name: "Disabled server",
        enabled: false,
      }),
    ]
    renderTab()

    // Enabled server shows tool count badge and row-level refresh button; disabled server hides refresh button.
    expect(screen.getByText("2 tools")).toBeInTheDocument()
    const enabledRow = document.getElementById("mcp-server-srv-backroom")!
    const disabledRow = document.getElementById("mcp-server-srv-disabled")!
    const rowRefreshBtn = within(enabledRow).getByRole("button", {
      name: "Refresh tools",
    })
    expect(
      within(disabledRow).queryByRole("button", {
        name: "Refresh tools",
      })
    ).toBeNull()

    // Clicking triggers refresh and disables the button while in flight.
    fireEvent.click(rowRefreshBtn)
    flush()
    expect(mocks.refreshTools).toHaveBeenCalledWith({
      id: "srv-backroom",
      name: "sn118_backroom",
    })
    expect(rowRefreshBtn).toBeDisabled()
    expect(rowRefreshBtn).toHaveAttribute("aria-label", "Refreshing tools…")
    expect(rowRefreshBtn).toHaveAttribute("aria-busy", "true")

    // Expanding shows the in-panel Refresh tools button in its loading state too.
    fireEvent.click(
      screen.getByRole("button", {
        name: "Expand details for sn118_backroom",
      })
    )
    flush()
    expect(screen.getByRole("button", { name: "Refreshing…" })).toBeDisabled()

    // Resolving re-enables both buttons cleanly.
    resolveRefresh({
      server_id: "srv-backroom",
      server_name: "sn118_backroom",
      added: ["new_tool"],
      updated: [],
      removed: [],
      total: 3,
      refreshedAt: new Date("2026-11-29T19:00:00Z"),
      tools: [],
    })
    await Promise.resolve()
    await Promise.resolve()
    flush()
    expect(rowRefreshBtn).not.toBeDisabled()
    expect(
      within(enabledRow).getAllByRole("button", { name: "Refresh tools" })
    ).toHaveLength(2)
    for (const btn of within(enabledRow).getAllByRole("button", {
      name: "Refresh tools",
    })) {
      expect(btn).not.toBeDisabled()
    }
  })
})

// A branded connector is the partner's app and lives only on Connectors with
// the person's other apps. Custom tools (MCP) lists the person's own servers
// and points at Connectors for the rest. Every connector the backend
// registry serves is checked.
describe("MCPServersTabContent branded connectors", () => {
  beforeEach(() => {
    vi.clearAllMocks()
    routerMocks.searchParams = {}
    mocks.servers = []
  })
  afterEach(() => {
    clearMCPReconnect()
    vi.unstubAllGlobals()
    cleanup()
    routerMocks.searchParams = {}
  })

  const brandedServer = (
    connector: (typeof FIXTURE_CONNECTORS)[number],
    overrides: Partial<MCPServer> = {}
  ) =>
    makeServer({
      id: `srv-${connector.id}`,
      name: "my renamed server",
      config: { url: connector.url, auth_type: "oauth" },
      oauth_status: "connected",
      connector,
      ...overrides,
    })

  it.each(FIXTURE_CONNECTORS.map((c) => [c.id, c] as const))(
    "does not list a %s server, and points to Connectors instead",
    async (_, connector) => {
      mocks.servers = [brandedServer(connector), makeServer()]
      const { container } = renderTab()
      expect(
        screen.queryByRole("button", {
          name: `Expand details for ${connector.name}`,
        })
      ).toBeNull()
      expect(screen.queryByText("my renamed server")).toBeNull()
      expect(screen.queryByText(connector.url)).toBeNull()
      expect(container.querySelector("img")).toBeNull()
      // The person's own server is still listed.
      expect(
        screen.getByRole("button", { name: "Expand details for Test server" })
      ).toBeInTheDocument()
      expect(
        screen.getByText(
          `${connector.name} is on Connectors with your other apps.`
        )
      ).toBeInTheDocument()
      await fireEvent.click(
        screen.getByRole("button", { name: "Open Connectors" })
      )
      expect(mocks.requestSettings).toHaveBeenCalledWith("apps")
    }
  )

  it("names every branded app the person has, once", () => {
    mocks.servers = FIXTURE_CONNECTORS.slice(0, 2).flatMap((connector) => [
      brandedServer(connector),
      brandedServer(connector, { id: `again-${connector.id}` }),
    ])
    renderTab()
    const [first, second] = FIXTURE_CONNECTORS
    expect(
      screen.getByText(
        `${first.name} and ${second.name} are on Connectors with your other apps.`
      )
    ).toBeInTheDocument()
    // With only branded servers, the list itself is empty.
    expect(screen.getByText("No third-party servers yet")).toBeInTheDocument()
  })

  const addServer = async (url: string) => {
    await fireEvent.click(screen.getByRole("button", { name: "Add server" }))
    fireEvent.input(screen.getByLabelText("Name *"), {
      target: { value: "hand added" },
    })
    fireEvent.input(screen.getByLabelText("URL *"), {
      target: { value: url },
    })
    flush()
    await fireEvent.submit(screen.getByLabelText("URL *").closest("form")!)
  }

  it("hands a partner's server added by hand to its app on Connectors, announced once", async () => {
    const [connector] = FIXTURE_CONNECTORS
    mocks.createServer.mockResolvedValue(
      brandedServer(connector, {
        id: "created",
        config: { url: connector.url },
      })
    )
    renderTab()
    await addServer(connector.url)
    await vi.waitFor(() =>
      expect(mocks.requestConnectorManager).toHaveBeenCalledWith({
        connectorId: connector.id,
        serverId: "created",
        popup: undefined,
      })
    )
    expect(mocks.toastSuccess).toHaveBeenCalledExactlyOnceWith(
      `${connector.name} is on Connectors with your other apps`
    )
  })

  it("announces the person's own new server once, as a server", async () => {
    mocks.createServer.mockResolvedValue(makeServer({ id: "created" }))
    renderTab()
    await addServer("https://mcp.example.com")
    await vi.waitFor(() =>
      expect(mocks.toastSuccess).toHaveBeenCalledExactlyOnceWith(
        "MCP server created"
      )
    )
    expect(mocks.requestConnectorManager).not.toHaveBeenCalled()
  })

  it("says nothing about Connectors when every server is the person's own", () => {
    mocks.servers = [makeServer()]
    renderTab()
    expect(screen.queryByTestId("branded-connectors-moved")).toBeNull()
  })

  it("sends a reconnect link for a branded server to its manager on Connectors", () => {
    const [connector] = FIXTURE_CONNECTORS
    mocks.servers = [brandedServer(connector, { oauth_status: "expired" })]
    routerMocks.searchParams = { reconnect: `srv-${connector.id}` }
    renderTab()
    flush()
    expect(mocks.requestConnectorManager).toHaveBeenCalledExactlyOnceWith({
      connectorId: connector.id,
      serverId: `srv-${connector.id}`,
    })
    expect(document.querySelectorAll("[data-reconnect-target]")).toHaveLength(0)
  })

  it("hands a branded server's reconnect window to its manager on Connectors", () => {
    const [connector] = FIXTURE_CONNECTORS
    mocks.servers = [brandedServer(connector, { oauth_status: "expired" })]
    const popup = { location: { href: "" }, closed: false, close: vi.fn() }
    vi.stubGlobal(
      "open",
      vi.fn(() => popup)
    )
    openMCPReconnect(`/connections/mcp?reconnect=srv-${connector.id}`)
    renderTab()
    flush()
    expect(mocks.requestConnectorManager).toHaveBeenCalledExactlyOnceWith({
      connectorId: connector.id,
      serverId: `srv-${connector.id}`,
      popup,
    })
    expect(mocks.startOAuth).not.toHaveBeenCalled()
    expect(popup.close).not.toHaveBeenCalled()
  })
})

// DITTO-1639: a lapsed MCP sign-in notifies its owner with a link to
// /connections/mcp?reconnect=<id>. Following it must land on that server's
// Reconnect button, not on a list the person has to search.
describe("MCP reconnect deep link", () => {
  beforeEach(() => {
    vi.clearAllMocks()
    routerMocks.searchParams = {}
    mocks.servers = [
      makeServer({ id: "other", name: "Other server" }),
      makeServer({
        id: "srv-1",
        name: "SN118 Backroom",
        config: { url: "https://backroom.example.com/mcp", auth_type: "oauth" },
        oauth_status: "expired",
      }),
    ]
  })
  afterEach(() => {
    mocks.listError = null
    clearMCPReconnect()
    vi.unstubAllGlobals()
    cleanup()
    routerMocks.searchParams = {}
  })

  it("starts the named server's OAuth flow in the window opened by the notification", async () => {
    const popup = { location: { href: "" }, closed: false, close: vi.fn() }
    const open = vi.fn(() => popup)
    vi.stubGlobal("open", open)
    mocks.startOAuth.mockResolvedValue({
      authorization_url: "https://auth.example.com/authorize",
    })
    openMCPReconnect("/connections/mcp?reconnect=srv-1")
    renderTab()
    flush()

    await vi.waitFor(() =>
      expect(popup.location.href).toBe("https://auth.example.com/authorize")
    )
    expect(mocks.startOAuth).toHaveBeenCalledExactlyOnceWith("srv-1")
    expect(open).toHaveBeenCalledTimes(1)
    expect(popup.close).not.toHaveBeenCalled()
  })

  const statusError = (status: number) =>
    new DittoHTTPError(status, "list failed")

  it("still signs in when a refresh fails but the list is already here", async () => {
    const popup = { location: { href: "" }, closed: false, close: vi.fn() }
    vi.stubGlobal(
      "open",
      vi.fn(() => popup)
    )
    mocks.listError = statusError(503)
    mocks.startOAuth.mockResolvedValue({
      authorization_url: "https://auth.example.com/authorize",
    })
    openMCPReconnect("/connections/mcp?reconnect=srv-1")
    renderTab()
    flush()
    await vi.waitFor(() =>
      expect(popup.location.href).toBe("https://auth.example.com/authorize")
    )
    expect(popup.close).not.toHaveBeenCalled()
  })

  it.each([
    ["signed out", 401, true],
    ["not allowed", 403, true],
    ["without any list", 503, false],
  ])("closes the window when %s", (_, status, cached) => {
    const popup = { location: { href: "" }, closed: false, close: vi.fn() }
    vi.stubGlobal(
      "open",
      vi.fn(() => popup)
    )
    mocks.listError = statusError(status)
    openMCPReconnect("/connections/mcp?reconnect=srv-1")
    renderTab(undefined, cached)
    flush()
    expect(popup.close).toHaveBeenCalledOnce()
    expect(mocks.startOAuth).not.toHaveBeenCalled()
  })

  it("does nothing more when the window is closed before the list loads", async () => {
    const assign = vi.fn()
    vi.stubGlobal("location", { ...window.location, assign })
    const popup = { location: { href: "" }, closed: false, close: vi.fn() }
    vi.stubGlobal(
      "open",
      vi.fn(() => popup)
    )
    openMCPReconnect("/connections/mcp?reconnect=srv-1")
    popup.closed = true
    renderTab()
    flush()
    // The way back is still in front of them.
    await screen.findByRole("button", { name: "Reconnect SN118 Backroom" })
    expect(mocks.startOAuth).not.toHaveBeenCalled()
    expect(assign).not.toHaveBeenCalled()
  })

  it.each([
    ["closed while sign-in starts", true],
    ["blocked by the browser", false],
  ])("handles a window %s", async (_, opened) => {
    const assign = vi.fn()
    vi.stubGlobal("location", { ...window.location, assign })
    const popup = { location: { href: "" }, closed: false, close: vi.fn() }
    vi.stubGlobal(
      "open",
      vi.fn(() => (opened ? popup : null))
    )
    let start!: (value: { authorization_url: string }) => void
    mocks.startOAuth.mockReturnValue(
      new Promise((resolve) => {
        start = resolve
      })
    )
    openMCPReconnect("/connections/mcp?reconnect=srv-1")
    renderTab()
    flush()
    await vi.waitFor(() => expect(mocks.startOAuth).toHaveBeenCalledOnce())
    popup.closed = true
    start({ authorization_url: "https://auth.example.com/authorize" })
    // Let the sign-in start's own promise chain finish.
    for (let turn = 0; turn < 10; turn++) await Promise.resolve()
    expect(popup.location.href).toBe("")
    if (opened) expect(assign).not.toHaveBeenCalled()
    else
      expect(assign).toHaveBeenCalledExactlyOnceWith(
        "https://auth.example.com/authorize"
      )
  })

  it("closes the reserved window without starting OAuth for an unknown server", () => {
    const popup = { close: vi.fn() }
    vi.stubGlobal(
      "open",
      vi.fn(() => popup)
    )
    openMCPReconnect("/connections/mcp?reconnect=gone")
    renderTab()
    flush()

    expect(popup.close).toHaveBeenCalledOnce()
    expect(mocks.startOAuth).not.toHaveBeenCalled()
  })

  it("expands, marks and focuses the named server's Reconnect button", async () => {
    routerMocks.searchParams = { reconnect: "srv-1" }
    renderTab()
    flush()

    const reconnect = await screen.findByRole("button", {
      name: "Reconnect SN118 Backroom",
    })
    await vi.waitFor(() => expect(document.activeElement).toBe(reconnect))
    const row = reconnect.closest("[data-reconnect-target]")
    expect(row).not.toBeNull()
    expect(
      within(row as HTMLElement).getByRole("button", {
        name: "Collapse details for SN118 Backroom",
      })
    ).toHaveAttribute("aria-expanded", "true")
    expect(document.querySelectorAll("[data-reconnect-target]")).toHaveLength(1)
    expect(routerMocks.setSearchParams).toHaveBeenCalledWith(
      { reconnect: undefined },
      { replace: true, scroll: false }
    )

    // One tap on it starts that server's sign-in.
    const popup = { location: { href: "" }, closed: false, close: vi.fn() }
    vi.stubGlobal(
      "open",
      vi.fn(() => popup)
    )
    mocks.startOAuth.mockResolvedValue({
      authorization_url: "https://auth.example.com/authorize",
    })
    fireEvent.click(reconnect)
    await vi.waitFor(() =>
      expect(mocks.startOAuth).toHaveBeenCalledWith("srv-1")
    )
    vi.unstubAllGlobals()
  })

  it("ignores a server id it does not know", () => {
    routerMocks.searchParams = { reconnect: "gone" }
    renderTab()
    flush()
    expect(document.querySelectorAll("[data-reconnect-target]")).toHaveLength(0)
    expect(
      screen.queryByRole("button", { name: /^Reconnect / })
    ).not.toBeInTheDocument()
  })
})

// DITTO-1818: a HighLevel MCP sign-in finished but Ditto never noticed. The
// authorization server's Cross-Origin-Opener-Policy severs the popup, so its
// postMessage never arrives and popup.closed reads true straight away.
describe("MCP OAuth completion without the popup's help", () => {
  beforeEach(() => {
    vi.clearAllMocks()
    mocks.servers = []
  })
  afterEach(() => {
    cleanup()
    mocks.dataUpdatedAt = undefined
    vi.unstubAllGlobals()
  })

  it("announces the connection once the server reports it, when the tab regains focus", async () => {
    const [updatedAt, setUpdatedAt] = createSignal(1)
    mocks.dataUpdatedAt = updatedAt
    const oauthServer = makeServer({
      config: { url: "https://mcp.example.com", auth_type: "oauth" },
      oauth_status: "not_connected",
    })
    mocks.servers = [oauthServer]
    mocks.startOAuth.mockResolvedValue({
      authorization_url: "https://auth.example.com/authorize",
    })
    // Once it leaves about:blank for the authorization server, COOP severs
    // it and the opener can only ever see it as closed.
    const popup = {
      location: { href: "" },
      get closed() {
        return popup.location.href !== ""
      },
      close: vi.fn(),
    }
    vi.stubGlobal(
      "open",
      vi.fn(() => popup)
    )
    const queryClient = new QueryClient()
    renderTab(queryClient)

    fireEvent.click(screen.getByRole("button", { name: "Connect via OAuth" }))
    await vi.waitFor(() =>
      expect(popup.location.href).toBe("https://auth.example.com/authorize")
    )

    // The authorization server redirected to the backend callback, which
    // stored the token. The popup closed itself; nothing was posted here.
    mocks.servers = [{ ...oauthServer, oauth_status: "connected" }]
    queryClient.setQueryData(["mcpServers", "test-user"], {
      servers: mocks.servers,
    })
    setUpdatedAt(2)
    flush()
    window.dispatchEvent(new Event("focus"))

    expect(mocks.toastSuccess).toHaveBeenCalledWith("MCP server connected")
    expect(mocks.toastSuccess).toHaveBeenCalledTimes(1)

    // A popup that kept its opener may still post its hint afterwards; the
    // connection was already announced.
    const hint = new MessageEvent("message", {
      origin: "https://api.example.com",
      data: { type: "ditto-mcp-oauth", success: true },
    })
    Object.defineProperty(hint, "source", { value: popup })
    window.dispatchEvent(hint)
    expect(mocks.toastSuccess).toHaveBeenCalledTimes(1)
  })
})

describe("MCPServersTabContent responsive mobile layout", () => {
  beforeEach(() => {
    vi.clearAllMocks()
    routerMocks.searchParams = {}
    mocks.servers = []
  })

  afterEach(() => {
    cleanup()
    routerMocks.searchParams = {}
  })

  it("renders separate metadata and grouped action toolbar hooks for disconnected and connected rows", () => {
    mocks.servers = [
      makeServer({
        id: "srv-expired",
        name: "T3 Code",
        description:
          "T3 Code relay MCP server (OAuth-protected, scopes: orchestration:read, orchestration:operate)",
        config: {
          url: "https://prod-fd5e9c21.relay.t3.code/mcp",
          auth_type: "oauth",
        },
        oauth_status: "expired",
        tool_count: 68,
      }),
      makeServer({
        id: "srv-connected",
        name: "Sn118 backroom",
        description: "SN118 orchestration and ops tooling",
        config: {
          url: "https://backroom.sn118.omniaura.ai/mcp",
          auth_type: "oauth",
        },
        oauth_status: "connected",
        tool_count: 355,
      }),
    ]
    routerMocks.searchParams = { reconnect: "srv-expired" }
    renderTab()
    flush()

    const expiredRow = document.getElementById("mcp-server-srv-expired")!
    const connectedRow = document.getElementById("mcp-server-srv-connected")!

    expect(expiredRow).toHaveClass("mcp-server-row")
    expect(expiredRow.querySelector(".mcp-server-disclosure")).not.toBeNull()
    expect(expiredRow.querySelector(".mcp-server-actions")).not.toBeNull()
    expect(expiredRow.querySelector(".mcp-server-icon-actions")).not.toBeNull()
    const reconnectBtn = within(expiredRow).getByRole("button", {
      name: "Reconnect T3 Code",
    })
    expect(reconnectBtn).toHaveClass("mcp-server-reconnect-btn")
    // Icon actions stay grouped in their own container so they wrap cleanly
    // together on narrow viewports without splitting 3+1.
    const expiredIcons = expiredRow.querySelector(".mcp-server-icon-actions")!
    expect(expiredIcons.contains(reconnectBtn)).toBe(false)
    expect(expiredIcons.querySelectorAll("button")).toHaveLength(4)

    expect(connectedRow).toHaveClass("mcp-server-row")
    expect(connectedRow.querySelector(".mcp-server-disclosure")).not.toBeNull()
    expect(connectedRow.querySelector(".mcp-server-reconnect-btn")).toBeNull()
    expect(
      connectedRow.querySelectorAll(".mcp-server-icon-actions button")
    ).toHaveLength(4)
  })

  it("stacks the action toolbar underneath full-width metadata below 768px and preserves desktop inline layout", () => {
    const serverStyles = readFileSync(
      resolve("src/components/modals/Settings/MCPServersTabContent.css"),
      "utf8"
    )
    const keysStyles = readFileSync(
      resolve("src/components/modals/Settings/MCPKeysTabContent.css"),
      "utf8"
    )

    // Desktop keeps actions inline without wrapping.
    expect(serverStyles).toMatch(
      /\.mcp-server-actions \{[^}]*display: flex;[^}]*flex-wrap: nowrap;/
    )

    // Below 768px, override SettingsMobileCraft's single-row 3-column squeeze
    // by unwrapping .settings-row-meta into the grid: chevron stays top-right
    // (row 1, col 3) and actions span the full toolbar row (row 2, col 1 / -1).
    const narrowBlock = serverStyles.slice(
      serverStyles.indexOf("@media (max-width: 767px)"),
      serverStyles.indexOf("@media (max-width: 559px)")
    )
    expect(narrowBlock).toMatch(
      /\.mcp-server-disclosure > \.settings-action-row,[\s\S]*?grid-template-columns: auto minmax\(0, 1fr\) auto;/
    )
    expect(narrowBlock).toMatch(
      /\.mcp-server-disclosure > \.settings-action-row > \.settings-row-meta[\s\S]*?display: contents;/
    )
    expect(narrowBlock).toMatch(
      /> \.settings-row-trailing[\s\S]*?grid-column: 3;[\s\S]*?grid-row: 1;/
    )
    expect(narrowBlock).toMatch(
      /> \.settings-row-action[\s\S]*?grid-column: 1 \/ -1;[\s\S]*?grid-row: 2;[\s\S]*?width: 100%;/
    )
    expect(narrowBlock).toMatch(
      /\.mcp-server-disclosure \.mcp-server-actions \{[^}]*flex-wrap: wrap;/
    )
    expect(narrowBlock).toMatch(
      /\.mcp-server-disclosure \.mcp-server-reconnect-btn \{[^}]*margin-right: auto;/
    )

    // Sibling tab "Use Ditto in other apps" also stacks Manage API keys action
    // below copy when expanded on mobile.
    expect(keysStyles).toMatch(
      /\.mcp-keys-disclosure\.is-open[\s\S]*?> \.settings-row-meta[\s\S]*?display: contents;/
    )
  })
})
