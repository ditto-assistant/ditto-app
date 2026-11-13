/// <reference lib="dom" />
import { For } from "solid-js"
import { cleanup, fireEvent, render, screen } from "@solidjs/testing-library"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import type { MCPServer } from "@/api/mcpServers"
import { useOfficialMcpApps } from "./useOfficialMcpApps"

const mocks = vi.hoisted(() => ({
  servers: [] as MCPServer[],
  loaded: true,
  refetchError: false,
  createServer: vi.fn(),
  startOAuth: vi.fn(),
  refetch: vi.fn(),
  requestSettings: vi.fn(),
  toastSuccess: vi.fn(),
}))

vi.mock("@/hooks/useMCPServers", () => ({
  useMCPServersList: () => ({
    get isSuccess() {
      return mocks.loaded && !mocks.refetchError
    },
    get isRefetchError() {
      return mocks.loaded && mocks.refetchError
    },
    get isPlaceholderData() {
      return !mocks.loaded
    },
    isPending: false,
    get isError() {
      return mocks.refetchError
    },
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
  toast: { success: mocks.toastSuccess, error: vi.fn(), info: vi.fn() },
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
  const official = useOfficialMcpApps()
  return (
    <>
      <output data-testid="list-error">{String(official.isError())}</output>
      <button type="button" onClick={() => official.retry()}>
        Retry list
      </button>
      <For each={official.apps()}>
        {(app) => (
          <div
            data-testid={app.slug}
            data-status={app.status}
            data-logo={app.logoKey}
          >
            {app.name}
            {app.onConnect ? (
              <button type="button" onClick={() => app.onConnect?.()}>
                Connect {app.name}
              </button>
            ) : null}
            {app.onLinkConnect ? (
              <button type="button" onClick={() => app.onLinkConnect?.()}>
                Link connect {app.name}
              </button>
            ) : null}
          </div>
        )}
      </For>
    </>
  )
}

let popup: { closed: boolean; location: { href: string }; close: () => void }

beforeEach(() => {
  mocks.servers = []
  mocks.loaded = true
  mocks.refetchError = false
  localStorage.clear()
  mocks.toastSuccess.mockReset()
  mocks.refetch.mockReset()
  mocks.refetch.mockResolvedValue(undefined)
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

  it.each([
    ["Netlify", "mcp-netlify", "https://netlify-mcp.netlify.app/mcp"],
    ["Wispr Flow", "mcp-wispr-flow", "https://api.wisprflow.ai/connect/mcp"],
    [
      "HighLevel",
      "mcp-highlevel",
      "https://services.leadconnectorhq.com/mcp/v2",
    ],
    ["Leadpoet", "mcp-leadpoet", "https://leadpoet.com/mcp"],
  ])(
    "offers %s and connects it through its own OAuth server",
    async (name, testId, url) => {
      mocks.createServer.mockResolvedValue(
        granolaServer({
          id: `created-${testId}`,
          name,
          config: { url, auth_type: "oauth" },
        })
      )
      render(() => <Harness />)
      expect(screen.getByTestId(testId).dataset.status).toBe("available")
      await fireEvent.click(
        screen.getByRole("button", { name: `Connect ${name}` })
      )
      await vi.waitFor(() =>
        expect(mocks.startOAuth).toHaveBeenCalledWith(`created-${testId}`)
      )
      expect(mocks.createServer).toHaveBeenCalledWith(
        expect.objectContaining({ name, config: { url, auth_type: "oauth" } })
      )
    }
  )

  it("lets a chat connect link start HighLevel's sign-in only while it is available", async () => {
    mocks.createServer.mockResolvedValue(
      granolaServer({
        id: "hl",
        name: "HighLevel",
        config: {
          url: "https://services.leadconnectorhq.com/mcp/v2",
          auth_type: "oauth",
        },
      })
    )
    render(() => <Harness />)
    await fireEvent.click(
      screen.getByRole("button", { name: "Link connect HighLevel" })
    )
    await vi.waitFor(() => expect(mocks.startOAuth).toHaveBeenCalledWith("hl"))
    expect(mocks.requestSettings).not.toHaveBeenCalled()
  })

  it("brands HighLevel with its own logo key", () => {
    render(() => <Harness />)
    expect(screen.getByTestId("mcp-highlevel").dataset.logo).toBe("highlevel")
  })

  it("brands Leadpoet with its own logo key", () => {
    render(() => <Harness />)
    expect(screen.getByTestId("mcp-leadpoet").dataset.logo).toBe("leadpoet")
  })

  it("gives a connected app no link connect action", () => {
    mocks.servers = [granolaServer({ oauth_status: "connected" })]
    render(() => <Harness />)
    expect(
      screen.queryByRole("button", { name: "Link connect Granola" })
    ).toBeNull()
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

  it("does not create a second server while the first is still being added", async () => {
    let finishRefetch!: () => void
    mocks.refetch.mockReturnValue(
      new Promise<void>((done) => (finishRefetch = done))
    )
    mocks.createServer.mockResolvedValue(granolaServer({ id: "created" }))
    render(() => <Harness />)
    await fireEvent.click(
      screen.getByRole("button", { name: "Connect Granola" })
    )
    await vi.waitFor(() => expect(mocks.refetch).toHaveBeenCalled())
    await fireEvent.click(
      screen.getByRole("button", { name: "Connect Granola" })
    )
    finishRefetch()
    await vi.waitFor(() => expect(mocks.startOAuth).toHaveBeenCalledOnce())
    expect(mocks.createServer).toHaveBeenCalledOnce()
  })

  it("reuses the new server when signing in fails to start and the person retries", async () => {
    const created = granolaServer({ id: "created" })
    mocks.createServer.mockResolvedValue(created)
    mocks.refetch.mockImplementation(async () => {
      mocks.servers = [created]
    })
    mocks.startOAuth.mockRejectedValueOnce(new Error("busy"))
    render(() => <Harness />)
    await fireEvent.click(
      screen.getByRole("button", { name: "Connect Granola" })
    )
    await vi.waitFor(() => expect(popup.close).toHaveBeenCalled())
    await fireEvent.click(
      await screen.findByRole("button", { name: "Connect Granola" })
    )
    await vi.waitFor(() => expect(mocks.startOAuth).toHaveBeenCalledTimes(2))
    expect(mocks.startOAuth).toHaveBeenLastCalledWith("created")
    expect(mocks.createServer).toHaveBeenCalledOnce()
  })

  it("keeps a connected Granola listed when a refresh of the list fails", () => {
    mocks.servers = [granolaServer({ oauth_status: "connected" })]
    mocks.refetchError = true
    render(() => <Harness />)
    expect(screen.getByTestId("mcp-granola").dataset.status).toBe("connected")
  })

  it("reports a failed server list and retries it", async () => {
    mocks.refetchError = true
    render(() => <Harness />)
    expect(screen.getByTestId("list-error").textContent).toBe("true")
    await fireEvent.click(screen.getByRole("button", { name: "Retry list" }))
    expect(mocks.refetch).toHaveBeenCalledOnce()
  })

  it("sends a disabled Granola server to MCP settings instead of a sign-in that cannot finish", async () => {
    mocks.servers = [granolaServer({ enabled: false })]
    render(() => <Harness />)
    expect(screen.getByTestId("mcp-granola").dataset.status).toBe("attention")
    await fireEvent.click(
      screen.getByRole("button", { name: "Connect Granola" })
    )
    expect(mocks.requestSettings).toHaveBeenCalledWith("mcp")
    expect(window.open).not.toHaveBeenCalled()
    expect(mocks.startOAuth).not.toHaveBeenCalled()
  })

  it("remembers a full-page sign-in when the window is blocked", async () => {
    vi.mocked(window.open).mockReturnValue(null)
    mocks.servers = [granolaServer()]
    render(() => <Harness />)
    await fireEvent.click(
      screen.getByRole("button", { name: "Connect Granola" })
    )
    await vi.waitFor(() =>
      expect(
        localStorage.getItem("ditto.officialMcp.pendingRedirect")
      ).toContain('"slug":"granola"')
    )
  })

  it("announces a full-page sign-in once the person is back and connected", () => {
    localStorage.setItem(
      "ditto.officialMcp.pendingRedirect",
      JSON.stringify({ slug: "granola", at: Date.now() })
    )
    mocks.servers = [granolaServer({ oauth_status: "connected" })]
    render(() => <Harness />)
    expect(mocks.toastSuccess).toHaveBeenCalledWith("Granola connected")
    expect(localStorage.getItem("ditto.officialMcp.pendingRedirect")).toBeNull()
  })

  it("forgets a full-page sign-in that did not finish without announcing it", () => {
    localStorage.setItem(
      "ditto.officialMcp.pendingRedirect",
      JSON.stringify({ slug: "granola", at: Date.now() })
    )
    mocks.servers = [granolaServer({ oauth_status: "not_connected" })]
    render(() => <Harness />)
    expect(mocks.toastSuccess).not.toHaveBeenCalled()
    expect(localStorage.getItem("ditto.officialMcp.pendingRedirect")).toBeNull()
  })
})
