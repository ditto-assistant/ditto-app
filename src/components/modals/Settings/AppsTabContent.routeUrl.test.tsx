/// <reference lib="dom" />
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@solidjs/testing-library"
import { QueryClient, QueryClientProvider } from "@tanstack/solid-query"
import { createEffect, flush, For, Show } from "solid-js"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import {
  appDetailRouteState,
  resetAppPageRouteState,
  setAppDetailRouteState,
} from "@/lib/appPageRoutes"
import { instagramLocalAuthClient } from "@/lib/instagramLocalAuth"
import { setTestFlags } from "@/test/featureFlags"

const mockState = vi.hoisted(() => ({
  githubStatus: {
    isSuccess: true,
    isPending: false,
    isError: false,
    data: {
      connected: true,
      reauthorizationRequired: false,
      connection: {
        id: "gh1",
        githubLogin: "test-dev",
        avatarUrl: "",
        createdAt: "2026-01-01",
      },
    } as
      | undefined
      | {
          connected: boolean
          reauthorizationRequired: boolean
          connection: {
            id: string
            githubLogin: string
            avatarUrl: string
            createdAt: string
          }
        },
  },
  lastCatalogProps: null as null | {
    routeAppId?: string
    openNativeAppId?: string
    manageApp?: { slug: string }
    onCloseManageApp?: () => void
    onOpenRouteApp?: (appId: string) => void
    onCloseRouteApp?: () => void
    onInvalidRouteApp?: () => void
    nativeApps?: {
      slug: string
      name: string
      description: string
      connected?: boolean
      status: string
      onManage: () => void
    }[]
  },
}))

