/// <reference lib="dom" />
import { For } from "solid-js"
import { cleanup, fireEvent, render, screen } from "@solidjs/testing-library"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import type { MCPServer } from "@/api/mcpServers"
import type { PluginList } from "@/api/plugins"
import { FIXTURE_CONNECTORS } from "@/components/connectors/brandedConnectorsFixture"
import { track } from "@/lib/analytics"
import type { BrandedConnector } from "@/lib/brandedConnectors"
import { officialMcpAppStatus } from "./officialMcpApps"
import { useOfficialMcpApps } from "./useOfficialMcpApps"

const mocks = vi.hoisted(() => ({
  servers: [] as MCPServer[],
  loaded: true,
  refetchError: false,
  createServer: vi.fn(),
  startOAuth: vi.fn(),
  refetch: vi.fn(),
  requestSettings: vi.fn(),
  onManage: vi.fn(),
  updateServer: vi.fn(),
  deleteServer: vi.fn(),
  toastSuccess: vi.fn(),
  toastError: vi.fn(),
  plugins: undefined as PluginList | undefined,
  catalog: undefined as BrandedConnector[] | undefined,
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
    isFetching: false,
    get isError() {
      return mocks.refetchError
    },
    get data() {
      return { servers: mocks.loaded ? mocks.servers : [] }
    },
    refetch: mocks.refetch,
  }),
  useCreateMCPServer: () => ({ isPending: false, mutate: mocks.createServer }),
  useUpdateMCPServer: () => ({ isPending: false, mutate: mocks.updateServer }),
  useDeleteMCPServer: () => ({ isPending: false, mutate: mocks.deleteServer }),
  useStartMCPServerOAuth: () => ({
    isPending: false,
    mutate: mocks.startOAuth,
  }),
}))
vi.mock("@/api/brandedConnectors", async () => {
  const { FIXTURE_CONNECTORS } =
    await import("@/components/connectors/brandedConnectorsFixture")
  return {
    useBrandedConnectors: () => ({
      isSuccess: true,
      isRefetchError: false,
      isError: false,
      get data() {
        return { connectors: mocks.catalog ?? FIXTURE_CONNECTORS }
      },
      refetch: vi.fn(),
    }),
  }
})
vi.mock("@/hooks/usePlugins", () => ({
  usePluginList: () => ({
    get isSuccess() {
      return mocks.plugins !== undefined
    },
    isRefetchError: false,
    get isError() {
      return mocks.plugins === undefined
    },
    get data() {
      return mocks.plugins
    },
  }),
}))
vi.mock("@/hooks/useHomeScreen", () => ({
  requestSettings: mocks.requestSettings,
}))
vi.mock("@/lib/analytics", () => ({ track: vi.fn() }))
vi.mock("@/lib/toast", () => ({
  toast: {
    success: mocks.toastSuccess,
    error: mocks.toastError,
    info: vi.fn(),
  },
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

let official: ReturnType<typeof useOfficialMcpApps>

function Harness() {
  official = useOfficialMcpApps({ onManage: mocks.onManage })
  return (
    <>
      <output data-testid="list-error">{String(official.isError())}</output>
      <output data-testid="skills-review">
        {official.skillsReview()?.id ?? ""}
      </output>
      <output data-testid="key-entry">
        {official
          .catalog()
          .map((app) => {
            const entry = official.keyEntry(app)
            return entry
              ? `${app.id}:${entry.replacing ? "replace" : "new"}`
              : ""
          })
          .join("")}
      </output>
      <button type="button" onClick={() => official.retry()}>
        Retry list
      </button>
      <For each={official.apps()}>
        {(app) => (
          <div
            data-testid={app.slug}
            data-status={app.status}
            data-logo={app.logoKey}
            data-logo-url={app.logoUrl ?? ""}
            data-description={app.description}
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
            {app.skills ? (
              <button
                type="button"
                data-installed={String(app.skills.installed)}
                onClick={() => app.skills?.onAdd()}
              >
                Add {app.skills.vendor} skills
              </button>
            ) : null}
          </div>
        )}
      </For>
    </>
  )
}

let popup: { closed: boolean; location: { href: string }; close: () => void }

const netlifyBundle = {
  app: "netlify",
  appMcpUrl: "https://netlify-mcp.netlify.app/mcp",
  repository: "https://github.com/netlify/context-and-tools",
  commit: "905256ef236890a842be1ff1c5fd6bb07baa1890",
  plugin: "netlify-skills",
  reviewed: "DITTO-1580, 2026-11-12",
  mcpUrls: ["https://mcp.netlify.com/mcp"],
}

beforeEach(() => {
  mocks.plugins = undefined
  mocks.catalog = undefined
  mocks.toastError.mockReset()
  vi.mocked(track).mockReset()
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
  mocks.onManage.mockReset()
  mocks.updateServer.mockReset()
  mocks.updateServer.mockResolvedValue(undefined)
  mocks.deleteServer.mockReset()
  mocks.deleteServer.mockResolvedValue(undefined)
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

  // Every branded connector the backend registry serves is offered as its
  // own app: its name, its translated copy and, when it has one, the
  // API-served logo. A partner added to the registry is covered here without
  // a test of its own.
  it.each(FIXTURE_CONNECTORS.map((c) => [c.id, c] as const))(
    "offers %s as a branded app from the backend catalog",
    (_, connector) => {
      render(() => <Harness />)
      const row = screen.getByTestId(`mcp-${connector.id}`)
      expect(row).toHaveTextContent(connector.name)
      expect(row.dataset.logo).toBe(connector.id)
      expect(row.dataset.description).toBe(connector.description)
      if (connector.logo_url)
        expect(row.dataset.logoUrl?.endsWith(connector.logo_url)).toBe(true)
    }
  )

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

  it("opens a hand-added header server's manager rather than duplicating it", async () => {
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
    expect(mocks.onManage).toHaveBeenCalledWith(
      expect.objectContaining({ id: "granola" })
    )
    expect(mocks.requestSettings).not.toHaveBeenCalled()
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

  it("opens a disabled Granola server's manager instead of a sign-in that cannot finish", async () => {
    mocks.servers = [granolaServer({ enabled: false })]
    render(() => <Harness />)
    expect(screen.getByTestId("mcp-granola").dataset.status).toBe("attention")
    await fireEvent.click(
      screen.getByRole("button", { name: "Connect Granola" })
    )
    expect(mocks.onManage).toHaveBeenCalledWith(
      expect.objectContaining({ id: "granola" })
    )
    expect(mocks.requestSettings).not.toHaveBeenCalled()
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

  describe("managing a connected app", () => {
    const granola = () =>
      official.catalog().find((app) => app.id === "granola")!

    it("lists every server that is the app, and none that is not", () => {
      mocks.servers = [
        granolaServer({ id: "a", oauth_status: "connected" }),
        granolaServer({
          id: "custom",
          name: "Mine",
          config: { url: "https://example.com/mcp", auth_type: "oauth" },
        }),
      ]
      render(() => <Harness />)
      expect(official.serversFor(granola()).map((each) => each.id)).toEqual([
        "a",
      ])
    })

    it("turns the app off and on in its own words", async () => {
      const server = granolaServer({ oauth_status: "connected" })
      mocks.servers = [server]
      render(() => <Harness />)
      await official.setEnabled(granola(), server, false)
      expect(mocks.updateServer).toHaveBeenCalledWith({
        id: "existing",
        request: { enabled: false },
      })
      expect(mocks.toastSuccess).toHaveBeenCalledWith("Granola is off")
    })

    it("disconnects by removing the app's server", async () => {
      const server = granolaServer({ oauth_status: "connected" })
      mocks.servers = [server]
      render(() => <Harness />)
      await official.disconnect(granola(), server)
      expect(mocks.deleteServer).toHaveBeenCalledWith("existing")
      expect(mocks.toastSuccess).toHaveBeenCalledWith("Granola disconnected")
    })

    it("signs in in a window another click already opened", async () => {
      const server = granolaServer({ oauth_status: "expired" })
      mocks.servers = [server]
      render(() => <Harness />)
      await official.connect(granola(), {
        server,
        popup: popup as unknown as Window,
      })
      expect(window.open).not.toHaveBeenCalled()
      expect(mocks.startOAuth).toHaveBeenCalledWith("existing")
      expect(popup.location.href).toBe(
        "https://mcp-auth.granola.ai/oauth2/authorize?x=1"
      )
    })

    it.each(["before", "while"])(
      "stops when the window is closed %s sign-in starts",
      async (when) => {
        const assign = vi.fn()
        vi.stubGlobal("location", { ...window.location, assign })
        const server = granolaServer({ oauth_status: "expired" })
        mocks.servers = [server]
        if (when === "before") popup.closed = true
        else
          mocks.startOAuth.mockImplementation(async () => {
            popup.closed = true
            return { authorization_url: "https://mcp-auth.granola.ai/x" }
          })
        render(() => <Harness />)
        await official.connect(granola(), {
          server,
          popup: popup as unknown as Window,
        })
        expect(mocks.startOAuth).toHaveBeenCalledTimes(
          when === "before" ? 0 : 1
        )
        expect(assign).not.toHaveBeenCalled()
        expect(popup.location.href).toBe("about:blank")
        vi.unstubAllGlobals()
      }
    )

    it("will not disconnect while a sign-in to the same app is starting", async () => {
      const server = granolaServer({ oauth_status: "expired" })
      mocks.servers = [server]
      let finishStart!: (value: { authorization_url: string }) => void
      mocks.startOAuth.mockReturnValue(
        new Promise((done) => (finishStart = done))
      )
      render(() => <Harness />)
      const connecting = official.connect(granola(), { server })
      await official.disconnect(granola(), server)
      expect(mocks.deleteServer).not.toHaveBeenCalled()
      finishStart({ authorization_url: "https://auth.example.com/x" })
      await connecting
      await official.disconnect(granola(), server)
      expect(mocks.deleteServer).toHaveBeenCalledWith("existing")
    })

    it("keeps each app's work separate", async () => {
      const granolaRow = granolaServer({ oauth_status: "expired" })
      const netlifyRow = granolaServer({
        id: "netlify-row",
        name: "Netlify",
        config: {
          url: "https://netlify-mcp.netlify.app/mcp",
          auth_type: "oauth",
        },
        oauth_status: "connected",
      })
      mocks.servers = [granolaRow, netlifyRow]
      let finishStart!: (value: { authorization_url: string }) => void
      mocks.startOAuth.mockReturnValue(
        new Promise((done) => (finishStart = done))
      )
      let finishDelete!: () => void
      mocks.deleteServer.mockReturnValue(
        new Promise<void>((done) => (finishDelete = done))
      )
      render(() => <Harness />)
      const netlifyApp = official.catalog().find((app) => app.id === "netlify")!
      // Granola starts signing in; Netlify disconnects meanwhile.
      const connecting = official.connect(granola(), { server: granolaRow })
      const disconnecting = official.disconnect(netlifyApp, netlifyRow)
      expect(mocks.deleteServer).toHaveBeenCalledWith("netlify-row")
      finishDelete()
      await disconnecting
      // Netlify's finished disconnect leaves Granola's sign-in in place.
      await official.disconnect(granola(), granolaRow)
      expect(mocks.deleteServer).not.toHaveBeenCalledWith("existing")
      expect(official.connecting(granola())).toBe(true)
      finishStart({ authorization_url: "https://auth.example.com/x" })
      await connecting
      expect(official.connecting(granola())).toBe(false)
    })

    it("does not show a disconnect as a sign-in", async () => {
      const server = granolaServer({ oauth_status: "connected" })
      mocks.servers = [server]
      let finishDelete!: () => void
      mocks.deleteServer.mockReturnValue(
        new Promise<void>((done) => (finishDelete = done))
      )
      render(() => <Harness />)
      const disconnecting = official.disconnect(granola(), server)
      expect(official.connecting(granola())).toBe(false)
      expect(official.busy(granola())).toBe(true)
      finishDelete()
      await disconnecting
    })

    it("adds no server before the person's list has loaded", async () => {
      mocks.loaded = false
      render(() => <Harness />)
      const app = FIXTURE_CONNECTORS.find((each) => each.id === "granola")!
      await official.connect(app, { popup: popup as unknown as Window })
      expect(mocks.createServer).not.toHaveBeenCalled()
      expect(popup.close).toHaveBeenCalled()
    })

    it("does not announce a sign-in again before it has happened", async () => {
      const server = granolaServer({ oauth_status: "connected" })
      mocks.servers = [server]
      render(() => <Harness />)
      await official.connect(granola(), { server })
      expect(mocks.startOAuth).toHaveBeenCalledWith("existing")
      expect(mocks.toastSuccess).not.toHaveBeenCalled()
      window.dispatchEvent(new Event("focus"))
      expect(mocks.refetch).toHaveBeenCalled()
    })
  })

  describe("bundled skills (DITTO-1580)", () => {
    it("offers a vendor's skills only for an app with a reviewed bundle", () => {
      mocks.plugins = { installs: [], bundles: [netlifyBundle] }
      render(() => <Harness />)
      const add = screen.getByRole("button", { name: "Add Netlify skills" })
      expect(add.dataset.installed).toBe("false")
      expect(
        screen.queryByRole("button", { name: "Add Granola skills" })
      ).toBeNull()
    })

    it("marks the offer installed once the bundle's install exists", () => {
      mocks.plugins = {
        bundles: [netlifyBundle],
        installs: [
          {
            id: "install-1",
            scope: "account",
            name: "netlify-skills",
            officialApp: "netlify",
            license: "MIT",
            skills: [],
            enabled: true,
            installedAt: "2026-11-12T10:00:00Z",
            updatedAt: "2026-11-12T10:00:00Z",
            pin: {
              repository: netlifyBundle.repository,
              commit: netlifyBundle.commit,
              plugin: "netlify-skills",
              pluginCommit: netlifyBundle.commit,
            },
          },
        ],
      }
      render(() => <Harness />)
      expect(
        screen.getByRole("button", { name: "Add Netlify skills" }).dataset
          .installed
      ).toBe("true")
    })

    it("opens the review for the app and never starts a sign-in", async () => {
      mocks.plugins = { installs: [], bundles: [netlifyBundle] }
      render(() => <Harness />)
      await fireEvent.click(
        screen.getByRole("button", { name: "Add Netlify skills" })
      )
      await vi.waitFor(() =>
        expect(screen.getByTestId("skills-review").textContent).toBe("netlify")
      )
      expect(mocks.createServer).not.toHaveBeenCalled()
      expect(window.open).not.toHaveBeenCalled()
    })

    it("leaves connecting untouched when the plugin list fails", () => {
      mocks.plugins = undefined
      render(() => <Harness />)
      expect(
        screen.queryByRole("button", { name: "Add Netlify skills" })
      ).toBeNull()
      expect(screen.getByTestId("mcp-netlify").dataset.status).toBe("available")
      expect(screen.getByTestId("list-error").textContent).toBe("false")
    })
  })

  describe("API-key connectors", () => {
    const optia = FIXTURE_CONNECTORS.find((app) => app.auth === "api_key")!
    const KEY = "optia_live_secret123"
    const keyServer = (overrides: Partial<MCPServer> = {}): MCPServer => ({
      id: "optia-srv",
      user_id: "u1",
      name: optia.name,
      transport: "sse",
      config: {
        url: optia.url,
        headers: { Authorization: "Bearer optia_live_old" },
      },
      enabled: true,
      created_at: new Date(0),
      updated_at: new Date(0),
      connector: optia,
      ...overrides,
    })
    // Every place the key could leak to: analytics, toasts and the console.
    const expectKeyNowhere = (key: string) => {
      const seen = JSON.stringify([
        vi.mocked(track).mock.calls,
        mocks.toastSuccess.mock.calls,
        mocks.toastError.mock.calls,
      ])
      expect(seen).not.toContain(key)
    }

    it("is in the fixture with the key contract", () => {
      expect(optia).toBeDefined()
      expect(optia.api_key?.header).toBeTruthy()
    })

    it("asks for the key in its manager rather than opening a sign-in", async () => {
      render(() => <Harness />)
      expect(screen.getByTestId(`mcp-${optia.id}`).dataset.status).toBe(
        "available"
      )
      await fireEvent.click(
        screen.getByRole("button", { name: `Connect ${optia.name}` })
      )
      await vi.waitFor(() =>
        expect(screen.getByTestId("key-entry").textContent).toBe(
          `${optia.id}:new`
        )
      )
      expect(mocks.onManage).toHaveBeenCalledWith(optia)
      expect(window.open).not.toHaveBeenCalled()
      expect(mocks.startOAuth).not.toHaveBeenCalled()
      expect(mocks.createServer).not.toHaveBeenCalled()
    })

    it("opens the key entry from a chat connect link, closing a window it was handed", async () => {
      render(() => <Harness />)
      await fireEvent.click(
        screen.getByRole("button", { name: `Link connect ${optia.name}` })
      )
      await vi.waitFor(() =>
        expect(screen.getByTestId("key-entry").textContent).toBe(
          `${optia.id}:new`
        )
      )
      await official.connect(optia, { popup: popup as unknown as Window })
      expect(popup.close).toHaveBeenCalled()
      expect(mocks.startOAuth).not.toHaveBeenCalled()
    })

    it("creates the server with the key in the connector's header and never signs in", async () => {
      const spec = optia.api_key!
      mocks.createServer.mockResolvedValue(keyServer())
      render(() => <Harness />)
      await fireEvent.click(
        screen.getByRole("button", { name: `Connect ${optia.name}` })
      )
      await vi.waitFor(() =>
        expect(screen.getByTestId("key-entry").textContent).not.toBe("")
      )
      expect(await official.submitKey(optia, `  ${KEY}  `)).toBe(true)
      expect(mocks.createServer).toHaveBeenCalledWith({
        name: optia.name,
        transport: "sse",
        config: {
          url: optia.url,
          auth_type: "headers",
          headers: { [spec.header]: `${spec.scheme} ${KEY}` },
        },
        enabled: true,
        metadata: { official_app: optia.id },
      })
      expect(mocks.refetch).toHaveBeenCalled()
      expect(mocks.startOAuth).not.toHaveBeenCalled()
      expect(window.open).not.toHaveBeenCalled()
      expect(mocks.toastSuccess).toHaveBeenCalledWith(`${optia.name} key saved`)
      await vi.waitFor(() =>
        expect(screen.getByTestId("key-entry").textContent).toBe("")
      )
      expect(track).toHaveBeenCalledWith("apps", {
        action: "official_mcp_connect_key",
        app: optia.id,
      })
      expectKeyNowhere(KEY)
    })

    it.each([
      ["a key with the wrong prefix", "sk_live_secret123"],
      ["an empty key", ""],
      ["a blank key", "   "],
      ["a key with a space inside", "optia_live_abc def"],
    ])("never sends %s", async (_, key) => {
      render(() => <Harness />)
      await fireEvent.click(
        screen.getByRole("button", { name: `Connect ${optia.name}` })
      )
      await vi.waitFor(() =>
        expect(screen.getByTestId("key-entry").textContent).not.toBe("")
      )
      expect(await official.submitKey(optia, key)).toBe(false)
      expect(mocks.createServer).not.toHaveBeenCalled()
      expect(mocks.updateServer).not.toHaveBeenCalled()
      if (key.trim()) expectKeyNowhere(key.trim())
    })

    it("does nothing with a key nobody asked for", async () => {
      render(() => <Harness />)
      expect(await official.submitKey(optia, KEY)).toBe(false)
      expect(mocks.createServer).not.toHaveBeenCalled()
    })

    it("replaces the key on the existing server, keeping its URL", async () => {
      const server = keyServer({
        config: {
          url: "https://www.tryoptia.com/api/mcp",
          headers: {
            authorization: "Bearer optia_live_old",
            "X-Trace": "keep",
          },
        },
      })
      mocks.servers = [server]
      render(() => <Harness />)
      expect(screen.getByTestId(`mcp-${optia.id}`).dataset.status).toBe(
        "connected"
      )
      await official.connect(optia, { server })
      await vi.waitFor(() =>
        expect(screen.getByTestId("key-entry").textContent).toBe(
          `${optia.id}:replace`
        )
      )
      expect(await official.submitKey(optia, KEY)).toBe(true)
      expect(mocks.updateServer).toHaveBeenCalledWith({
        id: server.id,
        request: {
          config: {
            url: "https://www.tryoptia.com/api/mcp",
            auth_type: "headers",
            headers: { "X-Trace": "keep", Authorization: `Bearer ${KEY}` },
          },
          enabled: true,
        },
      })
      expect(mocks.createServer).not.toHaveBeenCalled()
      expect(mocks.startOAuth).not.toHaveBeenCalled()
      expectKeyNowhere(KEY)
    })

    it("reads a server with the key as connected, whatever oauth_status says", () => {
      mocks.servers = [keyServer({ oauth_status: "expired" })]
      render(() => <Harness />)
      expect(screen.getByTestId(`mcp-${optia.id}`).dataset.status).toBe(
        "connected"
      )
      expect(
        screen.queryByRole("button", { name: `Connect ${optia.name}` })
      ).toBeNull()
    })

    it("asks for a key on a server saved without one", async () => {
      const server = keyServer({ config: { url: optia.url } })
      mocks.servers = [server]
      render(() => <Harness />)
      expect(screen.getByTestId(`mcp-${optia.id}`).dataset.status).toBe(
        "attention"
      )
      await fireEvent.click(
        screen.getByRole("button", { name: `Connect ${optia.name}` })
      )
      await vi.waitFor(() =>
        expect(screen.getByTestId("key-entry").textContent).toBe(
          `${optia.id}:new`
        )
      )
    })

    it("asks a disabled server for a key, and saving it turns the server on", async () => {
      const server = keyServer({ enabled: false })
      mocks.servers = [server]
      render(() => <Harness />)
      expect(screen.getByTestId(`mcp-${optia.id}`).dataset.status).toBe(
        "attention"
      )
      await fireEvent.click(
        screen.getByRole("button", { name: `Connect ${optia.name}` })
      )
      expect(mocks.onManage).toHaveBeenCalledWith(optia)
      await vi.waitFor(() =>
        expect(screen.getByTestId("key-entry").textContent).toBe(
          `${optia.id}:replace`
        )
      )
      expect(await official.submitKey(optia, KEY)).toBe(true)
      expect(mocks.updateServer).toHaveBeenCalledWith({
        id: server.id,
        request: expect.objectContaining({ enabled: true }),
      })
    })

    it("never signs in to an API-key app whose key description is unreadable", async () => {
      const broken = { ...optia, api_key: undefined }
      const server = keyServer({ connector: broken })
      mocks.servers = [server]
      render(() => <Harness />)
      await official.connect(broken)
      expect(mocks.onManage).toHaveBeenCalledWith(broken)
      expect(mocks.startOAuth).not.toHaveBeenCalled()
      expect(mocks.createServer).not.toHaveBeenCalled()
      expect(screen.getByTestId("key-entry").textContent).toBe("")
      expect(officialMcpAppStatus(server, broken)).toBe("attention")
    })

    it("reports a saved key as saved even when the list refresh fails", async () => {
      render(() => <Harness />)
      await official.connect(optia)
      await vi.waitFor(() =>
        expect(screen.getByTestId("key-entry").textContent).toBe(
          `${optia.id}:new`
        )
      )
      mocks.refetch.mockRejectedValue(new Error("list refresh failed"))
      expect(await official.submitKey(optia, KEY)).toBe(true)
      expect(mocks.toastSuccess).toHaveBeenCalledWith(`${optia.name} key saved`)
    })

    it("saves nothing when the connection the form was opened for is gone", async () => {
      const server = keyServer()
      const other = keyServer({ id: "optia-other" })
      mocks.servers = [server, other]
      render(() => <Harness />)
      await official.connect(optia, { server })
      await vi.waitFor(() =>
        expect(screen.getByTestId("key-entry").textContent).not.toBe("")
      )
      // The list the hook reads no longer has the selected connection.
      mocks.servers = [other]
      expect(await official.submitKey(optia, KEY)).toBe(false)
      expect(mocks.updateServer).not.toHaveBeenCalled()
      expect(mocks.createServer).not.toHaveBeenCalled()
      // The form closes and says why, instead of a save that can never work.
      await vi.waitFor(() =>
        expect(screen.getByTestId("key-entry").textContent).toBe("")
      )
      expect(mocks.toastError).toHaveBeenCalledWith(
        `That ${optia.name} connection was removed. Connect ${optia.name} again to add a key.`
      )
      expectKeyNowhere(KEY)
    })

    it("moves a row saved for OAuth onto the key", async () => {
      const server = keyServer({
        config: { url: optia.url, auth_type: "oauth" },
        oauth_status: "connected",
      })
      mocks.servers = [server]
      render(() => <Harness />)
      expect(screen.getByTestId(`mcp-${optia.id}`).dataset.status).toBe(
        "attention"
      )
      await official.connect(optia, { server })
      await vi.waitFor(() =>
        expect(screen.getByTestId("key-entry").textContent).not.toBe("")
      )
      expect(await official.submitKey(optia, KEY)).toBe(true)
      expect(mocks.updateServer).toHaveBeenCalledWith({
        id: server.id,
        request: {
          config: {
            url: optia.url,
            auth_type: "headers",
            headers: { Authorization: `Bearer ${KEY}` },
          },
          enabled: true,
        },
      })
      expect(mocks.startOAuth).not.toHaveBeenCalled()
      expectKeyNowhere(KEY)
    })
  })

  // A catalog of OAuth connectors only (every catalog before API keys) is
  // offered and connected exactly as before.
  it("offers an OAuth-only catalog unchanged, every connect a sign-in", async () => {
    mocks.catalog = FIXTURE_CONNECTORS.filter((app) => app.auth === "oauth")
    mocks.createServer.mockResolvedValue(granolaServer({ id: "created" }))
    render(() => <Harness />)
    expect(
      official.apps().map((app) => [app.slug, app.status, !!app.onConnect])
    ).toEqual(mocks.catalog.map((app) => [`mcp-${app.id}`, "available", true]))
    await fireEvent.click(
      screen.getByRole("button", { name: "Connect Granola" })
    )
    await vi.waitFor(() =>
      expect(mocks.startOAuth).toHaveBeenCalledWith("created")
    )
    expect(mocks.onManage).not.toHaveBeenCalled()
    expect(screen.getByTestId("key-entry").textContent).toBe("")
  })
})
