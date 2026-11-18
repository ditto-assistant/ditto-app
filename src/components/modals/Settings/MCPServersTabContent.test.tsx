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
import MCPServersTabContent from "./MCPServersTabContent"
import { clearMCPReconnect, openMCPReconnect } from "@/lib/mcpReconnect"
import { FIXTURE_CONNECTORS } from "@/components/connectors/brandedConnectorsFixture"

const mocks = vi.hoisted(() => ({
  servers: [] as MCPServer[],
  createServer: vi.fn(),
  updateServer: vi.fn(),
  toggleServer: vi.fn(),
  deleteServer: vi.fn(),
  startOAuth: vi.fn(),
  disconnectOAuth: vi.fn(),
  showConfirmationDialog: vi.fn(),
  refetch: vi.fn(),
  dataUpdatedAt: undefined as (() => number) | undefined,
  toastSuccess: vi.fn(),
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
    isError: false,
    error: null,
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

const renderTab = (queryClient = new QueryClient()) => {
  // The tab keeps its rows in an effect-owned store fed from the authenticated
  // cache entry, so a background refresh cannot blank them (#2628). Seed the
  // same key the component reads.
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
      within(group).getByRole("button", { name: "Add Server" })
    ).toBeInTheDocument()
    expect(
      within(group).getByText("No third-party servers yet")
    ).toBeInTheDocument()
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
})

// A branded connector's server is the partner's app, named and drawn as one,
// whatever the person called the server. Every connector the backend
// registry serves is checked.
describe("MCPServersTabContent branded connectors", () => {
  beforeEach(() => {
    vi.clearAllMocks()
    mocks.servers = []
  })
  afterEach(cleanup)

  it.each(FIXTURE_CONNECTORS.map((c) => [c.id, c] as const))(
    "draws a %s server as the partner's app",
    (_, connector) => {
      mocks.servers = [
        makeServer({
          name: "my renamed server",
          config: { url: connector.url, auth_type: "oauth" },
          oauth_status: "connected",
          connector,
        }),
      ]
      const { container } = renderTab()
      const disclosure = screen.getByRole("button", {
        name: `Expand details for ${connector.name}`,
      })
      expect(disclosure).toBeInTheDocument()
      expect(screen.getByText(connector.name)).toBeInTheDocument()
      expect(screen.queryByText("my renamed server")).toBeNull()
      expect(screen.getByText(connector.description)).toBeInTheDocument()
      expect(screen.queryByText(connector.url)).toBeNull()
      if (connector.logo_url) {
        expect(
          container.querySelector(
            `img[src="https://api.example.com${connector.logo_url}"]`
          )
        ).not.toBeNull()
      }
    }
  )

  it("still draws a custom server as an MCP server", () => {
    mocks.servers = [makeServer()]
    const { container } = renderTab()
    expect(
      screen.getByRole("button", { name: "Expand details for Test server" })
    ).toBeInTheDocument()
    expect(container.querySelector("img")).toBeNull()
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
