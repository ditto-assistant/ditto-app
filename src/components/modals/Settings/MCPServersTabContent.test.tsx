import { flush } from "solid-js"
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

const renderTab = () => {
  const queryClient = new QueryClient()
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
      within(group).getByText("No MCP servers configured")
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