vi.mock("@/hooks/useAuth", () => ({
  useAuth: () => ({ user: () => ({ uid: "apps-user" }) }),
}))
vi.mock("@/lib/fetchDittoAPI", () => ({
  fetchDittoAPIOrThrow: () => Promise.resolve({ accounts: [] }),
  fetchDittoAPI: () => Promise.resolve({ ok: [], err: null }),
}))
vi.mock("@/components/apps/AppCatalog", () => ({
  default: (props: {
    routeAppId?: string
    openNativeAppId?: string
    manageApp?: { slug: string }
    onCloseManageApp?: () => void
    onOpenRouteApp?: (appId: string) => void
    onCloseRouteApp?: () => void
    onInvalidRouteApp?: () => void
    nativeApps: {
      slug: string
      name: string
      description: string
      connected?: boolean
      status: string
      onManage: () => void
    }[]
  }) => {
    mockState.lastCatalogProps = props
    return (
      <div>
        <div data-testid="catalog-open-native">
          {props.openNativeAppId ?? ""}
        </div>
        <div data-testid="catalog-manage">{props.manageApp?.slug ?? ""}</div>
        <button type="button" onClick={() => props.onCloseManageApp?.()}>
          Close manager
        </button>
        <div data-testid="catalog-route-app">{props.routeAppId ?? ""}</div>
        <For each={props.nativeApps}>
          {(app) => (
            <button type="button" onClick={app.onManage}>
              Open {app.name}
            </button>
          )}
        </For>
        <button
          type="button"
          onClick={() => props.onInvalidRouteApp?.()}
          data-testid="simulate-invalid-app"
        >
          Invalid app
        </button>
      </div>
    )
  },
}))
vi.mock("@/components/apps/useOfficialMcpApps", () => ({
  useOfficialMcpApps: () => ({
    apps: () => [],
    catalog: () => [],
    serversFor: () => [],
    refreshing: () => false,
    status: () => "available",
    connecting: () => false,
    busy: () => false,
    connect: vi.fn(),
    setEnabled: vi.fn(),
    disconnect: vi.fn(),
    isError: () => false,
    isPending: () => false,
    retry: vi.fn(),
    skillsReview: () => undefined,
    closeSkillsReview: () => {},
  }),
}))
vi.mock("@/components/apps/GoogleWorkspaceBundle", () => ({
  GoogleWorkspaceBundleDialog: (props: {
    open: boolean
    onReview: (slug: string) => void
  }) => (
    <Show when={props.open}>
      <button type="button" onClick={() => props.onReview("gmail")}>
        Review Gmail
      </button>
    </Show>
  ),
  useGoogleWorkspaceBundle: () => ({
    summary: () => ({
      apps: [{ slug: "gmail", name: "Gmail", connections: [] }],
      connectedSlugs: [],
      attentionApps: [],
      needsAttention: false,
    }),
    isPending: () => false,
    isError: () => false,
    refetch: vi.fn(),
  }),
}))
vi.mock("@/components/modals/Settings/GitHubLinkedAccounts", () => ({
  GitHubLinkedAccounts: () => null,
}))
vi.mock("@/components/automations/ToolAccessMatrix", () => ({
  ToolAccessMatrix: () => null,
}))
vi.mock("@/hooks/useGoogleApps", () => ({
  useGoogleStatus: () => ({
    isSuccess: true,
    isPending: false,
    isError: false,
    data: { accounts: [] },
    refetch: vi.fn(),
  }),
  useDisconnectAllGoogleAccounts: () => ({ mutate: vi.fn() }),
}))
vi.mock("@/hooks/useConfirmationDialog", () => ({
  useConfirmationDialog: () => ({ showConfirmationDialog: vi.fn() }),
}))
vi.mock("@/hooks/useGitHub", () => ({
  useGitHubStatus: () => ({
    refetch: vi.fn(),
    get isSuccess() {
      return mockState.githubStatus.isSuccess
    },
    get data() {
      return mockState.githubStatus.data
    },
    error: null,
    get isPending() {
      return mockState.githubStatus.isPending
    },
    get isError() {
      return mockState.githubStatus.isError
    },
  }),
  useGitHubRepos: () => ({
    isSuccess: true,
    data: [],
    error: null,
    isPending: false,
    isError: false,
  }),
  useGitHubOAuth: () => ({
    connect: vi.fn(),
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
vi.mock("@/hooks/useFeatures", async () => {
  const { featuresMock } = await import("@/test/featureFlags")
  return featuresMock
})
vi.mock("./useChatApps", () => ({
  useChatApps: () => ({
    apps: () => [
      {
        id: "slack",
        name: "Slack",
        logoKey: "slack",
        connected: true,
        connection: {
          id: "conn-slack",
          status: "active",
          messageCount: 12,
          isCatchingUp: false,
        },
      },
    ],
    loading: () => false,
    error: () => null,
    retryLists: vi.fn(),
    refreshConnections: vi.fn(),
    handleConnect: vi.fn(),
    handleDisconnect: vi.fn(),
  }),
}))

import AppsTabContent from "./AppsTabContent"

function renderAppsTab() {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  })
  return render(() => (
    <QueryClientProvider client={queryClient}>
      <AppsTabContent />
    </QueryClientProvider>
  ))
}

beforeEach(() => {
  mockState.lastCatalogProps = null
  mockState.githubStatus = {
    isSuccess: true,
    isPending: false,
    isError: false,
    data: {
      connected: true,
      reauthorizationRequired: false,
      connection: {
        id: "gh1",
        githubLogin: "test-dev",
        avatarUrl: "",
        createdAt: "2026-01-01",
      },
    },
  }
  resetAppPageRouteState()
  setTestFlags({ app_page_urls: true })
})

afterEach(() => {
  cleanup()
})

describe("AppsTabContent app-detail URL synchronization", () => {
  it("allows catalog queries to read the route from an effect callback", () => {
    const readRoute = vi.fn()
    renderAppsTab()
    flush()
    // Catalog query options can be evaluated outside the render owner.
    render(() => {
      createEffect(appDetailRouteState, () => {
        readRoute(mockState.lastCatalogProps!.routeAppId)
      })
      return null
    })
    flush()
    expect(readRoute).toHaveBeenCalledWith(undefined)
    setAppDetailRouteState({ appId: "slack", connectionId: null })
    flush()
    expect(readRoute).toHaveBeenLastCalledWith("slack")
  })

  it("syncs opening an app detail to appDetailRouteState and hydrates on reload", () => {
    const view = renderAppsTab()
    flush()

    fireEvent.click(screen.getByRole("button", { name: "Open GitHub" }))
    flush()
    expect(appDetailRouteState()).toEqual({
      appId: "github",
      connectionId: null,
    })

    // Simulate reload with `/settings/apps/slack` hydrated into appDetailRouteState.
    view.unmount()
    setAppDetailRouteState({ appId: "slack", connectionId: null })
    renderAppsTab()
    flush()

    expect(screen.getByTestId("catalog-open-native").textContent).toBe("slack")
  })

  it("clears an unknown app id back to the Apps list view with no crash", () => {
    setAppDetailRouteState({ appId: "nonexistent-app-999", connectionId: null })
    renderAppsTab()
    flush()

    expect(screen.getByTestId("catalog-open-native").textContent).toBe("")
    expect(screen.getByTestId("catalog-route-app").textContent).toBe(
      "nonexistent-app-999"
    )

    fireEvent.click(screen.getByTestId("simulate-invalid-app"))
    flush()

    expect(appDetailRouteState()).toBeNull()
    expect(screen.getByTestId("catalog-route-app").textContent).toBe("")
  })

  it("opens a Google service's account manager from the bundle review", () => {
    setTestFlags({ app_page_urls: false })
    renderAppsTab()
    flush()
    fireEvent.click(
      screen.getByRole("button", { name: "Open Google Workspace" })
    )
    flush()
    fireEvent.click(screen.getByRole("button", { name: "Review Gmail" }))
    flush()
    expect(screen.getByTestId("catalog-manage").textContent).toBe("gmail")
    expect(screen.getByTestId("catalog-open-native").textContent).toBe("")
    expect(appDetailRouteState()).toBeNull()

    fireEvent.click(screen.getByRole("button", { name: "Close manager" }))
    flush()
    expect(screen.getByTestId("catalog-manage").textContent).toBe("")
  })

  it("reviews a Google service on its own route when app pages have URLs", () => {
    renderAppsTab()
    flush()
    fireEvent.click(
      screen.getByRole("button", { name: "Open Google Workspace" })
    )
    flush()
    fireEvent.click(screen.getByRole("button", { name: "Review Gmail" }))
    flush()
    expect(appDetailRouteState()).toEqual({
      appId: "gmail",
      connectionId: null,
    })
    expect(screen.getByTestId("catalog-open-native").textContent).toBe("")
  })

  it("does not write appDetailRouteState when FLAG_APP_PAGE_URLS is off", () => {
    setTestFlags({ app_page_urls: false })
    renderAppsTab()
    flush()

    fireEvent.click(screen.getByRole("button", { name: "Open GitHub" }))
    flush()

    expect(appDetailRouteState()).toBeNull()
  })

  it("hydrates the GitHub route even when initial githubStatus fails with isError", () => {
    mockState.githubStatus = {
      isSuccess: false,
      isPending: false,
      isError: true,
      data: undefined,
    }
    setAppDetailRouteState({ appId: "github", connectionId: null })
    renderAppsTab()
    flush()

    expect(screen.getByTestId("catalog-open-native").textContent).toBe(
      "__github"
    )
  })

  it("clears a permanently unavailable built-in route once features settle", () => {
    setTestFlags({
      app_page_urls: true,
      obsidian: false,
    })
    setAppDetailRouteState({ appId: "obsidian", connectionId: null })
    renderAppsTab()
    flush()

    expect(appDetailRouteState()).toBeNull()
    expect(screen.getByTestId("catalog-open-native").textContent).toBe("")
  })

  it("preserves a dialog opened before FLAG_APP_PAGE_URLS resolves and closes it when a later synced route clears", () => {
    setTestFlags({ app_page_urls: false })
    renderAppsTab()
    flush()

    // Open GitHub before FLAG_APP_PAGE_URLS settles as enabled.
    fireEvent.click(screen.getByRole("button", { name: "Open GitHub" }))
    flush()
    expect(screen.getByTestId("catalog-open-native").textContent).toBe(
      "__github"
    )
    expect(appDetailRouteState()).toBeNull()

    // Resolving the flag enabled with a null route must not close the dialog.
    setTestFlags({ app_page_urls: true })
    flush()
    expect(screen.getByTestId("catalog-open-native").textContent).toBe(
      "__github"
    )

    // Once a route is synced and then cleared, the dialog closes.
    setAppDetailRouteState({ appId: "slack", connectionId: null })
    flush()
    expect(screen.getByTestId("catalog-open-native").textContent).toBe("slack")

    setAppDetailRouteState(null)
    flush()
    expect(screen.getByTestId("catalog-open-native").textContent).toBe("")
  })

  it("opens a chat-app route with no chat_connectors flag (retired)", () => {
    setTestFlags({ app_page_urls: true })
    setAppDetailRouteState({ appId: "slack", connectionId: null })
    renderAppsTab()
    flush()

    expect(screen.getByTestId("catalog-open-native").textContent).toBe("slack")
  })

  it("shows an attention error state on the Instagram row when local status check fails", async () => {
    const statusSpy = vi
      .spyOn(instagramLocalAuthClient, "status")
      .mockResolvedValue({ ok: false, code: "failed" })
    try {
      setTestFlags({ instagram_local_auth: true })
      renderAppsTab()
      flush()

      await waitFor(() => {
        const igRow = mockState.lastCatalogProps?.nativeApps?.find(
          (app) => app.slug === "__instagram_local"
        )
        expect(igRow?.status).toBe("attention")
        expect(igRow?.description).toContain(
          "Could not check local Instagram connection"
        )
        expect(igRow?.description).not.toContain("Connect Instagram inside")
      })
    } finally {
      statusSpy.mockRestore()
    }
  })

  it("shows paused scheduled Instagram notice when write_tools is off without marking Instagram connected", async () => {
    const statusSpy = vi
      .spyOn(instagramLocalAuthClient, "status")
      .mockResolvedValue({
        ok: true,
        value: {
          supported: true,
          platform: "desktop",
          connected: false,
          browserAvailable: true,
          storageBackend: "local_chrome_profile",
          pendingAuth: false,
          userPresenceSupported: false,
          account: null,
          connectedAt: null,
          policy: {
            requireUserPresence: false,
            writeApprovalMode: "always_ask",
          },
        },
      })
    ;(window as { dittoDesktop?: unknown }).dittoDesktop = {
      instagramWrite: {
        execute: vi.fn(),
        listScheduled: vi.fn(async () => ({
          ok: true,
          posts: [
            {
              id: "ig_sched_paused_1",
              proposalId: "p1",
              status: "scheduled",
              scheduledFor: "2026-12-10T15:00:00.000Z",
              caption: "Queued post",
              mediaCount: 1,
              mediaNames: ["a.jpg"],
              isCarousel: false,
              createdAt: "2026-12-09T14:00:00.000Z",
              updatedAt: "2026-12-09T14:00:00.000Z",
            },
          ],
        })),
      },
    }
    try {
      setTestFlags({
        instagram_local_auth: true,
        instagram_write_tools: false,
      })
      renderAppsTab()
      flush()

      await waitFor(() => {
        const igRow = mockState.lastCatalogProps?.nativeApps?.find(
          (app) => app.slug === "__instagram_local"
        )
        expect(igRow?.status).toBe("attention")
        expect(igRow?.connected).toBe(false)
        expect(igRow?.description).toContain(
          "Scheduled Instagram posts are paused while disabled"
        )
      })
    } finally {
      statusSpy.mockRestore()
      delete (window as { dittoDesktop?: unknown }).dittoDesktop
    }
  })
})
