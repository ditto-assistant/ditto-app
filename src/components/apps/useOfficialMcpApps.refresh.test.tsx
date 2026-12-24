/// <reference lib="dom" />
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@solidjs/testing-library"
import { QueryClient, QueryClientProvider } from "@tanstack/solid-query"
import { createSignal, For, Show } from "solid-js"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import type { MCPServer } from "@/api/mcpServers"
import { ChatAppConnectionsCard } from "@/components/chat-message/ChatAppConnectionsCard"
import { FIXTURE_CONNECTORS } from "@/components/connectors/brandedConnectorsFixture"
import { useMCPServersList } from "@/hooks/useMCPServers"
import { queryData } from "@/lib/queryData"
import { useOfficialMcpApps } from "./useOfficialMcpApps"

const state = vi.hoisted(() => ({
  servers: [] as MCPServer[],
  fetchCount: 0,
  failServers: false,
  createServer: vi.fn(),
  startOAuth: vi.fn(),
}))

vi.mock("@/hooks/useAuth", () => ({
  useAuth: () => ({ user: () => ({ uid: "refresh-user" }) }),
}))

vi.mock("@/hooks/useComposioApps", () => ({
  useComposioApps: () => ({ isPending: true }),
  useConnectComposioApp: () => ({ mutate: vi.fn() }),
}))

vi.mock("@/hooks/usePlugins", () => ({
  usePluginList: () => ({
    isSuccess: true,
    isRefetchError: false,
    isError: false,
    data: { bundles: [], installs: [] },
  }),
}))

vi.mock("@/hooks/useFeatures", () => ({
  useCachedFeature: () => () => false,
  useFeature: () => () => false,
}))

vi.mock("@/lib/fetchDittoAPI", () => ({
  fetchDittoAPIOrThrow: async (url: string) => {
    if (url === "/api/v2/mcp/servers") {
      state.fetchCount += 1
      if (state.failServers) {
        throw new Error("mcp servers unavailable")
      }
      return { servers: state.servers.map((server) => ({ ...server })) }
    }
    if (url === "/api/v5/branded-connectors") {
      return { connectors: FIXTURE_CONNECTORS }
    }
    throw new Error(`unexpected url ${url}`)
  },
  fetchDittoAPI: async (url: string) => {
    if (url === "/api/v2/mcp/servers") {
      return { ok: state.createServer(), err: null }
    }
    return { ok: null, err: new Error(`unexpected ${url}`) }
  },
}))

vi.mock("@/lib/mcpOAuthLoopback", () => ({
  startMCPServerOAuthWithRelay: (...args: unknown[]) =>
    state.startOAuth(...args),
}))

vi.mock("@/lib/analytics", () => ({ track: vi.fn() }))
vi.mock("@/lib/toast", () => ({
  toast: { success: vi.fn(), error: vi.fn(), info: vi.fn() },
}))

const highlevelConnector = FIXTURE_CONNECTORS.find(
  (connector) => connector.id === "highlevel"
)!

const highlevelServer = (overrides: Partial<MCPServer> = {}): MCPServer => ({
  id: "hl-1",
  user_id: "refresh-user",
  name: "HighLevel",
  transport: "streamable_http",
  config: {
    url: "https://services.leadconnectorhq.com/mcp/v2",
    auth_type: "oauth",
  },
  enabled: true,
  created_at: new Date(0),
  updated_at: new Date(0),
  oauth_status: "not_connected",
  connector: highlevelConnector,
  ...overrides,
})

function ChatWarmSurface() {
  const list = useMCPServersList()
  return (
    <div data-testid="chat-count">{queryData(list)?.servers.length ?? 0}</div>
  )
}

function ConnectorsAppsSurface() {
  const official = useOfficialMcpApps({ onManage: vi.fn() })
  return (
    <For each={official.apps()}>
      {(app) => (
        <div
          data-testid={app.slug}
          data-status={app.status}
          data-connected={String(app.connected)}
        >
          {app.name}
          <Show when={app.onConnect}>
            <button type="button" onClick={() => app.onConnect?.()}>
              Connect {app.name}
            </button>
          </Show>
        </div>
      )}
    </For>
  )
}

