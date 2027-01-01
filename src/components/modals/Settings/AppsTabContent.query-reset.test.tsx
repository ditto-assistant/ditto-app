/// <reference lib="dom" />
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@solidjs/testing-library"
import { QueryClient, QueryClientProvider } from "@tanstack/solid-query"
import { createSignal, flush, For, Loading, Show } from "solid-js"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

type Deferred<T> = { promise: Promise<T>; resolve: (value: T) => void }
function deferred<T>(): Deferred<T> {
  let resolve!: (value: T) => void
  const promise = new Promise<T>((done) => (resolve = done))
  return { promise, resolve }
}

const state = vi.hoisted(() => ({
  pending: undefined as Deferred<unknown> | undefined,
  retryChatLists: vi.fn(),
  githubNeedsAuth: false,
  googleStatusError: false,
  workspaceConnected: [] as string[],
  reconnectGitHub: vi.fn(),
  officialMcpError: false,
  retryOfficialMcp: vi.fn(),
  officialMcpServers: [] as unknown[],
  // Reactive overrides, for tests where the list or its state changes.
  officialMcpServersNow: undefined as (() => unknown[]) | undefined,
  officialMcpErrorNow: undefined as (() => boolean) | undefined,
  officialMcpRefreshing: undefined as (() => boolean) | undefined,
  connectOfficialMcp: vi.fn(),
  fetch: vi.fn<(url: string) => Promise<unknown>>(),
}))

