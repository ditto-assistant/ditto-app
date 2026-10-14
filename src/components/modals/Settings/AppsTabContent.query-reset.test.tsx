/// <reference lib="dom" />
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@solidjs/testing-library"
import { QueryClient, QueryClientProvider } from "@tanstack/solid-query"
import { For, Suspense } from "solid-js"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

type Deferred<T> = { promise: Promise<T>; resolve: (value: T) => void }
function deferred<T>(): Deferred<T> {
  let resolve!: (value: T) => void
  const promise = new Promise<T>((done) => (resolve = done))
  return { promise, resolve }
}

const state = vi.hoisted(() => ({
  pending: undefined as Deferred<unknown> | undefined,
  servers: [] as import("@/api/mcpServers").MCPServer[],
  balance: vi.fn(),
  githubNeedsAuth: false,
  googleStatusError: false,
  reconnectGitHub: vi.fn(),
  fetch: vi.fn<(url: string) => Promise<unknown>>(),
}))

vi.mock("@/hooks/useAuth", () => ({
  useAuth: () => ({ user: () => ({ uid: "apps-user" }) }),
}))
vi.mock("@/lib/fetchDittoAPI", () => ({
  fetchDittoAPIOrThrow: (url: string) => state.fetch(url),
  fetchDittoAPI: (url: string) =>
    url.includes("ephemeris/validate")
      ? state.balance()
      : Promise.resolve({ ok: [], err: null }),
}))
vi.mock("@/components/apps/AppCatalog", () => ({
  default: (props: {
    nativeApps: {
      slug: string
      name: string
      status?: string
      connected: boolean
      onManage: () => void
    }[]
  }) => (
    <For each={props.nativeApps}>
      {(app) => (
        <button
          type="button"
          data-status={app.status}
          data-connected={app.connected}
          onClick={app.onManage}
        >
          Open {app.name}
        </button>
      )}
    </For>
  ),
}))
vi.mock("@/components/modals/Settings/AppSpendingGrants", () => ({
  default: () => null,
}))
vi.mock("@/components/modals/Settings/AppDataSharing", () => ({
  default: () => null,
}))
vi.mock("@/components/modals/Settings/CrossAppInterop", () => ({
  default: () => null,
}))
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
    useGoogleStatus: () =>
      state.googleStatusError
        ? {
            data: undefined,
            isPending: false,
            isSuccess: false,
            isError: true,
            error: new Error("Google status unavailable"),
            refetch: vi.fn(),
          }
        : actual.useGoogleStatus(),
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
vi.mock("@/hooks/useFeatures", () => ({
  useFeatures: () => ({ isSuccess: true, data: { features: {} }, error: null }),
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
vi.mock("@/hooks/useCodeModePreference", () => ({
  useCodeModePreference: () => ({
    codeMode: () => false,
    setCodeMode: vi.fn(),
    isPending: () => false,
  }),
}))
// V2-only surfaces the Apps tab mounts unconditionally.
vi.mock("./useChatApps", () => ({
  useChatApps: () => ({
    apps: () => [],
    loading: () => false,
    error: () => null,
    retryLists: vi.fn(),
    refreshConnections: vi.fn(),
    handleConnect: vi.fn(),
    handleDisconnect: vi.fn(),
  }),
}))
vi.mock("@/components/apps/GoogleWorkspaceBundle", () => ({
  GoogleWorkspaceBundleDialog: () => null,
  useGoogleWorkspaceBundle: () => ({
    summary: () => ({
      accounts: [],
      connectedSlugs: [],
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
  state.pending = undefined
  state.servers = []
  state.balance.mockReset()
  state.balance.mockResolvedValue({ ok: { connected: true } })
  state.githubNeedsAuth = false
  state.googleStatusError = false
  state.reconnectGitHub.mockClear()
  state.fetch.mockReset()
  state.fetch.mockImplementation((url) =>
    url === "/api/v4/users/apps-user/google/status"
      ? (state.pending?.promise ?? Promise.resolve(google))
      : url === "/api/v2/mcp/servers"
        ? Promise.resolve({ servers: state.servers })
        : Promise.reject(new Error(`Unexpected request ${url}`))
  )
})
afterEach(() => cleanup())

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
    fireEvent.click(await screen.findByRole("button", { name: "Open GitHub" }))
    expect(
      await screen.findByText("GitHub connection expired")
    ).toBeInTheDocument()
    expect(screen.queryByText("Connected")).not.toBeInTheDocument()
    fireEvent.click(screen.getByRole("button", { name: "Reconnect GitHub" }))
    expect(state.reconnectGitHub).toHaveBeenCalledOnce()
  })
})

describe("Apps native Google manager query reset", () => {
  it("keeps legacy Google management reachable when its initial status fails", async () => {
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
      name: "Open Google Workspace (legacy)",
    })
    expect(openGoogle).toHaveAttribute("data-status", "attention")
    fireEvent.click(openGoogle)
    expect(
      await screen.findByRole("dialog", {
        name: /^Google Workspace \(legacy\)/,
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
        <Suspense fallback={<p data-testid="apps-suspended">Loading</p>}>
          <AppsTabContent />
        </Suspense>
      </QueryClientProvider>
    ))
    // The V2 Apps tab lists the legacy Google connection as its own row and
    // opens the manager from there.
    const openGoogle = await screen.findByRole("button", {
      name: "Open Google Workspace (legacy)",
    })
    fireEvent.click(openGoogle)
    const nickname = await screen.findByRole("textbox", {
      name: "Nickname for work@example.com",
    })
    fireEvent.input(nickname, { target: { value: "Focused draft" } })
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

describe("Ephemeris directory validation", () => {
  function connectedServer() {
    return {
      id: "ephemeris",
      name: "ephemeris",
      user_id: "apps-user",
      enabled: true,
      transport: "streamable_http" as const,
      config: { url: "https://ephemeris.cascade.industries/api/mcp" },
      metadata: { integration: "ephemeris" },
      created_at: new Date(),
      updated_at: new Date(),
    }
  }
  function mountDirectory() {
    const client = new QueryClient({
      defaultOptions: { queries: { retry: false } },
    })
    render(() => (
      <QueryClientProvider client={client}>
        <AppsTabContent />
      </QueryClientProvider>
    ))
    return client
  }
  it("keeps a validated connection connected during background validation", async () => {
    state.servers = [connectedServer()]
    const client = mountDirectory()
    await screen.findByRole("button", {
      name: "Open Cascade Ephemeris",
    })
    await waitFor(() =>
      expect(
        screen.getByRole("button", { name: "Open Cascade Ephemeris" })
      ).toHaveAttribute("data-connected", "true")
    )
    const pending = deferred<unknown>()
    state.balance.mockReturnValue(pending.promise)
    void client.invalidateQueries({ queryKey: ["ephemerisValidation"] })
    await waitFor(() => expect(state.balance).toHaveBeenCalledTimes(2))
    expect(
      screen.getByRole("button", { name: "Open Cascade Ephemeris" })
    ).toHaveAttribute("data-connected", "true")
    expect(
      screen.getByRole("button", { name: "Open Cascade Ephemeris" })
    ).toHaveAttribute("data-status", "connected")
    pending.resolve({ err: new Error("revoked") })
    await waitFor(() =>
      expect(
        screen.getByRole("button", { name: "Open Cascade Ephemeris" })
      ).toHaveAttribute("data-status", "attention")
    )
    expect(
      screen.getByRole("button", { name: "Open Cascade Ephemeris" })
    ).toHaveAttribute("data-connected", "false")
  })
  it("clears inactive validation errors after disabling without calling the provider", async () => {
    state.servers = [connectedServer()]
    state.balance.mockResolvedValue({ err: new Error("revoked") })
    const client = mountDirectory()
    await screen.findByText(/Some connection statuses couldn't be refreshed/)
    expect(state.balance).toHaveBeenCalledTimes(1)
    state.servers = [{ ...state.servers[0], enabled: false }]
    await client.invalidateQueries({ queryKey: ["mcpServers"] })
    await waitFor(() =>
      expect(
        screen.queryByText(/Some connection statuses couldn't be refreshed/)
      ).toBeNull()
    )
    expect(state.balance).toHaveBeenCalledTimes(1)
    expect(
      screen.getByRole("button", { name: "Open Cascade Ephemeris" })
    ).toHaveAttribute("data-connected", "false")
  })
})
