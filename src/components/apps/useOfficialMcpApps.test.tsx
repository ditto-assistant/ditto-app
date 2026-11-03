/// <reference lib="dom" />
import { For } from "solid-js"
import { cleanup, fireEvent, render, screen } from "@solidjs/testing-library"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import type { MCPServer } from "@/api/mcpServers"
import { useOfficialMcpApps } from "./useOfficialMcpApps"

const mocks = vi.hoisted(() => ({
  servers: [] as MCPServer[],
  loaded: true,
  createServer: vi.fn(),
  startOAuth: vi.fn(),
  refetch: vi.fn(),
  requestSettings: vi.fn(),
}))

vi.mock("@/hooks/useMCPServers", () => ({
  useMCPServersList: () => ({
    get isSuccess() {
      return mocks.loaded
    },
    get isPlaceholderData() {
      return !mocks.loaded
    },
    isPending: false,
    isError: false,
    get data() {
      return { servers: mocks.loaded ? mocks.servers : [] }
    },
    refetch: mocks.refetch,
  }),
  useCreateMCPServer: () => ({ isPending: false, mutate: mocks.createServer }),
  useStartMCPServerOAuth: () => ({
    isPending: false,
    mutate: mocks.startOAuth,
  }),
}))
vi.mock("@/hooks/useHomeScreen", () => ({
  requestSettings: mocks.requestSettings,
}))
vi.mock("@/lib/analytics", () => ({ track: vi.fn() }))
vi.mock("@/lib/toast", () => ({
  toast: { success: vi.fn(), error: vi.fn(), info: vi.fn() },
}))

const granolaServer = (overrides: Partial<MCPServer> = {}): MCPServer => ({
  id: "existing",
  user_id: "u1",
  name: "Granola",
  transport: "sse",
  config: { url: "https://mcp.granola.ai/mcp", auth_type: "oauth" },
  enabled: true,
  created_at: new Date(0),
  updated_at: new Date(0),
  oauth_status: "not_connected",
  ...overrides,
})

function Harness() {
  const apps = useOfficialMcpApps()
  return (
    <For each={apps()}>
      {(app) => (
        <div data-testid={app.slug} data-status={app.status}>
          {app.name}
          {app.onConnect ? (
            <button type="button" onClick={() => app.onConnect?.()}>
              Connect {app.name}
            </button>
          ) : null}
        </div>
      )}
    </For>
  )
}

let popup: { closed: boolean; location: { href: string }; close: () => void }

beforeEach(() => {
  mocks.servers = []
  mocks.loaded = true
  mocks.createServer.mockReset()
  mocks.startOAuth.mockReset()
  mocks.requestSettings.mockReset()
  popup = { closed: false, location: { href: "about:blank" }, close: vi.fn() }
  vi.spyOn(window, "open").mockReturnValue(popup as unknown as Window)
  mocks.startOAuth.mockResolvedValue({
    authorization_url: "https://mcp-auth.granola.ai/oauth2/authorize?x=1",
  })
})
afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
})

describe("useOfficialMcpApps", () => {
  it("offers nothing until the server list has really loaded", () => {
    mocks.loaded = false
    render(() => <Harness />)
    expect(screen.queryByTestId("mcp-granola")).toBeNull()
  })

  it("offers Granola as an available catalog app", () => {
    render(() => <Harness />)
    expect(screen.getByTestId("mcp-granola").dataset.status).toBe("available")
  })

  it("creates an OAuth server and sends the sign-in window to its authorization URL", async () => {
    mocks.createServer.mockResolvedValue(granolaServer({ id: "created" }))
    render(() => <Harness />)
    await fireEvent.click(
      screen.getByRole("button", { name: "Connect Granola" })
    )
    await vi.waitFor(() =>
      expect(mocks.startOAuth).toHaveBeenCalledWith("created")
    )
    expect(mocks.createServer).toHaveBeenCalledWith(
      expect.objectContaining({
        config: { url: "https://mcp.granola.ai/mcp", auth_type: "oauth" },
      })
    )
    expect(window.open).toHaveBeenCalledOnce()
    await vi.waitFor(() =>
      expect(popup.location.href).toBe(
        "https://mcp-auth.granola.ai/oauth2/authorize?x=1"
      )
    )
  })

  it("signs in to the person's existing Granola server instead of adding another", async () => {
    mocks.servers = [granolaServer({ oauth_status: "expired" })]
    render(() => <Harness />)
    expect(screen.getByTestId("mcp-granola").dataset.status).toBe("attention")
    await fireEvent.click(
      screen.getByRole("button", { name: "Connect Granola" })
    )
    await vi.waitFor(() =>
      expect(mocks.startOAuth).toHaveBeenCalledWith("existing")
    )
    expect(mocks.createServer).not.toHaveBeenCalled()
  })

  it("shows a connected server as connected with no connect action", () => {
    mocks.servers = [granolaServer({ oauth_status: "connected" })]
    render(() => <Harness />)
    expect(screen.getByTestId("mcp-granola").dataset.status).toBe("connected")
    expect(screen.queryByRole("button", { name: "Connect Granola" })).toBeNull()
  })

  it("sends a hand-added header server to MCP settings rather than duplicating it", async () => {
    mocks.servers = [
      granolaServer({
        config: { url: "https://mcp.granola.ai/mcp", auth_type: "headers" },
        oauth_status: undefined,
      }),
    ]
    render(() => <Harness />)
    await fireEvent.click(
      screen.getByRole("button", { name: "Connect Granola" })
    )
    expect(mocks.requestSettings).toHaveBeenCalledWith("mcp")
    expect(window.open).not.toHaveBeenCalled()
    expect(mocks.createServer).not.toHaveBeenCalled()
  })

  it("closes the sign-in window when the server cannot be created", async () => {
    mocks.createServer.mockRejectedValue(new Error("nope"))
    render(() => <Harness />)
    await fireEvent.click(
      screen.getByRole("button", { name: "Connect Granola" })
    )
    await vi.waitFor(() => expect(popup.close).toHaveBeenCalled())
    expect(mocks.startOAuth).not.toHaveBeenCalled()
  })
})