vi.mock("@/hooks/useAuth", () => ({
  useAuth: () => ({ user: () => ({ uid: "apps-user" }) }),
}))
vi.mock("@/lib/fetchDittoAPI", () => ({
  fetchDittoAPIOrThrow: (url: string) => state.fetch(url),
  fetchDittoAPI: () => Promise.resolve({ ok: [], err: null }),
}))
vi.mock("@/components/apps/AppCatalog", () => ({
  default: (props: {
    onRetryNative?: () => void
    nativeApps: {
      slug: string
      name: string
      status?: string
      connected?: boolean
      recommendationSlugs?: string[]
      onManage: () => void
    }[]
  }) => (
    <>
      <button onClick={() => props.onRetryNative?.()}>
        Retry linked connector
      </button>
      <For each={props.nativeApps}>
        {(app) => (
          <button
            type="button"
            data-status={app.status}
            data-connected={String(app.connected)}
            data-recommendation-slugs={app.recommendationSlugs?.join(",") ?? ""}
            onClick={app.onManage}
          >
            Open {app.name}
          </button>
        )}
      </For>
    </>
  ),
}))
vi.mock("@/components/apps/useOfficialMcpApps", async () => {
  const { FIXTURE_CONNECTORS } =
    await import("@/components/connectors/brandedConnectorsFixture")
  const granola = FIXTURE_CONNECTORS.find((each) => each.id === "granola")!
  return {
    useOfficialMcpApps: (options: { onManage: (app: unknown) => void }) => ({
      apps: () => [
        {
          slug: "mcp-granola",
          name: "Granola",
          description: "",
          categories: ["Productivity"],
          connected: false,
          status: "available",
          onManage: () => options.onManage(granola),
        },
      ],
      catalog: () => [granola],
      serversFor: () =>
        state.officialMcpServersNow?.() ?? state.officialMcpServers,
      refreshing: () => state.officialMcpRefreshing?.() ?? false,
      status: () => "attention",
      connecting: () => false,
      busy: () => false,
      connect: state.connectOfficialMcp,
      setEnabled: vi.fn(),
      disconnect: vi.fn(),
      isError: () => state.officialMcpErrorNow?.() ?? state.officialMcpError,
      isPending: () => false,
      retry: state.retryOfficialMcp,
      keyEntry: () => undefined,
      closeKeyEntry: vi.fn(),
      submitKey: vi.fn(),
      skillsReview: () => undefined,
      closeSkillsReview: () => {},
    }),
  }
})
vi.mock("@/components/modals/Settings/GitHubLinkedAccounts", () => ({
  GitHubLinkedAccounts: () => null,
}))
vi.mock("@/components/automations/ToolAccessMatrix", () => ({
  ToolAccessMatrix: () => null,
}))
vi.mock("@/hooks/useGoogleApps", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/hooks/useGoogleApps")>()
  return {
    ...actual,
    useGoogleStatus: (options: Parameters<typeof actual.useGoogleStatus>[0]) =>
      state.googleStatusError
        ? {
            data: undefined,
            isPending: false,
            isSuccess: false,
            isError: true,
            error: new Error("Google status unavailable"),
            refetch: vi.fn(),
          }
        : actual.useGoogleStatus(options),
  }
})
vi.mock("@/hooks/useGoogleOAuth", () => ({
  useGoogleOAuth: () => ({ connect: vi.fn(), isConnecting: () => false }),
}))
vi.mock("@/hooks/useConfirmationDialog", () => ({
  useConfirmationDialog: () => ({ showConfirmationDialog: vi.fn() }),
}))
vi.mock("@/hooks/useGitHub", () => ({
  useGitHubStatus: () => ({
    refetch: vi.fn(),
    isSuccess: true,
    data: {
      connected: true,
      reauthorizationRequired: state.githubNeedsAuth,
      connection: {
        id: "gh1",
        githubLogin: "existing-user",
        avatarUrl: "",
        createdAt: "2026-01-01",
      },
    },
    error: null,
    isPending: false,
    isError: false,
  }),
  useGitHubRepos: () => ({
    isSuccess: true,
    data: [],
    error: null,
    isPending: false,
    isError: false,
  }),
  useGitHubOAuth: () => ({
    connect: state.reconnectGitHub,
    disconnect: vi.fn(),
    prepareAppInstallation: vi.fn(),
    isConnecting: () => false,
    isDisconnecting: () => false,
    isInstalling: () => false,
  }),
}))
vi.mock("@/hooks/useSlack", () => ({
  useSlackStatus: () => ({
    isSuccess: true,
    data: { connected: false },
    error: null,
  }),
}))
vi.mock("@/hooks/useDiscord", () => ({
  useDiscordStatus: () => ({
    isSuccess: true,
    data: { connected: false },
    error: null,
  }),
}))
vi.mock("@/hooks/useBittensorDiscord", () => ({
  useBittensorDiscordConnections: () => ({
    isSuccess: true,
    isError: false,
    isPending: false,
    data: { connections: [] },
    error: null,
    refetch: vi.fn(),
  }),
}))
vi.mock("@/hooks/useFeatures", () => ({
  useFeatures: () => ({
    isSuccess: true,
    data: { features: {} },
    error: null,
    refetch: vi.fn(),
  }),
  useFeature: () => () => false,
}))
vi.mock("@/hooks/useAppStore", () => ({
  useMyAppInvites: () => ({
    isSuccess: true,
    data: { invites: [] },
    error: null,
  }),
  useAcceptAppInvite: () => ({ isPending: false, mutate: vi.fn() }),
  useStoreApps: () => ({ isSuccess: true, data: { apps: [] }, error: null }),
}))
// V2-only surfaces the Apps tab mounts unconditionally.
vi.mock("./useChatApps", () => ({
  useChatApps: () => ({
    apps: () => [],
    loading: () => false,
    error: () => null,
    retryLists: state.retryChatLists,
    refreshConnections: vi.fn(),
    handleConnect: vi.fn(),
    handleDisconnect: vi.fn(),
  }),
}))
vi.mock("@/components/apps/GoogleWorkspaceBundle", () => ({
  GoogleWorkspaceBundleDialog: (props: {
    open: boolean
    first?: { onManage: () => void }
  }) => (
    <Show when={props.open}>
      <button onClick={() => props.first?.onManage()}>Manage older</button>
    </Show>
  ),
  useGoogleWorkspaceBundle: () => ({
    summary: () => ({
      apps: state.workspaceConnected.map((slug) => ({ slug })),
      accounts: [],
      connectedSlugs: state.workspaceConnected,
      attentionApps: [],
      needsAttention: false,
    }),
    isError: () => false,
    isPending: () => false,
    refetch: vi.fn(),
  }),
}))
vi.mock("@/hooks/useGitHubToolPreferences", () => ({
  useGitHubToolPreferences: () => ({
    githubTools: () => false,
    githubReadOnly: () => false,
    setGitHubTools: vi.fn(),
    setGitHubReadOnly: vi.fn(),
    isPending: () => false,
  }),
}))