describe("useOfficialMcpApps fresh server list across surfaces (DITTO-2624)", () => {
  beforeEach(() => {
    state.servers = []
    state.fetchCount = 0
    state.failServers = false
    state.createServer.mockReset()
    state.startOAuth.mockReset()
    vi.spyOn(window, "open").mockReturnValue({
      closed: false,
      location: { href: "about:blank" },
      close: vi.fn(),
    } as unknown as Window)
  })

  afterEach(() => {
    cleanup()
    vi.restoreAllMocks()
  })

  it("refetches on Connectors mount so a HighLevel server connected from chat appears without a page refresh", async () => {
    const queryClient = new QueryClient({
      defaultOptions: { queries: { retry: false } },
    })
    state.servers = [highlevelServer({ oauth_status: "not_connected" })]
    const [surface, setSurface] = createSignal<"chat" | "apps">("chat")

    render(() => (
      <QueryClientProvider client={queryClient}>
        <Show when={surface() === "chat"} fallback={<ConnectorsAppsSurface />}>
          <ChatWarmSurface />
        </Show>
      </QueryClientProvider>
    ))

    await waitFor(() =>
      expect(screen.getByTestId("chat-count").textContent).toBe("1")
    )
    expect(state.fetchCount).toBe(1)

    // OAuth finishes on the backend while the cached chat list is still within its 60s staleTime.
    state.servers = [highlevelServer({ oauth_status: "connected" })]
    setSurface("apps")

    await waitFor(() =>
      expect(screen.getByTestId("mcp-highlevel").dataset.status).toBe(
        "connected"
      )
    )
    expect(screen.getByTestId("mcp-highlevel").dataset.connected).toBe("true")
    expect(state.fetchCount).toBeGreaterThanOrEqual(2)
  })

  it("updates ChatAppConnectionsCard for mcp-highlevel to Connected on focus without reloading", async () => {
    const queryClient = new QueryClient({
      defaultOptions: { queries: { retry: false } },
    })
    state.servers = [highlevelServer({ oauth_status: "not_connected" })]

    render(() => (
      <QueryClientProvider client={queryClient}>
        <ChatAppConnectionsCard
          apps={[
            {
              slug: "mcp-highlevel",
              name: "HighLevel",
              source: "ditto",
              connectionStatus: "available",
              connectUrl:
                "/connections/apps?connect=mcp-highlevel&connectSource=ditto",
            },
          ]}
        />
      </QueryClientProvider>
    ))

    // Wait for the initial MCP server fetch to settle so the card has hydrated
    // from the live server list before the connection completes.
    await waitFor(() =>
      expect(
        queryClient.getQueryData(["mcpServers", "refresh-user"])
      ).toBeDefined()
    )
    expect(
      screen.getByRole("link", { name: "Connect HighLevel" })
    ).toBeInTheDocument()

    state.servers = [highlevelServer({ oauth_status: "connected" })]
    await queryClient.invalidateQueries({ queryKey: ["mcpServers"] })

    await waitFor(() =>
      expect(
        screen.getByRole("group", { name: "HighLevel, connected" })
      ).toBeInTheDocument()
    )
    expect(screen.queryByRole("link", { name: "Connect HighLevel" })).toBeNull()
  })

  it("connects HighLevel from Connectors and flips to connected when the window regains focus", async () => {
    const queryClient = new QueryClient({
      defaultOptions: { queries: { retry: false } },
    })
    const created = highlevelServer({ oauth_status: "not_connected" })
    state.createServer.mockImplementation(() => {
      state.servers = [created]
      return created
    })
    state.startOAuth.mockResolvedValue({
      ok: {
        authorization_url:
          "https://marketplace.leadconnectorhq.com/oauth/chooselocation?x=1",
      },
      err: null,
    })

    render(() => (
      <QueryClientProvider client={queryClient}>
        <ConnectorsAppsSurface />
      </QueryClientProvider>
    ))

    await waitFor(() =>
      expect(screen.getByTestId("mcp-highlevel").dataset.status).toBe(
        "available"
      )
    )
    await fireEvent.click(
      screen.getByRole("button", { name: "Connect HighLevel" })
    )
    await waitFor(() => expect(state.startOAuth).toHaveBeenCalledWith("hl-1"))

    state.servers = [highlevelServer({ oauth_status: "connected" })]
    window.dispatchEvent(new Event("focus"))

    await waitFor(() =>
      expect(screen.getByTestId("mcp-highlevel").dataset.status).toBe(
        "connected"
      )
    )
  })

  it("keeps server-provided status on ChatAppConnectionsCard when the initial MCP server fetch fails", async () => {
    const queryClient = new QueryClient({
      defaultOptions: { queries: { retry: false } },
    })
    state.failServers = true

    render(() => (
      <QueryClientProvider client={queryClient}>
        <ChatAppConnectionsCard
          apps={[
            {
              slug: "mcp-highlevel",
              name: "HighLevel",
              source: "ditto",
              connectionStatus: "connected",
            },
          ]}
        />
      </QueryClientProvider>
    ))

    await waitFor(() => expect(state.fetchCount).toBe(1))
    expect(
      screen.getByRole("group", { name: "HighLevel, connected" })
    ).toBeInTheDocument()
    expect(screen.queryByRole("link", { name: "Connect HighLevel" })).toBeNull()
  })

  it("matches hand-added HighLevel MCP servers by normalized URL without connector metadata", async () => {
    const queryClient = new QueryClient({
      defaultOptions: { queries: { retry: false } },
    })
    state.servers = [
      highlevelServer({
        connector: undefined,
        oauth_status: "connected",
        config: {
          url: "https://SERVICES.LEADCONNECTORHQ.COM/mcp/v2/",
          auth_type: "oauth",
        },
      }),
    ]

    render(() => (
      <QueryClientProvider client={queryClient}>
        <ChatAppConnectionsCard
          apps={[
            {
              slug: "mcp-highlevel",
              name: "HighLevel",
              source: "ditto",
              connectionStatus: "available",
              connectUrl:
                "/connections/apps?connect=mcp-highlevel&connectSource=ditto",
            },
          ]}
        />
      </QueryClientProvider>
    ))

    await waitFor(() =>
      expect(
        screen.getByRole("group", { name: "HighLevel, connected" })
      ).toBeInTheDocument()
    )
    expect(screen.queryByRole("link", { name: "Connect HighLevel" })).toBeNull()
  })

  it("keeps the connect link actionable when a branded MCP server has expired OAuth credentials", async () => {
    const queryClient = new QueryClient({
      defaultOptions: { queries: { retry: false } },
    })
    state.servers = [highlevelServer({ oauth_status: "expired" })]

    render(() => (
      <QueryClientProvider client={queryClient}>
        <ChatAppConnectionsCard
          apps={[
            {
              slug: "mcp-highlevel",
              name: "HighLevel",
              source: "ditto",
              connectionStatus: "available",
              connectUrl:
                "/connections/apps?connect=mcp-highlevel&connectSource=ditto",
            },
          ]}
        />
      </QueryClientProvider>
    ))

    await waitFor(() => {
      const link = screen.getByRole("link", { name: "Connect HighLevel" })
      expect(link).toHaveAttribute(
        "href",
        "/connections/apps?connect=mcp-highlevel&connectSource=ditto"
      )
      expect(link).toHaveTextContent("Needs attention")
    })
  })
})