import AppsTabContent from "./AppsTabContent"
import { requestConnectorManager } from "@/components/apps/connectorManagerRequest"

const google = {
  isConnected: true,
  gmailEnabled: true,
  calendarEnabled: false,
  docsEnabled: false,
  sheetsEnabled: false,
  driveEnabled: false,
  gcpProjectId: null,
  accounts: [
    {
      id: "acct-1",
      email: "work@example.com",
      nickname: "Work",
      isPrimary: true,
    },
  ],
}

beforeEach(() => {
  state.officialMcpError = false
  state.retryOfficialMcp.mockClear()
  state.retryChatLists.mockClear()
  state.pending = undefined
  state.githubNeedsAuth = false
  state.googleStatusError = false
  state.workspaceConnected = []
  state.reconnectGitHub.mockClear()
  state.fetch.mockReset()
  state.fetch.mockImplementation((url) =>
    url === "/api/v4/users/apps-user/google/status"
      ? (state.pending?.promise ?? Promise.resolve(google))
      : Promise.reject(new Error(`Unexpected request ${url}`))
  )
})
afterEach(() => {
  cleanup()
  state.officialMcpServers = []
  state.officialMcpServersNow = undefined
  state.officialMcpErrorNow = undefined
  state.officialMcpRefreshing = undefined
  state.connectOfficialMcp.mockReset()
})

describe("Linked connector retries", () => {
  it("retries the chat-app lists with no feature flags", async () => {
    const client = new QueryClient({
      defaultOptions: { queries: { retry: false } },
    })
    render(() => (
      <QueryClientProvider client={client}>
        <AppsTabContent />
      </QueryClientProvider>
    ))
    await fireEvent.click(
      screen.getByRole("button", { name: "Retry linked connector" })
    )
    expect(state.retryChatLists).toHaveBeenCalledTimes(1)
  })
})

describe("Official MCP apps", () => {
  it("lists vendors' own MCP servers beside the native apps", () => {
    const client = new QueryClient({
      defaultOptions: { queries: { retry: false } },
    })
    render(() => (
      <QueryClientProvider client={client}>
        <AppsTabContent />
      </QueryClientProvider>
    ))
    const granola = screen.getByRole("button", { name: "Open Granola" })
    expect(granola.dataset.status).toBe("available")
  })

  it("opens a branded app's own manager on Connectors", async () => {
    const client = new QueryClient({
      defaultOptions: { queries: { retry: false } },
    })
    render(() => (
      <QueryClientProvider client={client}>
        <AppsTabContent />
      </QueryClientProvider>
    ))
    await fireEvent.click(screen.getByRole("button", { name: "Open Granola" }))
    const dialog = await screen.findByRole("dialog")
    expect(dialog).toHaveTextContent("Granola")
    expect(
      screen.getByRole("button", { name: "Connect Granola" })
    ).toBeInTheDocument()
  })

  it("takes another page's request for a connector's manager, with the sign-in it started", async () => {
    const server = {
      id: "srv-granola",
      name: "Granola",
      config: { url: "https://mcp.granola.ai/mcp", auth_type: "oauth" },
      enabled: true,
      oauth_status: "expired",
    }
    state.officialMcpServers = [server]
    const popup = { close: vi.fn() } as unknown as Window
    requestConnectorManager({
      connectorId: "granola",
      serverId: "srv-granola",
      popup,
    })
    const client = new QueryClient({
      defaultOptions: { queries: { retry: false } },
    })
    render(() => (
      <QueryClientProvider client={client}>
        <AppsTabContent />
      </QueryClientProvider>
    ))
    expect(await screen.findByRole("dialog")).toHaveTextContent("Granola")
    expect(state.connectOfficialMcp).toHaveBeenCalledWith(
      expect.objectContaining({ id: "granola" }),
      { server, popup }
    )
  })

  const granolaServer = {
    id: "srv-granola",
    name: "Granola",
    config: { url: "https://mcp.granola.ai/mcp", auth_type: "oauth" },
    enabled: true,
    oauth_status: "expired",
  }
  const renderApps = () =>
    render(() => (
      <QueryClientProvider
        client={
          new QueryClient({ defaultOptions: { queries: { retry: false } } })
        }
      >
        <AppsTabContent />
      </QueryClientProvider>
    ))

  it("keeps a connector request through a failed load and takes it after the retry", async () => {
    const [failed, setFailed] = createSignal(true)
    state.officialMcpErrorNow = failed
    state.officialMcpServers = [granolaServer]
    const popup = { close: vi.fn() } as unknown as Window
    requestConnectorManager({
      connectorId: "granola",
      serverId: "srv-granola",
      popup,
    })
    renderApps()
    flush()
    expect(state.connectOfficialMcp).not.toHaveBeenCalled()
    expect(popup.close).not.toHaveBeenCalled()
    setFailed(false)
    await waitFor(() =>
      expect(state.connectOfficialMcp).toHaveBeenCalledWith(
        expect.objectContaining({ id: "granola" }),
        { server: granolaServer, popup }
      )
    )
  })

  it("waits for a refreshing list to show the requested server before signing in", async () => {
    const [servers, setServers] = createSignal<unknown[]>([])
    const [refreshing, setRefreshing] = createSignal(true)
    state.officialMcpServersNow = servers
    state.officialMcpRefreshing = refreshing
    const popup = { close: vi.fn() } as unknown as Window
    requestConnectorManager({
      connectorId: "granola",
      serverId: "srv-granola",
      popup,
    })
    renderApps()
    flush()
    expect(popup.close).not.toHaveBeenCalled()
    setServers([granolaServer])
    setRefreshing(false)
    await waitFor(() =>
      expect(state.connectOfficialMcp).toHaveBeenCalledWith(
        expect.objectContaining({ id: "granola" }),
        { server: granolaServer, popup }
      )
    )
    expect(popup.close).not.toHaveBeenCalled()
  })

  it("closes the window when a settled list does not have the requested server", () => {
    const popup = { close: vi.fn() } as unknown as Window
    requestConnectorManager({
      connectorId: "granola",
      serverId: "gone",
      popup,
    })
    renderApps()
    flush()
    expect(popup.close).toHaveBeenCalled()
    expect(state.connectOfficialMcp).not.toHaveBeenCalled()
  })

  it("says when the MCP server list could not load and retries it", async () => {
    state.officialMcpError = true
    const client = new QueryClient({
      defaultOptions: { queries: { retry: false } },
    })
    render(() => (
      <QueryClientProvider client={client}>
        <AppsTabContent />
      </QueryClientProvider>
    ))
    const banner = screen.getByRole("alert")
    expect(banner.textContent).toContain("couldn't be refreshed")
    await fireEvent.click(screen.getByRole("button", { name: "Try again" }))
    expect(state.retryOfficialMcp).toHaveBeenCalledOnce()
    expect(state.retryChatLists).not.toHaveBeenCalled()
    await fireEvent.click(
      screen.getByRole("button", { name: "Retry linked connector" })
    )
    expect(state.retryOfficialMcp).toHaveBeenCalledTimes(2)
  })
})

describe("GitHub access recovery", () => {
  it("prioritizes expired access over a stale connected flag", async () => {
    state.githubNeedsAuth = true
    const client = new QueryClient({
      defaultOptions: { queries: { retry: false } },
    })
    render(() => (
      <QueryClientProvider client={client}>
        <AppsTabContent />
      </QueryClientProvider>
    ))
    await fireEvent.click(
      await screen.findByRole("button", { name: "Open GitHub" })
    )
    expect(
      await screen.findByText("GitHub connection expired")
    ).toBeInTheDocument()
    expect(screen.queryByText("Connected")).not.toBeInTheDocument()
    await fireEvent.click(
      screen.getByRole("button", { name: "Reconnect GitHub" })
    )
    expect(state.reconnectGitHub).toHaveBeenCalledOnce()
  })
})

describe("Apps native Google manager query reset", () => {
  it("shows granted YouTube Analytics independently from Google Workspace", async () => {
    state.fetch.mockResolvedValue({
      ...google,
      youtubeAvailable: true,
      accounts: google.accounts.map((a) => ({ ...a, youtubeAnalytics: true })),
    })
    const client = new QueryClient({
      defaultOptions: { queries: { retry: false } },
    })
    render(() => (
      <QueryClientProvider client={client}>
        <AppsTabContent />
      </QueryClientProvider>
    ))
    const row = await screen.findByRole("button", {
      name: "Open YouTube Analytics",
    })
    expect(row).toHaveAttribute("data-connected", "true")
    await fireEvent.click(row)
    expect(await screen.findByText("work@example.com")).toBeInTheDocument()
    expect(
      await screen.findByRole("button", { name: "Manage Google accounts" })
    ).toBeInTheDocument()
  })
  it("excludes only the catalog services actually covered by native accounts", async () => {
    state.workspaceConnected = ["googledocs", "googlesheets"]
    const client = new QueryClient({
      defaultOptions: { queries: { retry: false } },
    })
    render(() => (
      <QueryClientProvider client={client}>
        <AppsTabContent />
      </QueryClientProvider>
    ))
    const googleRow = () => screen.getByRole("button", { name: "Open Google" })
    await waitFor(() =>
      expect(googleRow()).toHaveAttribute(
        "data-recommendation-slugs",
        "googledocs,googlesheets,gmail"
      )
    )
    expect(screen.getByRole("button", { name: "Open GitHub" })).toHaveAttribute(
      "data-recommendation-slugs",
      "github"
    )
    state.fetch.mockRejectedValue(new Error("background Google status outage"))
    await client.invalidateQueries({ queryKey: ["google-status", "apps-user"] })
    await waitFor(() =>
      expect(client.getQueryState(["google-status", "apps-user"])?.status).toBe(
        "error"
      )
    )
    expect(googleRow()).toHaveAttribute("data-connected", "true")
    expect(googleRow()).toHaveAttribute(
      "data-recommendation-slugs",
      "googledocs,googlesheets,gmail"
    )
  })
  it("keeps the older Google connection reachable when its initial status fails", async () => {
    state.googleStatusError = true
    const client = new QueryClient({
      defaultOptions: { queries: { retry: false } },
    })
    render(() => (
      <QueryClientProvider client={client}>
        <AppsTabContent />
      </QueryClientProvider>
    ))
    const openGoogle = await screen.findByRole("button", {
      name: "Open Google",
    })
    expect(openGoogle).toHaveAttribute("data-status", "attention")
    // An initial failure has never supplied accounts to the retained store.
    expect(openGoogle).toHaveAttribute("data-connected", "false")
    expect(openGoogle).toHaveAttribute("data-recommendation-slugs", "")
    await fireEvent.click(openGoogle)
    await fireEvent.click(
      await screen.findByRole("button", { name: "Manage older" })
    )
    expect(
      await screen.findByRole("dialog", {
        name: /^Older Google connection/,
      })
    ).toBeVisible()
  })

  it("keeps the open focused nickname input through a delayed status reset", async () => {
    const client = new QueryClient({
      defaultOptions: {
        queries: { retry: false },
        mutations: { retry: false },
      },
    })
    render(() => (
      <QueryClientProvider client={client}>
        <Loading fallback={<p data-testid="apps-suspended">Loading</p>}>
          <AppsTabContent />
        </Loading>
      </QueryClientProvider>
    ))
    const openGoogle = await screen.findByRole("button", {
      name: "Open Google",
    })
    await fireEvent.click(openGoogle)
    await fireEvent.click(
      await screen.findByRole("button", {
        name: "Manage older",
      })
    )
    const nickname = await screen.findByRole("textbox", {
      name: "Nickname for work@example.com",
    })
    await fireEvent.input(nickname, { target: { value: "Focused draft" } })
    nickname.focus()

    const pending = deferred<unknown>()
    state.pending = pending
    void client.resetQueries({ queryKey: ["google-status", "apps-user"] })
    await waitFor(() =>
      expect(
        client.getQueryState(["google-status", "apps-user"])
      ).toMatchObject({ status: "pending", fetchStatus: "fetching" })
    )
    await waitFor(() => {
      expect(screen.queryByTestId("apps-suspended")).toBeNull()
      expect(
        screen.getByRole("textbox", { name: "Nickname for work@example.com" })
      ).toBe(nickname)
      expect(document.activeElement).toBe(nickname)
      expect(nickname).toHaveValue("Focused draft")
    })
    pending.resolve(google)
  })
})
