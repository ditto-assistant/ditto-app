import { runSettingsEscapeStep } from "@/lib/settingsEscapeStep"
import { flush } from "solid-js"
/// <reference lib="dom" />
import { TestRouter } from "@/test/renderWithRouter"
import {
  cleanup,
  fireEvent,
  render as renderSolid,
  screen,
  waitFor,
  within,
} from "@solidjs/testing-library"

import { createSignal, createStore } from "solid-js"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { toast } from "@/lib/toast"
import {
  getNotification,
  resetNotificationsForTest,
} from "@/components/notifications/notificationList"
import { resetErrorInboxForTest } from "@/lib/errors/errorInbox"
import { DittoBackendError } from "@/types/errors"
import { QueryClient, QueryClientProvider } from "@tanstack/solid-query"
import { useComposioConnectionCompletion } from "@/hooks/useComposioConnectionCompletion"
import AppCatalog from "./AppCatalog"
import * as composioApi from "@/api/composio"
import type { ComposioApp } from "@/api/composio"
import type { NativeApp } from "@/api/nativeApps"
import type { JSX } from "@solidjs/web"

vi.mock("@/components/apps/ConnectionReach", () => ({
  AccountReach: (props: { mcp?: boolean }) => (
    <p data-testid={props.mcp ? "mcp-reach" : "account-reach"} />
  ),
  HistoryReach: (props: { app: string }) => (
    <p data-testid="history-reach">{props.app}</p>
  ),
}))
vi.mock("@/hooks/useFeatures", () => ({
  useFeature: () => () => mocks.flagsOn(),
}))

vi.mock("@/hooks/useAppRecommendations", () => ({
  useAppRecommendations: (enabled: () => boolean) => {
    mocks.suggestionsEnabled = enabled
    return {
      get data() {
        return mocks.recommendations
      },
      isSuccess: true,
      get isPending() {
        return mocks.recommendationPending
      },
      get isError() {
        return mocks.recommendationError
      },
      refetch: vi.fn(),
    }
  },
}))

vi.mock("@/hooks/useNativeApps", () => ({
  useNativeApps: () => ({
    get data() {
      return { apps: mocks.ownedApps() }
    },
    isSuccess: true,
    isPlaceholderData: false,
    isPending: false,
    get isError() {
      return mocks.ownedAppsError()
    },
    refetch: vi.fn(),
  }),
  useConnectNativeApp: () => ({
    connect: (...args: unknown[]) => mocks.nativeConnect(...args),
    busyApp: () => mocks.nativeBusyApp,
    checkApp: () => mocks.nativeCheckApp,
    isChecking: () => false,
    isConnecting: () => false,
  }),
  useRefreshNativeApps: () => vi.fn(),
  completeNativeAppCallback: vi.fn(),
}))

const mocks = vi.hoisted(() => ({
  flagsOn: (() => true) as () => boolean,
  suggestionsEnabled: (() => false) as () => boolean,
  recommendationError: false,
  recommendationPending: false,
  recommendations: { apps: [] as ComposioApp[], basis: "personalized" },
  ownedApps: (() => []) as () => NativeApp[],
  ownedAppsError: (() => false) as () => boolean,
  nativeConnect: vi.fn(),
  nativeBusyApp: "",
  nativeCheckApp: "",
  connect: vi.fn(),
  disconnect: vi.fn(),
  checkConnection: vi.fn(),
  updateAlias: vi.fn(),
  setDefault: vi.fn(),
  setDefaultPending: undefined as
    | undefined
    | { slug: string; connectionId: string },
  confirm: vi.fn(),
  refetch: vi.fn(),
  fetchNextPage: vi.fn(),
  options: undefined as undefined | (() => Record<string, unknown>),
  attentionOptions: undefined as undefined | (() => Record<string, unknown>),
  filteredAttentionOptions: undefined as
    | undefined
    | (() => Record<string, unknown>),
  catalogApps: undefined as ComposioApp[] | undefined,
  catalogState: undefined as (() => ComposioApp[]) | undefined,
  lookupApps: undefined as ComposioApp[] | undefined,
  lookupState: undefined as (() => ComposioApp[]) | undefined,
  lookupFetching: (() => false) as () => boolean,
  lookupError: (() => false) as () => boolean,
  lookupRefetch: vi.fn(),
  attentionTotal: undefined as number | undefined,
  catalogTotal: undefined as number | undefined,
  issueApps: undefined as ComposioApp[] | undefined,
  catalogUpdatedAt: 0,
  issuesUpdatedAt: 0,
  catalogHasNextPage: true,
  catalogFetchingNextPage: false,
  catalogFetchNextPageError: false,
  catalogPending: false,
  issuesHaveNextPage: true,
  issuesFetchingNextPage: false,
  issuesFetchNextPageError: false,
  attentionPending: false,
  attentionError: false,
  fetchNextAttentionPage: vi.fn(),
}))

const apps: ComposioApp[] = [
  {
    slug: "notebook_lm",
    name: "NotebookLM",
    description: "Search notebooks.",
    categories: ["Productivity"],
    toolCount: 11,
    triggerCount: 0,
    authSchemes: ["OAUTH2"],
    noAuth: false,
    iconUrl: "https://assets.example.com/notebook-lm.png",
    source: "composio" as const,
    connections: [],
    connectionStatus: "setup_required" as const,
    maxConnections: 10,
  },
  {
    slug: "calculator",
    name: "Calculator",
    description: "Evaluate mathematical expressions without an account.",
    categories: ["Utilities"],
    toolCount: 4,
    triggerCount: 0,
    authSchemes: [],
    noAuth: true,
    iconUrl: "https://assets.example.com/calculator.png",
    source: "composio" as const,
    connections: [],
    connectionStatus: "available" as const,
    maxConnections: 10,
  },
  {
    slug: "notion",
    name: "Notion",
    description: "Search and update pages.",
    categories: ["Productivity"],
    toolCount: 53,
    triggerCount: 0,
    authSchemes: ["OAUTH2"],
    noAuth: false,
    iconUrl: "https://assets.example.com/notion.png",
    source: "composio" as const,
    connections: [],
    connectionStatus: "available" as const,
    maxConnections: 10,
  },
  {
    slug: "gmail",
    name: "Gmail",
    description: "Read and send email.",
    categories: ["Communication"],
    toolCount: 42,
    triggerCount: 3,
    authSchemes: ["OAUTH2"],
    noAuth: false,
    iconUrl: "https://assets.example.com/gmail.png",
    source: "composio" as const,
    connections: [
      {
        id: "ca-1",
        status: "ACTIVE" as const,
        alias: "omniaura.ai",
        label: "Work",
        identity: { email: "peyton@omniaura.ai", name: "Peyton Spencer" },
      },
    ],
    connectionStatus: "connected" as const,
    maxConnections: 10,
  },
]

const issueApp = (
  status: ComposioApp["connections"][number]["status"] = "EXPIRED"
): ComposioApp => ({
  ...apps[3],
  slug: "slack",
  name: "Slack",
  description: "Search team messages.",
  connections: [{ ...apps[3].connections[0], id: "ca-slack", status }],
  connectionStatus: "needs_attention",
})

vi.mock("@/hooks/useComposioApps", () => ({
  useComposioApps: (options: () => Record<string, unknown>) => {
    // A lookup by slug (the ?connect= link) answers from its own list, so a
    // test can make it disagree with whatever the search results show.
    if ("slugs" in options())
      return {
        get data() {
          const slugs = (options().slugs as string[] | undefined) ?? []
          const source =
            mocks.lookupState?.() ??
            mocks.lookupApps ??
            mocks.catalogApps ??
            apps
          return {
            pages: [
              {
                apps: source.filter((app) => slugs.includes(app.slug)),
                total: 0,
                categories: [],
              },
            ],
          }
        },
        refetch: mocks.lookupRefetch,
        isPending: false,
        get isSuccess() {
          return !mocks.lookupError()
        },
        isPlaceholderData: false,
        get isFetching() {
          return mocks.lookupFetching()
        },
        get isError() {
          return mocks.lookupError()
        },
        error: null,
      }
    const auxiliary = "enabled" in options()
    const globalAttention = auxiliary && !("query" in options())
    if (globalAttention) mocks.attentionOptions = options
    else if (auxiliary) mocks.filteredAttentionOptions = options
    else mocks.options = options
    return {
      get data() {
        const current = options()
        const query = String(current.query ?? "").toLocaleLowerCase()
        const category = String(current.category ?? "")
        const source = auxiliary
          ? (mocks.issueApps ?? mocks.catalogApps ?? apps)
          : (mocks.catalogState?.() ?? mocks.catalogApps ?? apps)
        const entries = source.filter((app) => {
          if (current.status && app.connectionStatus !== current.status)
            return false
          if (category && !app.categories.includes(category)) return false
          return (
            !query ||
            `${app.name} ${app.description}`.toLocaleLowerCase().includes(query)
          )
        })
        return {
          pages: [
            {
              apps:
                current.sort === "alphabetical"
                  ? entries.toSorted((a, b) =>
                      a.name
                        .toLowerCase()
                        .localeCompare(b.name.toLowerCase(), "en")
                    )
                  : entries,
              total: globalAttention
                ? (mocks.attentionTotal ?? entries.length)
                : auxiliary
                  ? entries.length
                  : (mocks.catalogTotal ?? 1432),
              categories: ["Communication", "Productivity"],
            },
          ],
        }
      },
      get isPending() {
        return globalAttention
          ? mocks.attentionPending
          : !auxiliary && mocks.catalogPending
      },
      get isSuccess() {
        return globalAttention
          ? !mocks.attentionPending && !mocks.attentionError
          : auxiliary || !mocks.catalogPending
      },
      isPlaceholderData: false,
      get isError() {
        return globalAttention && mocks.attentionError
      },
      get error() {
        return globalAttention && mocks.attentionError
          ? new Error("Connection statuses unavailable")
          : null
      },
      get dataUpdatedAt() {
        return auxiliary ? mocks.issuesUpdatedAt : mocks.catalogUpdatedAt
      },
      get hasNextPage() {
        return globalAttention
          ? false
          : auxiliary
            ? mocks.issuesHaveNextPage
            : mocks.catalogHasNextPage
      },
      get isFetchingNextPage() {
        return globalAttention
          ? false
          : auxiliary
            ? mocks.issuesFetchingNextPage
            : mocks.catalogFetchingNextPage
      },
      get isFetchNextPageError() {
        return globalAttention
          ? false
          : auxiliary
            ? mocks.issuesFetchNextPageError
            : mocks.catalogFetchNextPageError
      },
      refetch: mocks.refetch,
      fetchNextPage: auxiliary
        ? mocks.fetchNextAttentionPage
        : mocks.fetchNextPage,
    }
  },
  useConnectComposioApp: () => ({
    isPending: false,
    variables: undefined,
    mutate: mocks.connect,
  }),
  useDisconnectComposioApp: () => ({
    isPending: false,
    variables: undefined,
    mutate: mocks.disconnect,
  }),
  useCheckComposioConnection: () => ({
    isPending: false,
    isSuccess: false,
    variables: undefined,
    mutate: mocks.checkConnection,
    reset: vi.fn(),
  }),
  useUpdateComposioConnectionAlias: () => ({
    isPending: false,
    variables: undefined,
    mutate: mocks.updateAlias,
  }),
  useSetComposioDefaultConnection: () => ({
    get isPending() {
      return mocks.setDefaultPending !== undefined
    },
    get variables() {
      return mocks.setDefaultPending
    },
    mutate: mocks.setDefault,
  }),
}))

vi.mock("@/hooks/useAuth", () => ({
  useAuth: () => ({ user: () => ({ uid: "app-catalog-user" }) }),
}))

vi.mock("@/hooks/useConfirmationDialog", () => ({
  useConfirmationDialog: () => ({ showConfirmationDialog: mocks.confirm }),
}))

const render = (ui: () => JSX.Element) =>
  renderSolid(() => <TestRouter routes={[{ path: "*", component: ui }]} />)

describe("AppCatalog", () => {
  beforeEach(() => {
    mocks.flagsOn = () => true
    mocks.recommendationError = false
    mocks.recommendationPending = false
    mocks.recommendations = { apps: [], basis: "personalized" }
    mocks.ownedApps = () => []
    mocks.nativeBusyApp = ""
    mocks.nativeCheckApp = ""
    window.history.replaceState({}, "", "/settings/apps")
    localStorage.clear()
    mocks.connect.mockReset().mockResolvedValue({
      redirectUrl: "https://connect.composio.dev/session",
      connectedAccountId: "ca-test",
    })
    mocks.checkConnection.mockReset().mockResolvedValue(undefined)
    mocks.disconnect.mockReset().mockResolvedValue(undefined)
    mocks.updateAlias.mockReset().mockResolvedValue(undefined)
    mocks.setDefault.mockReset().mockResolvedValue(undefined)
    mocks.setDefaultPending = undefined
    mocks.confirm.mockReset()
    mocks.refetch.mockReset()
    mocks.fetchNextPage.mockReset()
    mocks.options = undefined
    mocks.attentionOptions = undefined
    mocks.filteredAttentionOptions = undefined
    mocks.catalogApps = undefined
    mocks.catalogState = undefined
    mocks.lookupApps = undefined
    mocks.lookupState = undefined
    mocks.lookupFetching = () => false
    mocks.lookupRefetch.mockReset()
    mocks.attentionTotal = undefined
    mocks.catalogTotal = undefined
    mocks.issueApps = undefined
    mocks.catalogUpdatedAt = 0
    mocks.issuesUpdatedAt = 0
    mocks.catalogHasNextPage = false
    mocks.catalogFetchingNextPage = false
    mocks.catalogFetchNextPageError = false
    mocks.catalogPending = false
    mocks.issuesHaveNextPage = false
    mocks.issuesFetchingNextPage = false
    mocks.issuesFetchNextPageError = false
    mocks.attentionPending = false
    mocks.attentionError = false
    mocks.fetchNextAttentionPage.mockReset()
  })

  afterEach(cleanup)

  it("shows setup guidance only until the app is connected", () => {
    const base = apps.find((app) => app.slug === "notion")!
    const [catalog, setCatalog] = createSignal<ComposioApp[]>([
      { ...base, setupInstructions: "Create a private token." },
    ])
    mocks.catalogState = catalog
    render(() => <AppCatalog connectionDirectory />)
    expect(screen.getByTestId("account-reach")).toBeInTheDocument()
    expect(screen.getByText(/Create a private token/)).toBeVisible()
    setCatalog([
      {
        ...base,
        connectionStatus: "connected",
        setupInstructions: "Create a private token.",
      },
    ])
    flush()
    expect(screen.queryByText(/Create a private token/)).toBeNull()
    expect(screen.getByText(/Search and update pages/)).toBeVisible()
  })

  it("offers the admin install before sign-in when an app needs one", () => {
    const installUrl =
      "https://auth.monday.com/oauth2/authorize?client_id=x&response_type=install"
    const base = apps.find((app) => app.slug === "notion")!
    const [catalog] = createSignal<ComposioApp[]>([
      { ...base, setupInstructions: "An admin must install it.", installUrl },
    ])
    mocks.catalogState = catalog
    render(() => <AppCatalog connectionDirectory />)
    // The row still says what the app does; the step is beside Continue.
    expect(screen.getByText(/Search and update pages/)).toBeVisible()
    expect(screen.queryByRole("link", { name: "Install in Notion" })).toBeNull()
    fireEvent.click(screen.getByRole("button", { name: /^Connect Notion/ }))
    flush()
    const review = screen.getByRole("region", {
      name: "Review Notion connection",
    })
    expect(
      within(review).getByRole("link", { name: "Install in Notion" })
    ).toHaveAttribute("href", installUrl)
    expect(
      within(review).getByRole("button", { name: "Copy link for an admin" })
    ).toBeVisible()
    expect(
      within(review).getByRole("button", { name: "Continue to Notion" })
    ).toBeEnabled()
  })

  it("offers suggestions with every feature flag off (app_recommendations is retired)", () => {
    mocks.flagsOn = () => false
    render(() => <AppCatalog connectionDirectory />)
    expect(mocks.suggestionsEnabled()).toBe(false)
    fireEvent.click(screen.getByRole("button", { name: "Suggested" }))
    flush()
    expect(mocks.suggestionsEnabled()).toBe(true)
  })

  it("does not announce zero results while suggestions load", () => {
    mocks.recommendationPending = true
    render(() => <AppCatalog connectionDirectory />)
    fireEvent.click(screen.getByRole("button", { name: "Suggested" }))
    flush()
    expect(screen.getByText("Finding apps for you…")).toBeVisible()
    expect(screen.queryByText(/^0 apps$/)).toBeNull()
    expect(
      document.querySelector('p[aria-live="polite"][aria-atomic="true"]')
    ).toBeEmptyDOMElement()
  })

  it.each([false, true])(
    "distinguishes empty suggestions from retrieval failure: %s",
    (failed) => {
      mocks.recommendationError = failed
      render(() => <AppCatalog connectionDirectory />)
      fireEvent.click(screen.getByRole("button", { name: "Suggested" }))
      flush()
      if (failed) {
        expect(
          screen.getByText("Suggestions couldn't load. Try All apps.")
        ).toBeInTheDocument()
        expect(
          screen.queryByText(
            "No suggestions match these filters. Try All apps."
          )
        ).not.toBeInTheDocument()
      } else {
        expect(
          screen.getByText("No suggestions match these filters. Try All apps.")
        ).toBeInTheDocument()
      }
    }
  )

  it("only shows the active directory's empty message for an unmatched search", async () => {
    mocks.catalogState = () => []
    render(() => <AppCatalog connectionDirectory />)
    const search = screen.getByRole("searchbox", { name: "Search connections" })
    fireEvent.input(search, { target: { value: "unmatched-app" } })
    flush()
    const generic = "No apps match these filters."
    await waitFor(() => expect(screen.getByText(generic)).toBeVisible())
    fireEvent.click(screen.getByRole("button", { name: "Suggested" }))
    flush()
    expect(
      screen.getByText("No suggestions match these filters. Try All apps.")
    ).toBeVisible()
    expect(screen.queryByText(generic)).toBeNull()
    fireEvent.click(screen.getByRole("button", { name: "All apps" }))
    flush()
    expect(screen.getByText(generic)).toBeVisible()
  })

  it("shows grounded suggestions in the same directory and only reviews on click", async () => {
    const notion = apps.find((app) => app.slug === "notion")!
    mocks.catalogState = () => []
    mocks.recommendations = {
      apps: [{ ...notion, recommendationReason: "mentioned" }],
      basis: "personalized",
    }
    render(() => <AppCatalog connectionDirectory />)
    expect(screen.getByRole("button", { name: "All apps" })).toHaveAttribute(
      "aria-pressed",
      "true"
    )
    fireEvent.click(screen.getByRole("button", { name: "Suggested" }))
    flush()
    expect(screen.getByRole("button", { name: "All apps" })).toHaveAttribute(
      "aria-pressed",
      "false"
    )
    expect(
      screen.getByText("You mentioned this app in your memories.")
    ).toBeInTheDocument()
    expect(screen.getByText("1 app")).toBeInTheDocument()
    expect(
      screen.queryByRole("button", { name: "Load more apps" })
    ).not.toBeInTheDocument()
    expect(mocks.connect).not.toHaveBeenCalled()
    fireEvent.click(screen.getByRole("button", { name: "Connect Notion" }))
    flush()
    expect(
      screen.getByRole("region", { name: "Review Notion connection" })
    ).toBeInTheDocument()
    expect(mocks.connect).not.toHaveBeenCalled()
    fireEvent.click(screen.getByRole("button", { name: "All apps" }))
    flush()
    expect(screen.getByRole("button", { name: "Suggested" })).toHaveAttribute(
      "aria-pressed",
      "false"
    )
  })

  const classic = (): NativeApp => ({
    id: "teamsnap",
    name: "TeamSnap Classic",
    description:
      "The original TeamSnap app for schedules, rosters and discussions.",
    version: "1",
    source: "ditto",
    enabled: true,
    iconUrl: "",
    categories: ["Sports"],
    connectionStatus: "available",
    statusUnavailable: false,
    providers: [
      { id: "teamsnap-native", authModel: "user_oauth", canConnect: true },
    ],
    connections: [],
    capabilities: [],
  })
  it("reuses the existing chat row and management action for an agent connector", async () => {
    const app = classic()
    app.id = "telegram"
    app.name = "Telegram"
    app.connectionStatus = "connected"
    app.providers = [
      {
        id: "telegram-personal",
        authModel: "chat_connection",
        canConnect: false,
      },
    ]
    mocks.ownedApps = () => [app]
    const manage = vi.fn()
    render(() => (
      <AppCatalog
        connectionDirectory
        nativeApps={[
          {
            slug: "telegram",
            name: "Telegram",
            description: "Existing personal chat",
            categories: ["Communication"],
            connected: true,
            status: "connected",
            onManage: manage,
          },
        ]}
      />
    ))
    const buttons = await screen.findAllByRole("button", {
      name: /(?:Open|Manage) Telegram/,
    })
    expect(buttons).toHaveLength(1)
    await fireEvent.click(buttons[0])
    flush()
    expect(manage).toHaveBeenCalledOnce()
    expect(mocks.nativeConnect).not.toHaveBeenCalled()
  })
  it("keeps GroupMe OAuth account management in its single chat app entry", async () => {
    const app = classic()
    app.id = "groupme"
    app.name = "GroupMe"
    mocks.ownedApps = () => [app]
    const manage = vi.fn()
    render(() => (
      <AppCatalog
        connectionDirectory
        nativeApps={[
          {
            slug: "groupme",
            name: "GroupMe",
            description: "Personal account and chat",
            categories: ["Communication"],
            connected: true,
            status: "connected",
            onManage: manage,
          },
        ]}
      />
    ))
    const buttons = await screen.findAllByRole("button", {
      name: /(?:Open|Manage) GroupMe/,
    })
    expect(buttons).toHaveLength(1)
    await fireEvent.click(buttons[0])
    flush()
    expect(manage).toHaveBeenCalledOnce()
    expect(mocks.nativeConnect).not.toHaveBeenCalled()
  })
  it("keeps a connected GroupMe OAuth account visible before history import", async () => {
    const app = classic()
    app.id = "groupme"
    app.name = "GroupMe"
    app.connectionStatus = "connected"
    mocks.ownedApps = () => [app]
    render(() => (
      <AppCatalog
        connectionDirectory
        nativeApps={[
          {
            slug: "groupme",
            name: "GroupMe",
            description: "Personal account and chat",
            categories: ["Communication"],
            connected: false,
            status: "available",
            onManage: vi.fn(),
          },
        ]}
      />
    ))
    expect(
      await screen.findByRole("button", { name: /(?:Open|Manage) GroupMe/ })
    ).toBeVisible()
    expect(screen.queryByText("GroupMe agent accounts")).toBeNull()
  })
  it.each([
    ["connecting", true, "Connecting"],
    ["connected", false, "Connected"],
  ] as const)(
    "shows GroupMe account status %s with enabled=%s",
    async (connectionStatus, enabled, label) => {
      const app = classic()
      Object.assign(app, {
        id: "groupme",
        name: "GroupMe",
        connectionStatus,
        enabled,
      })
      mocks.ownedApps = () => [app]
      render(() => (
        <AppCatalog
          connectionDirectory
          nativeApps={[
            {
              slug: "groupme",
              name: "GroupMe",
              description: "Personal account and chat",
              categories: ["Communication"],
              connected: false,
              status: "available",
              onManage: vi.fn(),
            },
          ]}
        />
      ))
      await fireEvent.click(screen.getByRole("button", { name: /^All apps$/ }))
      flush()
      const manage = await screen.findByRole("button", {
        name: /(?:Open|Manage) GroupMe/,
      })
      const row = manage.closest<HTMLElement>(".settings-row")!
      await waitFor(() => expect(within(row).getByText(label)).toBeVisible())
      expect(within(row).queryByText("Needs attention")).toBeNull()
    }
  )
  it("retains native management for mixed-provider apps beside the existing chat row", async () => {
    const app = classic()
    app.id = "telegram"
    app.name = "Telegram agent accounts"
    app.providers.push({
      id: "shared-chat",
      authModel: "chat_connection",
      canConnect: false,
    })
    mocks.ownedApps = () => [app]
    render(() => (
      <AppCatalog
        connectionDirectory
        nativeApps={[
          {
            slug: "telegram",
            name: "Telegram",
            description: "Existing chat",
            categories: ["Communication"],
            connected: true,
            status: "connected",
            onManage: vi.fn(),
          },
        ]}
      />
    ))
    await fireEvent.click(screen.getByRole("button", { name: "All apps" }))
    flush()
    expect(
      await screen.findByRole("button", {
        name: "Open Telegram agent accounts",
      })
    ).toBeTruthy()
  })
  it("distinguishes Classic from a noninteractive ONE notice only in Browse/search", async () => {
    mocks.ownedApps = () => [classic()]
    render(() => <AppCatalog connectionDirectory />)
    await fireEvent.click(screen.getByRole("button", { name: "Connected" }))
    flush()
    expect(screen.queryByText("TeamSnap ONE")).toBeNull()
    await fireEvent.click(screen.getByRole("button", { name: "All apps" }))
    flush()
    await screen.findByText("TeamSnap Classic")
    const one = await screen.findByText("TeamSnap ONE")
    const row = one.closest(".settings-row") as HTMLElement
    expect(row).toBeTruthy()
    expect(within(row).getByText("Coming soon")).toBeTruthy()
    expect(within(row).queryByRole("button")).toBeNull()
    expect(within(row).queryByRole("link")).toBeNull()
    expect(row.querySelector("img")?.getAttribute("src")).toBe(
      "/assets/integrations/teamsnap-icon.png"
    )
    expect(
      screen.getByRole("button", { name: "Open TeamSnap Classic" })
    ).toBeTruthy()
    expect(
      screen.queryByRole("button", { name: /^Needs attention/ })
    ).toBeNull()
    await fireEvent.input(
      screen.getByRole("searchbox", { name: "Search connections" }),
      { target: { value: "TeamSnap ONE" } }
    )
    flush()
    await waitFor(() =>
      expect(screen.queryByText("TeamSnap Classic")).toBeNull()
    )
    expect(screen.getByText("TeamSnap ONE")).toBeTruthy()
    await fireEvent.click(screen.getByRole("button", { name: "Connected" }))
    flush()
    expect(screen.queryByText("TeamSnap ONE")).toBeNull()
  })
  // Every row's action is a "Connect" button; without the app's name a screen
  // reader announces a list of identical buttons (DITTO-3991).
  it.each([
    ["", "", "Connect TeamSnap Classic", "Connect"],
    ["", "teamsnap", "Check TeamSnap Classic connection", "Check connection"],
    ["teamsnap", "", "Connecting TeamSnap Classic", "Connecting"],
  ])(
    "names the native connect action after its app (busy=%s, check=%s)",
    async (busy, check, name, text) => {
      mocks.nativeBusyApp = busy
      mocks.nativeCheckApp = check
      mocks.ownedApps = () => [classic()]
      render(() => <AppCatalog connectionDirectory />)
      await fireEvent.click(screen.getByRole("button", { name: "All apps" }))
      flush()
      const row = (
        await screen.findByRole("button", { name: "Open TeamSnap Classic" })
      ).closest(".settings-row") as HTMLElement
      const action = within(row).getByRole("button", { name })
      expect(action).toHaveTextContent(text)
      cleanup()

      render(() => <AppCatalog />)
      const card = (await screen.findByText("TeamSnap Classic")).closest(
        "article"
      ) as HTMLElement
      expect(within(card).getByRole("button", { name })).toHaveTextContent(text)
    }
  )

  it("opens initial permissions before the single OAuth authorization", async () => {
    const app = classic()
    app.providers[0].supportedAccess = ["read", "read_write"]
    mocks.ownedApps = () => [app]
    mocks.nativeConnect.mockReset()
    render(() => <AppCatalog connectionDirectory />)
    await fireEvent.click(screen.getByRole("button", { name: "All apps" }))
    flush()
    const row = (
      await screen.findByRole("button", { name: "Open TeamSnap Classic" })
    ).closest(".settings-row") as HTMLElement
    await fireEvent.click(
      within(row).getByRole("button", { name: "Connect TeamSnap Classic" })
    )
    flush()
    const dialog = await screen.findByRole("dialog", {
      name: "TeamSnap Classic",
    })
    expect(
      (
        within(dialog).getByRole("checkbox", {
          name: /Write access/,
        }) as HTMLInputElement
      ).checked
    ).toBe(true)
    expect(mocks.nativeConnect).not.toHaveBeenCalled()
    await fireEvent.click(
      within(dialog).getByRole("button", { name: "Connect TeamSnap Classic" })
    )
    flush()
    expect(mocks.nativeConnect).toHaveBeenCalledOnce()
    expect(mocks.nativeConnect).toHaveBeenCalledWith(
      "teamsnap",
      "teamsnap-native",
      { access: "read_write" }
    )
  })
  it("withdraws ONE discovery when the current user's Classic rollout is withdrawn", async () => {
    const [apps, setApps] = createSignal([classic()])
    mocks.ownedApps = apps
    render(() => <AppCatalog connectionDirectory />)
    await fireEvent.click(screen.getByRole("button", { name: "All apps" }))
    flush()
    await screen.findByText("TeamSnap ONE")
    setApps([])
    await waitFor(() => expect(screen.queryByText("TeamSnap ONE")).toBeNull())
  })
  it("renders ONE without a fake Manage or Connect action in the general catalog", async () => {
    mocks.ownedApps = () => [classic()]
    render(() => <AppCatalog />)
    const one = await screen.findByText("TeamSnap ONE")
    const row = one.closest("article") as HTMLElement
    expect(within(row).getByText("Coming soon")).toBeTruthy()
    expect(within(row).queryByRole("button")).toBeNull()
    expect(row.querySelector("img")?.getAttribute("src")).toBe(
      "/assets/integrations/teamsnap-icon.png"
    )
    const trigger = screen.getByRole("button", { name: "Connection status" })
    fireEvent.pointerDown(trigger, { button: 0, pointerType: "mouse" })
    fireEvent.pointerUp(trigger, { button: 0, pointerType: "mouse" })
    fireEvent.click(trigger)
    flush()
    const available = await screen.findByRole("menuitemradio", {
      name: "Available",
    })
    fireEvent.pointerDown(available, { button: 0, pointerType: "mouse" })
    fireEvent.pointerUp(available, { button: 0, pointerType: "mouse" })
    fireEvent.click(available)
    flush()
    await waitFor(() => expect(screen.queryByText("TeamSnap ONE")).toBeNull())
    expect(screen.getByText("TeamSnap Classic")).toBeTruthy()
  })

  // A connect flow advertised by a managed provider must not reappear as an
  // action on a row that says no sign-in is required.
  const managed = (canConnect: boolean): NativeApp => ({
    ...classic(),
    id: "ephemeris",
    name: "Ephemeris",
    description: "Managed time-series forecasts.",
    categories: [],
    providers: [
      {
        id: "ephemeris-managed",
        authModel: "managed_credentials",
        canConnect,
      },
    ],
  })
  it.each([false, true])(
    "lists a Ditto-managed app as available with nothing to set up (canConnect=%s)",
    async (canConnect) => {
      mocks.ownedApps = () => [managed(canConnect)]
      mocks.nativeConnect.mockReset()
      render(() => <AppCatalog connectionDirectory />)
      await fireEvent.click(screen.getByRole("button", { name: "All apps" }))
      flush()
      const row = (await screen.findByText("Ephemeris")).closest(
        ".settings-row"
      ) as HTMLElement
      expect(row).toHaveTextContent("No sign-in required")
      expect(within(row).getByText("Available")).toBeTruthy()
      expect(within(row).queryByText(/Set up|Not connected/)).toBeNull()
      expect(within(row).queryByRole("button")).toBeNull()
      expect(screen.queryByRole("dialog")).toBeNull()
      expect(mocks.nativeConnect).not.toHaveBeenCalled()
    }
  )
  it.each([false, true])(
    "shows a Ditto-managed app in the general catalog without Manage or Connect (canConnect=%s)",
    async (canConnect) => {
      mocks.ownedApps = () => [managed(canConnect)]
      mocks.nativeConnect.mockReset()
      render(() => <AppCatalog />)
      const row = (await screen.findByText("Ephemeris")).closest(
        "article"
      ) as HTMLElement
      expect(within(row).getByText("Available")).toBeTruthy()
      expect(within(row).queryByRole("button")).toBeNull()
      expect(mocks.nativeConnect).not.toHaveBeenCalled()
    }
  )

  it("labels paused native cleanup as Manage instead of reconnecting", async () => {
    const manage = vi.fn()
    render(() => (
      <AppCatalog
        connectionDirectory
        nativeApps={[
          {
            slug: "paused",
            name: "Paused app",
            description: "Integration paused",
            categories: [],
            connected: false,
            status: "attention",
            manageOnly: true,
            onManage: manage,
          },
        ]}
      />
    ))
    const button = screen.getByRole("button", { name: "Manage Paused app" })
    expect(
      within(button.closest(".settings-row") as HTMLElement).getAllByText(
        "Manage"
      ).length
    ).toBeGreaterThan(0)
    expect(
      screen.queryByRole("button", { name: "Reconnect Paused app" })
    ).not.toBeInTheDocument()
    fireEvent.click(button)
    flush()
    expect(manage).toHaveBeenCalledOnce()
  })

  it("defaults to a dense list and persists the optional card view", () => {
    render(() => <AppCatalog />)

    expect(screen.getByRole("radio", { name: "List view" })).toHaveAttribute(
      "aria-checked",
      "true"
    )
    fireEvent.click(screen.getByRole("radio", { name: "Card view" }))
    flush()
    expect(localStorage.getItem("apps:catalog-view")).toBe("cards")
  })

  it("keeps featured, search, sort, status, and category server-driven", async () => {
    render(() => <AppCatalog />)

    fireEvent.click(screen.getByRole("button", { name: "Featured" }))
    flush()
    fireEvent.input(screen.getByRole("searchbox"), {
      target: { value: "calendar" },
    })
    flush()
    const sortTrigger = screen.getByRole("button", { name: "Sort apps" })
    fireEvent.pointerDown(sortTrigger, {
      button: 0,
      pointerType: "mouse",
    })
    fireEvent.pointerUp(sortTrigger, { button: 0, pointerType: "mouse" })
    fireEvent.click(sortTrigger)
    flush()
    const recentOption = await screen.findByRole("menuitemradio", {
      name: "Recently updated",
    })
    fireEvent.pointerDown(recentOption, {
      button: 0,
      pointerType: "mouse",
    })
    fireEvent.pointerUp(recentOption, { button: 0, pointerType: "mouse" })
    fireEvent.click(recentOption)
    flush()
    await waitFor(() =>
      expect(screen.queryByRole("menu")).not.toBeInTheDocument()
    )
    const statusTrigger = screen.getByRole("button", {
      name: "Connection status",
    })
    fireEvent.pointerDown(statusTrigger, {
      button: 0,
      pointerType: "mouse",
    })
    fireEvent.pointerUp(statusTrigger, { button: 0, pointerType: "mouse" })
    fireEvent.click(statusTrigger)
    flush()
    const connectedOption = await screen.findByRole("menuitemradio", {
      name: "Connected",
    })
    fireEvent.pointerDown(connectedOption, {
      button: 0,
      pointerType: "mouse",
    })
    fireEvent.pointerUp(connectedOption, { button: 0, pointerType: "mouse" })
    fireEvent.click(connectedOption)
    flush()
    const categoryTrigger = await screen.findByRole("button", {
      name: "App category",
    })
    fireEvent.pointerDown(categoryTrigger, {
      button: 0,
      pointerType: "mouse",
    })
    fireEvent.pointerUp(categoryTrigger, { button: 0, pointerType: "mouse" })
    fireEvent.click(categoryTrigger)
    flush()
    const productivityOption = await screen.findByRole("menuitemradio", {
      name: "Productivity",
    })
    expect(productivityOption.querySelector("svg")).not.toBeNull()
    fireEvent.pointerDown(productivityOption, {
      button: 0,
      pointerType: "mouse",
    })
    fireEvent.pointerUp(productivityOption, {
      button: 0,
      pointerType: "mouse",
    })
    fireEvent.click(productivityOption)
    flush()

    await waitFor(() =>
      expect(screen.queryByRole("menu")).not.toBeInTheDocument()
    )

    await waitFor(() =>
      expect(mocks.options?.()).toMatchObject({
        query: "calendar",
        status: "connected",
        category: "Productivity",
        featured: true,
        sort: "recently_updated",
        limit: 50,
      })
    )

    expect(screen.getByRole("button", { name: "Featured" })).toHaveAttribute(
      "aria-pressed",
      "true"
    )

    expect(
      screen.queryByRole("combobox", { name: "App category" })
    ).not.toBeInTheDocument()
  })

  it("opens the hosted connect flow and confirms disconnects", async () => {
    const popup = {
      opener: window,
      closed: false,
      close: vi.fn(),
      location: { href: "about:blank" },
    }
    const open = vi
      .spyOn(window, "open")
      .mockReturnValue(popup as unknown as Window)
    mocks.connect.mockImplementation(async (_variables) => {
      expect(open).toHaveBeenCalledWith(
        "",
        expect.stringMatching(/^ditto-composio-connect-.*-notion$/),
        "popup,width=560,height=760"
      )
      return { redirectUrl: "https://connect.composio.dev/session" }
    })
    render(() => <AppCatalog />)

    fireEvent.click(screen.getByRole("button", { name: /Connect$/ }))
    flush()
    await waitFor(() =>
      expect(popup.location.href).toBe("https://connect.composio.dev/session")
    )
    expect(popup.opener).toBeNull()

    fireEvent.click(screen.getByRole("button", { name: "Manage" }))
    flush()
    expect(
      screen.getByRole("heading", { name: "Manage Gmail accounts" })
    ).toBeInTheDocument()
    expect(screen.getByText("Work")).toBeInTheDocument()
    expect(screen.getByText("p•••••@omniaura.ai")).toBeInTheDocument()
    expect(screen.queryByText("peyton@omniaura.ai")).not.toBeInTheDocument()
    fireEvent.click(
      screen.getByRole("button", { name: "Reveal account email" })
    )
    flush()
    expect(screen.getByText("peyton@omniaura.ai")).toBeInTheDocument()
    fireEvent.click(screen.getByRole("button", { name: /Disconnect/ }))
    flush()
    expect(mocks.confirm).toHaveBeenCalledWith(
      expect.objectContaining({
        title: "Disconnect Work from Gmail?",
        variant: "destructive",
      })
    )
    open.mockRestore()
  })

  // DITTO-2816: a refused disconnect said only "Couldn't disconnect Gmail."
  // with no reference or Send feedback.
  it("shows a refused disconnect with its reference, not the raw text", async () => {
    resetNotificationsForTest()
    resetErrorInboxForTest()
    mocks.disconnect.mockRejectedValue(
      new DittoBackendError({
        status: 502,
        message: "composio 10.0.4.17 connected_accounts DELETE: EOF",
        ref: "req-composio-2816",
      })
    )
    const toastError = vi.spyOn(toast, "error")
    render(() => <AppCatalog />)

    fireEvent.click(screen.getByRole("button", { name: "Manage" }))
    flush()
    fireEvent.click(screen.getByRole("button", { name: /Disconnect/ }))
    flush()
    const confirmation = mocks.confirm.mock.calls.at(-1)?.[0]
    confirmation.onConfirm()

    await waitFor(() =>
      expect(getNotification("err:composio-disconnect:ca-1")?.error?.ref).toBe(
        "req-composio-2816"
      )
    )
    const entry = getNotification("err:composio-disconnect:ca-1")
    expect(entry?.title).toMatch(/^Couldn't disconnect Gmail/)
    expect(`${entry?.title} ${entry?.body}`).not.toMatch(
      /10\.0\.4\.17|EOF|HTTP \d/
    )
    for (const call of toastError.mock.calls) {
      expect(JSON.stringify(call)).not.toMatch(/10\.0\.4\.17|EOF/)
    }
    toastError.mockRestore()
  })

  it.each([false, true])(
    "reconnects the exact rejected Confluence account even at capacity (%s)",
    (atLimit) => {
      const gmailIndex = apps.findIndex((app) => app.slug === "gmail")
      const previous = apps[gmailIndex]
      apps[gmailIndex] = {
        ...previous,
        slug: "confluence",
        name: "Confluence",
        connectionStatus: "needs_attention",
        maxConnections: atLimit ? 1 : 10,
        connections: [
          {
            ...previous.connections[0],
            status: "ACTIVE",
            needsReconnect: true,
            isDefault: true,
          },
        ],
      }
      try {
        render(() => <AppCatalog />)
        fireEvent.click(screen.getByRole("button", { name: "Manage" }))
        flush()
        expect(screen.getByText("Reconnect required")).toBeInTheDocument()
        expect(screen.queryByText("Ready to use")).not.toBeInTheDocument()
        expect(
          screen.getByText(/Reconnect this account to restore access/)
        ).toBeInTheDocument()
        fireEvent.click(
          screen.getByRole("button", { name: "Check connection" })
        )
        flush()
        expect(mocks.checkConnection).toHaveBeenCalledWith({
          slug: "confluence",
          connectionId: previous.connections[0].id,
        })
        expect(
          screen.getByRole("button", { name: "Reconnect Confluence" })
        ).toBeInTheDocument()
        const reconnect = screen.getByRole("button", {
          name: "Reconnect Confluence",
        })
        expect(reconnect).not.toBeDisabled()
        const open = vi.spyOn(window, "open").mockReturnValue({
          closed: false,
          close: vi.fn(),
          location: { href: "about:blank" },
        } as unknown as Window)
        fireEvent.click(reconnect)
        flush()
        expect(mocks.connect).toHaveBeenCalledWith({
          slug: "confluence",
          connectionId: previous.connections[0].id,
        })
        open.mockRestore()
        expect(mocks.disconnect).not.toHaveBeenCalled()
      } finally {
        apps[gmailIndex] = previous
      }
    }
  )

  // Notices wait while a dialog is open, so each of these looked like the
  // button had done nothing (DITTO-4093, DITTO-3910).
  describe("failures in the account manager", () => {
    const index = apps.findIndex((app) => app.slug === "gmail")
    const previous = apps[index]
    const popup = () =>
      ({
        closed: false,
        close: vi.fn(),
        location: { href: "about:blank" },
      }) as unknown as Window
    const refusal = (code: string) =>
      new DittoBackendError({
        status: 503,
        code,
        action: "retry",
        message: "composio 10.0.4.17: EOF",
        ref: "req-composio-4093",
      })
    const openManager = (
      slug: string,
      name: string,
      connection: Partial<ComposioApp["connections"][number]>
    ) => {
      apps[index] = {
        ...previous,
        slug,
        name,
        connectionStatus: "needs_attention",
        connections: [
          { ...previous.connections[0], ...connection },
          { ...previous.connections[0], id: "ca-other", label: "Other" },
        ],
      }
      render(() => <AppCatalog />)
      fireEvent.click(screen.getByRole("button", { name: "Manage" }))
      flush()
      return within(screen.getByRole("dialog"))
    }
    const press = (dialog: ReturnType<typeof within>, name: string) => {
      fireEvent.click(dialog.getAllByRole("button", { name })[0])
      flush()
    }

    beforeEach(() => {
      resetNotificationsForTest()
      resetErrorInboxForTest()
    })
    afterEach(() => {
      apps[index] = previous
      vi.restoreAllMocks()
    })

    it("says a reconnect failed, beside its account, and clears it on the next try", async () => {
      vi.spyOn(window, "open").mockImplementation(popup)
      mocks.connect.mockRejectedValueOnce(
        refusal("connection_reconnect_unavailable")
      )
      const dialog = openManager("gmail", "Gmail", { status: "EXPIRED" })
      expect(dialog.getByTestId("account-reach")).toBeInTheDocument()
      press(dialog, "Reconnect Gmail")

      const alert = await dialog.findByRole("alert")
      expect(alert).toHaveTextContent("Couldn't reconnect Gmail")
      expect(alert).toHaveTextContent("Try again in a moment.")
      // The panel says to reconnect in place; the failure must not say to
      // disconnect first.
      expect(alert).not.toHaveTextContent(/disconnect/i)
      expect(alert).not.toHaveTextContent(/10\.0\.4\.17|EOF/)
      expect(
        within(alert).getByRole("button", { name: "Send feedback" })
      ).toBeInTheDocument()
      expect(getNotification("err:composio-reconnect:ca-1")?.error?.ref).toBe(
        "req-composio-4093"
      )

      mocks.connect.mockReturnValueOnce(new Promise(() => {}))
      press(dialog, "Reconnect Gmail")
      expect(dialog.queryByRole("alert")).not.toBeInTheDocument()
    })

    it("says a connection check failed", async () => {
      mocks.checkConnection.mockRejectedValueOnce(
        refusal("connection_check_unavailable")
      )
      const dialog = openManager("confluence", "Confluence", {
        needsReconnect: true,
      })
      press(dialog, "Check connection")
      expect(await dialog.findByRole("alert")).toHaveTextContent(
        "Couldn't check the connection"
      )
    })

    it("says a resumed sign-in failed beside that sign-in", async () => {
      vi.spyOn(window, "open").mockImplementation(popup)
      vi.spyOn(composioApi, "completeComposioConnection").mockResolvedValue({
        ok: { connectedAccountId: "ca-1", status: "finished", reused: false },
      })
      mocks.connect.mockRejectedValueOnce(refusal("connect_unavailable"))
      const dialog = openManager("gmail", "Gmail", {
        status: "INITIATED",
        label: undefined,
        identity: undefined,
      })
      press(dialog, "Resume sign-in")
      const alert = await dialog.findByRole("alert")
      expect(alert).toHaveTextContent("Couldn't start the Gmail connection.")
      const adding = dialog.getByRole("heading", {
        name: "Add another account",
      })
      expect(
        alert.compareDocumentPosition(adding) & Node.DOCUMENT_POSITION_FOLLOWING
      ).toBeTruthy()
    })

    it("says pop-ups are blocked when adding an account", async () => {
      vi.spyOn(window, "open").mockReturnValue(null)
      const toastError = vi.spyOn(toast, "error")
      const dialog = openManager("gmail", "Gmail", {})
      press(dialog, "Connect another account")
      expect(await dialog.findByRole("alert")).toHaveTextContent(
        "Allow pop-ups to connect Gmail."
      )
      expect(toastError).not.toHaveBeenCalled()
    })

    it("starts clean when the manager is opened again", async () => {
      vi.spyOn(window, "open").mockReturnValue(null)
      const dialog = openManager("gmail", "Gmail", { status: "EXPIRED" })
      press(dialog, "Reconnect Gmail")
      await dialog.findByRole("alert")
      fireEvent.keyDown(screen.getByRole("dialog"), { key: "Escape" })
      flush()
      await waitFor(() =>
        expect(screen.queryByRole("alert")).not.toBeInTheDocument()
      )
      fireEvent.click(screen.getByRole("button", { name: "Manage" }))
      flush()
      expect(screen.queryByRole("alert")).not.toBeInTheDocument()
    })
  })

  it("retains reconnect tracking after apparent popup closure and ignores another account's completion", async () => {
    const index = apps.findIndex((app) => app.slug === "gmail")
    const previous = apps[index]
    apps[index] = {
      ...previous,
      slug: "confluence",
      name: "Confluence",
      connectionStatus: "needs_attention",
      connections: [{ ...previous.connections[0], needsReconnect: true }],
    }
    const id = previous.connections[0].id
    const popup = {
      closed: false,
      close: vi.fn(),
      location: { href: "about:blank" },
    }
    const open = vi
      .spyOn(window, "open")
      .mockReturnValue(popup as unknown as Window)
    mocks.connect.mockResolvedValue({
      redirectUrl: "https://connect.composio.dev/link",
      connectedAccountId: id,
    })
    const complete = (connectionId?: string) =>
      window.dispatchEvent(
        new StorageEvent("storage", {
          key: "apps:composio-connection-complete",
          newValue: JSON.stringify({ connectionId }),
        })
      )
    try {
      render(() => <AppCatalog />)
      fireEvent.click(screen.getByRole("button", { name: "Manage" }))
      flush()
      fireEvent.click(
        screen.getByRole("button", { name: "Reconnect Confluence" })
      )
      flush()
      complete("ca-other")
      complete()
      expect(mocks.checkConnection).not.toHaveBeenCalled()
      popup.closed = true
      await waitFor(() =>
        expect(mocks.checkConnection).toHaveBeenCalledTimes(1)
      )
      mocks.checkConnection.mockClear()
      complete("ca-other")
      expect(mocks.checkConnection).not.toHaveBeenCalled()
      complete(id)
      expect(mocks.checkConnection).toHaveBeenCalledWith({
        slug: "confluence",
        connectionId: id,
      })
    } finally {
      apps[index] = previous
      open.mockRestore()
    }
  })

  it("offers in-place reconnect for expired OAuth accounts without creating a duplicate", () => {
    const gmailIndex = apps.findIndex((app) => app.slug === "gmail")
    const previous = apps[gmailIndex]
    apps[gmailIndex] = {
      ...previous,
      connectionStatus: "needs_attention",
      connections: [{ ...previous.connections[0], status: "EXPIRED" }],
    }
    const open = vi.spyOn(window, "open").mockReturnValue({
      closed: false,
      close: vi.fn(),
      location: { href: "about:blank" },
    } as unknown as Window)
    try {
      render(() => <AppCatalog />)
      fireEvent.click(screen.getByRole("button", { name: "Manage" }))
      flush()
      expect(screen.getByText("Access expired")).toBeInTheDocument()
      expect(
        screen.getByText(/Reconnect to restore access in place/)
      ).toBeInTheDocument()
      const reconnect = screen.getByRole("button", { name: "Reconnect Gmail" })
      expect(reconnect).toBeEnabled()
      fireEvent.click(reconnect)
      flush()
      expect(mocks.connect).toHaveBeenCalledWith({
        slug: "gmail",
        connectionId: previous.connections[0].id,
        verifyReconnect: true,
      })
      expect(
        screen.getByRole("button", { name: "Connect another account" })
      ).toBeInTheDocument()
      expect(
        screen.getByRole("button", { name: "Disconnect Work" })
      ).toBeInTheDocument()
      expect(mocks.disconnect).not.toHaveBeenCalled()
      fireEvent.click(screen.getByRole("button", { name: "Edit label" }))
      flush()
      expect(
        screen.getByRole("textbox", { name: "Label for Gmail account" })
      ).toHaveValue("Work")
    } finally {
      open.mockRestore()
      apps[gmailIndex] = previous
    }
  })

  it.each(["Cancel", "Save label"])(
    "keeps keyboard focus in the account label controls through %s",
    async (action) => {
      render(() => <AppCatalog />)
      const button = (name: string) => screen.getByRole("button", { name })
      const activate = (name: string) => {
        const target = button(name)
        target.focus()
        fireEvent.click(target, { detail: 0 })
        flush()
      }
      activate("Manage")
      // Wait for the dialog's initial autofocus before navigating its controls.
      await waitFor(() =>
        expect(
          screen.getByRole("dialog").contains(document.activeElement)
        ).toBe(true)
      )
      activate("Edit label")
      const input = screen.getByRole("textbox", {
        name: "Label for Gmail account",
      })
      await waitFor(() => expect(input).toHaveFocus())
      fireEvent.input(input, { target: { value: "Travel" } })
      flush()
      activate(action)
      await waitFor(() => expect(button("Edit label")).toHaveFocus())
      expect(
        fireEvent.keyDown(button("Edit label"), { key: "Enter", repeat: true })
      ).toBe(false)
      expect(fireEvent.keyDown(button("Edit label"), { key: "Enter" })).toBe(
        true
      )
      expect(mocks.updateAlias).toHaveBeenCalledTimes(
        action === "Cancel" ? 0 : 1
      )
    }
  )

  it("does not focus the account label input on pointer activation", async () => {
    render(() => <AppCatalog />)
    fireEvent.click(screen.getByRole("button", { name: "Manage" }))
    flush()
    fireEvent.click(screen.getByRole("button", { name: "Edit label" }), {
      detail: 1,
    })
    flush()
    await Promise.resolve()
    expect(
      screen.getByRole("textbox", { name: "Label for Gmail account" })
    ).not.toHaveFocus()
  })

  // DITTO-3798: a label could be changed but never taken off.
  it("removes an account label when its field is emptied", async () => {
    render(() => <AppCatalog />)
    fireEvent.click(screen.getByRole("button", { name: "Manage" }))
    flush()
    fireEvent.click(screen.getByRole("button", { name: "Edit label" }))
    flush()
    expect(screen.getByRole("button", { name: "Save label" })).toBeDisabled()
    fireEvent.input(
      screen.getByRole("textbox", { name: "Label for Gmail account" }),
      { target: { value: "  " } }
    )
    flush()
    fireEvent.click(screen.getByRole("button", { name: "Remove label" }))
    flush()
    const gmail = apps.find((app) => app.slug === "gmail")!
    expect(mocks.updateAlias).toHaveBeenCalledWith({
      slug: "gmail",
      connectionId: gmail.connections[0].id,
      alias: "",
    })
    await waitFor(() =>
      expect(toast.success).toHaveBeenCalledWith(
        "Account label removed for Gmail."
      )
    )
  })

  it("marks the default account and lets another become default", () => {
    const gmailIndex = apps.findIndex((app) => app.slug === "gmail")
    const previous = apps[gmailIndex]
    apps[gmailIndex] = {
      ...previous,
      connections: [
        { ...previous.connections[0], isDefault: true },
        {
          id: "ca_personal",
          status: "ACTIVE",
          alias: "personal",
          identity: { email: "peyton@gmail.com", name: "" },
          isDefault: false,
        },
      ],
    }
    try {
      render(() => <AppCatalog />)
      fireEvent.click(screen.getByRole("button", { name: "Manage" }))
      flush()
      expect(screen.getAllByText("Default")).toHaveLength(1)
      // Touch and keyboard users get the explanation, not just a tooltip.
      expect(
        screen.getByText("Ditto uses this account unless you name another")
      ).toHaveClass("sr-only")
      expect(
        screen.queryByRole("button", {
          name: "Make Work the default account",
        })
      ).not.toBeInTheDocument()
      fireEvent.click(
        screen.getByRole("button", {
          name: "Make personal the default account",
        })
      )
      flush()
      expect(mocks.setDefault).toHaveBeenCalledWith({
        slug: "gmail",
        connectionId: "ca_personal",
      })
    } finally {
      apps[gmailIndex] = previous
    }
  })

  it("allows one default change at a time per app", () => {
    const gmailIndex = apps.findIndex((app) => app.slug === "gmail")
    const previous = apps[gmailIndex]
    apps[gmailIndex] = {
      ...previous,
      connections: [
        { ...previous.connections[0], isDefault: true },
        { id: "ca_second", status: "ACTIVE", alias: "second" },
        { id: "ca_third", status: "ACTIVE", alias: "third" },
      ],
    }
    mocks.setDefaultPending = { slug: "gmail", connectionId: "ca_second" }
    try {
      render(() => <AppCatalog />)
      fireEvent.click(screen.getByRole("button", { name: "Manage" }))
      flush()
      expect(
        screen.getByRole("button", { name: "Make third the default account" })
      ).toBeDisabled()
      expect(
        screen.getByRole("button", { name: "Make second the default account" })
      ).toBeDisabled()
    } finally {
      apps[gmailIndex] = previous
    }
  })

  it("never badges an inactive account as the default", () => {
    const gmailIndex = apps.findIndex((app) => app.slug === "gmail")
    const previous = apps[gmailIndex]
    apps[gmailIndex] = {
      ...previous,
      connections: [
        { ...previous.connections[0], status: "EXPIRED", isDefault: true },
        {
          id: "ca_second",
          status: "ACTIVE",
          alias: "second",
          isDefault: false,
        },
        {
          id: "ca_third",
          status: "ACTIVE",
          alias: "third",
          isDefault: false,
        },
      ],
    }
    try {
      render(() => <AppCatalog />)
      fireEvent.click(screen.getByRole("button", { name: "Manage" }))
      flush()
      expect(screen.queryByText("Default")).not.toBeInTheDocument()
      expect(
        screen.getByRole("button", { name: "Make second the default account" })
      ).toBeInTheDocument()
    } finally {
      apps[gmailIndex] = previous
    }
  })

  it("hides default controls when only one account is connected", () => {
    render(() => <AppCatalog />)
    fireEvent.click(screen.getByRole("button", { name: "Manage" }))
    flush()
    expect(screen.queryByText("Default")).not.toBeInTheDocument()
    expect(
      screen.queryByRole("button", { name: /the default account/ })
    ).not.toBeInTheDocument()
  })

  it("starts a second hosted connection with one click and no label gate", () => {
    const popup = {
      opener: window,
      closed: false,
      close: vi.fn(),
      location: { href: "about:blank" },
    }
    const open = vi
      .spyOn(window, "open")
      .mockReturnValue(popup as unknown as Window)
    render(() => <AppCatalog />)

    fireEvent.click(screen.getByRole("button", { name: "Manage" }))
    flush()
    expect(
      screen.queryByPlaceholderText("Account label, e.g. Work")
    ).not.toBeInTheDocument()
    fireEvent.click(
      screen.getByRole("button", { name: "Connect another account" })
    )
    flush()

    expect(mocks.connect).toHaveBeenCalledWith({ slug: "gmail" })
    open.mockRestore()
  })

  it("offers legacy Google cleanup after a Google app connects", async () => {
    const onComposioGoogleConnected = vi.fn()
    const popup = {
      opener: window,
      closed: false,
      close: vi.fn(),
      location: { href: "about:blank" },
    }
    const open = vi
      .spyOn(window, "open")
      .mockReturnValue(popup as unknown as Window)
    mocks.connect.mockImplementation(async () => ({
      redirectUrl: "https://connect.composio.dev/session",
      connectedAccountId: "ca-new",
    }))

    render(() => (
      <AppCatalog onComposioGoogleConnected={onComposioGoogleConnected} />
    ))
    fireEvent.click(screen.getByRole("button", { name: "Manage" }))
    flush()
    fireEvent.click(
      screen.getByRole("button", { name: "Connect another account" })
    )
    flush()
    await Promise.resolve()
    window.dispatchEvent(
      new StorageEvent("storage", {
        key: "apps:composio-connection-complete",
      })
    )

    expect(onComposioGoogleConnected).toHaveBeenCalledOnce()
    open.mockRestore()
  })

  it("closes the hosted callback window and notifies the opener", async () => {
    window.history.replaceState(
      {},
      "",
      "/settings/apps?composio_connection=complete"
    )
    const close = vi.spyOn(window, "close").mockImplementation(() => undefined)

    render(() => <AppCatalog />)

    // The opener is told synchronously; closing waits on the bundle runner,
    // which has to decide whether this window still owes another hosted flow.
    expect(
      localStorage.getItem("apps:composio-connection-complete")
    ).not.toBeNull()
    expect(window.location.search).toBe("")
    await waitFor(() => expect(close).toHaveBeenCalledOnce())
    expect(mocks.refetch).toHaveBeenCalled()
    close.mockRestore()
  })

  it("does not start a mutation when the popup is blocked", () => {
    const open = vi.spyOn(window, "open").mockReturnValue(null)
    render(() => <AppCatalog />)

    fireEvent.click(screen.getByRole("button", { name: /^Connect$/ }))
    flush()

    expect(mocks.connect).not.toHaveBeenCalled()
    open.mockRestore()
  })

  it("closes the reserved popup when the connection request fails", async () => {
    const popup = {
      opener: window,
      closed: false,
      close: vi.fn(),
      location: { href: "about:blank" },
    }
    const open = vi
      .spyOn(window, "open")
      .mockReturnValue(popup as unknown as Window)
    mocks.connect.mockImplementation(async () => {
      throw new Error("Connection failed")
    })
    render(() => <AppCatalog />)

    fireEvent.click(screen.getByRole("button", { name: /^Connect$/ }))
    flush()

    await waitFor(() => expect(popup.close).toHaveBeenCalledOnce())
    open.mockRestore()
  })

  it("closes the window and says so when handing it the sign-in page throws", async () => {
    // Navigating a window the user closed while the request was in flight can
    // throw. The success handler must not leave it open, silent and unhandled.
    const close = vi.fn()
    const popup = {
      opener: window,
      closed: false,
      close,
      location: {
        set href(_url: string) {
          throw new Error("window is gone")
        },
        get href() {
          return "about:blank"
        },
      },
    }
    const open = vi
      .spyOn(window, "open")
      .mockReturnValue(popup as unknown as Window)
    const toastError = vi.spyOn(toast, "error")
    mocks.connect.mockResolvedValue({
      redirectUrl: "https://connect.composio.dev/session",
      connectedAccountId: "ca_thrown",
    })
    render(() => <AppCatalog />)

    fireEvent.click(screen.getByRole("button", { name: /^Connect$/ }))
    flush()

    await waitFor(() => expect(close).toHaveBeenCalledOnce())
    expect(toastError).toHaveBeenCalledWith(
      expect.stringMatching(/^Couldn't start the .+ connection\.$/)
    )
    toastError.mockRestore()
    open.mockRestore()
  })

  it("preserves a connection when its popup closes without a completion event", async () => {
    vi.useFakeTimers()
    const popup = {
      opener: window,
      closed: false,
      close: vi.fn(),
      location: { href: "about:blank" },
    }
    const open = vi
      .spyOn(window, "open")
      .mockReturnValue(popup as unknown as Window)
    mocks.connect.mockImplementation(async () => ({
      redirectUrl: "https://connect.composio.dev/session",
      connectedAccountId: "ca-pending",
    }))
    render(() => <AppCatalog />)

    fireEvent.click(screen.getByRole("button", { name: /^Connect$/ }))
    flush()
    await Promise.resolve()
    popup.closed = true
    await vi.advanceTimersByTimeAsync(1_000)

    expect(mocks.disconnect).not.toHaveBeenCalled()
    expect(mocks.refetch).toHaveBeenCalledOnce()
    open.mockRestore()
    vi.useRealTimers()
  })

  it("preserves a connection completed before its popup closes", async () => {
    vi.useFakeTimers()
    const popup = {
      opener: window,
      closed: false,
      close: vi.fn(),
      location: { href: "about:blank" },
    }
    const open = vi
      .spyOn(window, "open")
      .mockReturnValue(popup as unknown as Window)
    mocks.connect.mockImplementation(async () => ({
      redirectUrl: "https://connect.composio.dev/session",
      connectedAccountId: "ca-active",
    }))
    render(() => <AppCatalog />)

    fireEvent.click(screen.getByRole("button", { name: /^Connect$/ }))
    flush()
    await Promise.resolve()
    window.dispatchEvent(
      new StorageEvent("storage", { key: "apps:composio-connection-complete" })
    )
    await Promise.resolve()
    popup.closed = true
    await vi.advanceTimersByTimeAsync(1_000)

    expect(mocks.disconnect).not.toHaveBeenCalled()
    expect(mocks.refetch).toHaveBeenCalledOnce()
    open.mockRestore()
    vi.useRealTimers()
  })

  it("shows no-auth toolkits as ready without an action", () => {
    render(() => <AppCatalog />)

    expect(screen.queryByText("Ready · no setup")).not.toBeInTheDocument()
    expect(
      screen.queryByRole("button", { name: /Enable Calculator/i })
    ).not.toBeInTheDocument()
    expect(mocks.connect).not.toHaveBeenCalled()
  })

  it("never shows apps that require Ditto-side provider setup", () => {
    render(() => <AppCatalog />)

    expect(screen.queryByText("NotebookLM")).not.toBeInTheDocument()
    expect(
      screen.queryByRole("button", { name: /Connect NotebookLM/i })
    ).not.toBeInTheDocument()
  })

  it("pins native integrations into the catalog without a separate vendor section", () => {
    render(() => (
      <AppCatalog
        nativeApps={[
          {
            slug: "whatsapp",
            name: "WhatsApp",
            description:
              "Connect your personal WhatsApp chats to Ditto memory.",
            categories: ["communication"],
            logoKey: "whatsapp",
            connected: false,
            onManage: vi.fn(),
          },
        ]}
      />
    ))

    const rows = screen.getAllByRole("article")
    expect(within(rows[0]).getByText("WhatsApp")).toBeInTheDocument()
    expect(screen.queryByText("Built by Ditto")).not.toBeInTheDocument()
    expect(screen.getByText("1433 apps")).toBeInTheDocument()
  })

  it("deduplicates category casing while filtering native and catalog connections together", async () => {
    render(() => (
      <AppCatalog
        connectionDirectory
        nativeApps={[
          {
            slug: "telegram",
            name: "Telegram",
            description: "Personal chats",
            categories: [" communication "],
            connected: true,
            onManage: vi.fn(),
          },
        ]}
      />
    ))
    fireEvent.click(screen.getByRole("button", { name: /^App category:/ }))
    flush()
    const filters = within(
      await screen.findByRole("group", { name: "Category choices" })
    )
    expect(
      filters.getAllByRole("button", { name: /^communication$/i })
    ).toHaveLength(1)
    await fireEvent.click(
      filters.getByRole("button", { name: "Communication" })
    )
    flush()
    expect(mocks.options?.()).toMatchObject({ category: "Communication" })
    expect(screen.getByText("Telegram", { exact: true })).toBeVisible()
    expect(screen.getByText("Gmail", { exact: true })).toBeVisible()
  })

  it("loads the next server page automatically on scroll and stays keyboard-operable", async () => {
    const callbacks = new Set<IntersectionObserverCallback>()
    const seenOptions: Array<IntersectionObserverInit | undefined> = []
    class StubObserver {
      constructor(
        private readonly cb: IntersectionObserverCallback,
        options?: IntersectionObserverInit
      ) {
        callbacks.add(cb)
        seenOptions.push(options)
      }
      observe() {}
      unobserve() {}
      disconnect() {
        callbacks.delete(this.cb)
      }
      takeRecords(): IntersectionObserverEntry[] {
        return []
      }
    }
    vi.stubGlobal("IntersectionObserver", StubObserver)
    try {
      mocks.catalogHasNextPage = true
      render(() => (
        <div
          data-testid="settings-scroller"
          style={{ "overflow-y": "auto", height: "400px" }}
        >
          <AppCatalog connectionDirectory />
        </div>
      ))

      // Never auto-loads before the user scrolls.
      expect(callbacks.size).toBe(0)
      expect(mocks.fetchNextPage).not.toHaveBeenCalled()

      // Fallback button is visually hidden while auto-scroll is active, yet accessible.
      const fallbackButton = screen.getByRole("button", {
        name: "Load more apps",
      })
      expect(fallbackButton.closest(".sr-only")).not.toBeNull()

      const scroller = screen.getByTestId("settings-scroller")
      Object.defineProperty(scroller, "scrollHeight", {
        value: 2400,
        configurable: true,
      })
      Object.defineProperty(scroller, "clientHeight", {
        value: 400,
        configurable: true,
      })
      fireEvent.scroll(scroller)
      await waitFor(() => expect(callbacks.size).toBe(1))
      expect(seenOptions.at(-1)).toEqual({
        root: scroller,
        rootMargin: "1400px 0px",
      })

      for (const cb of [...callbacks]) {
        cb(
          [{ isIntersecting: true } as IntersectionObserverEntry],
          undefined as unknown as IntersectionObserver
        )
      }
      expect(mocks.fetchNextPage).toHaveBeenCalledOnce()

      // Keyboard fallback remains clickable.
      fireEvent.click(fallbackButton)
      flush()
      expect(mocks.fetchNextPage).toHaveBeenCalledTimes(2)
    } finally {
      vi.unstubAllGlobals()
    }
  })

  it.each([0, 1])(
    "preserves keyboard focus on catalog retry (detail %i)",
    (detail) => {
      mocks.attentionError = true
      render(() => <AppCatalog connectionDirectory />)
      const retry = screen.getByRole("button", { name: "Try again" })
      const search = screen.getByRole("searchbox", {
        name: "Search connections",
      })
      retry.focus()
      mocks.refetch.mockClear()
      fireEvent.click(retry, { detail })
      flush()
      expect(mocks.refetch).toHaveBeenCalled()
      expect(detail === 0 ? search : retry).toHaveFocus()
    }
  )

  it("shows a retry control without auto-retrying when loading the next page fails", () => {
    mocks.catalogHasNextPage = true
    mocks.catalogFetchNextPageError = true
    render(() => <AppCatalog connectionDirectory />)
    const retry = screen.getByRole("button", { name: "Retry loading apps" })
    fireEvent.click(retry)
    flush()
    expect(mocks.fetchNextPage).toHaveBeenCalledOnce()

    // Switching to Suggested hides the catalog pagination error instead of
    // leaving a dead Retry control on an unpaginated tab.
    fireEvent.click(screen.getByRole("button", { name: "Suggested" }))
    flush()
    expect(
      screen.queryByRole("button", { name: "Retry loading apps" })
    ).not.toBeInTheDocument()
  })

  it("hides stale next-page errors when no next page is available", () => {
    mocks.catalogHasNextPage = false
    mocks.catalogFetchNextPageError = true
    render(() => <AppCatalog connectionDirectory />)
    expect(
      screen.queryByRole("button", { name: "Retry loading apps" })
    ).not.toBeInTheDocument()
  })

  it("still paginates connected issues while the primary catalog lane is pending", () => {
    mocks.catalogPending = true
    mocks.catalogHasNextPage = true
    mocks.issueApps = [issueApp()]
    mocks.issuesHaveNextPage = true
    render(() => <AppCatalog connectionDirectory />)

    fireEvent.click(screen.getByRole("button", { name: "Connected" }))
    flush()

    const loadMore = screen.getByRole("button", { name: "Load more apps" })
    fireEvent.click(loadMore)
    flush()
    expect(mocks.fetchNextAttentionPage).toHaveBeenCalledOnce()
    expect(mocks.fetchNextPage).not.toHaveBeenCalled()
  })
  it("opens the connection directory on all apps with working native details", () => {
    const manage = vi.fn()
    localStorage.setItem("apps:catalog-view", "cards")
    render(() => (
      <AppCatalog
        connectionDirectory
        nativeApps={[
          {
            slug: "telegram",
            name: "Telegram",
            description: "Personal chats",
            categories: ["Communication"],
            connected: true,
            onManage: manage,
          },
          {
            slug: "github-native",
            name: "GitHub",
            description: "Code access expired",
            categories: ["Developer tools"],
            connected: false,
            status: "attention",
            onManage: vi.fn(),
          },
        ]}
      />
    ))

    expect(screen.getByRole("button", { name: "All apps" })).toHaveAttribute(
      "aria-pressed",
      "true"
    )
    expect(screen.getByText("Gmail", { exact: true })).toBeInTheDocument()
    expect(screen.queryByText("Notion", { exact: true })).toBeInTheDocument()
    expect(screen.getByText("GitHub", { exact: true })).toBeInTheDocument()
    expect(
      screen
        .getByRole("button", { name: "Reconnect GitHub" })
        .closest(".connection-row")
    ).toHaveTextContent("Code access expired")
    expect(
      screen.queryByRole("radio", { name: "Card view" })
    ).not.toBeInTheDocument()
    fireEvent.click(screen.getByRole("button", { name: "Open Telegram" }))
    flush()
    expect(manage).toHaveBeenCalledOnce()
    expect(mocks.options?.()).toMatchObject({
      status: undefined,
      sort: "popular",
    })
  })

  it("opens catalog accounts from a directory row and keeps revoke behind confirmation", () => {
    render(() => <AppCatalog connectionDirectory />)

    fireEvent.click(screen.getByRole("button", { name: "Open Gmail" }))
    flush()
    const dialog = screen.getByRole("dialog")
    expect(
      within(dialog).getByRole("heading", { name: "Manage Gmail accounts" })
    ).toBeInTheDocument()
    expect(within(dialog).getByText("Work")).toBeInTheDocument()
    fireEvent.click(within(dialog).getByRole("button", { name: /Disconnect/ }))
    flush()
    expect(mocks.confirm).toHaveBeenCalledOnce()
    expect(mocks.disconnect).not.toHaveBeenCalled()
  })

  it("connects from an available directory row without adding actions to no-auth tools", () => {
    const open = vi.spyOn(window, "open").mockReturnValue({
      location: { href: "" },
      opener: null,
      closed: false,
      close: vi.fn(),
    } as unknown as Window)
    render(() => <AppCatalog connectionDirectory />)

    fireEvent.click(screen.getByRole("button", { name: "All apps" }))
    flush()
    expect(screen.getByText(/No sign-in required/)).toBeInTheDocument()
    expect(
      screen.queryByRole("button", { name: /(?:Open|Connect) Calculator/ })
    ).not.toBeInTheDocument()
    fireEvent.click(screen.getByRole("button", { name: "Connect Notion" }))
    flush()
    expect(mocks.connect).not.toHaveBeenCalled()
    expect(
      screen.getByRole("region", { name: "Review Notion connection" })
    ).toHaveTextContent("What this connection adds")
    fireEvent.click(screen.getByRole("button", { name: "Continue to Notion" }))
    flush()
    expect(mocks.connect).toHaveBeenCalledWith({ slug: "notion" })
    open.mockRestore()
  })

  it("opens a chat suggestion for Composio WhatsApp Business without managing personal WhatsApp", async () => {
    window.history.replaceState(
      {},
      "",
      "/connections/apps?connect=whatsapp&connectSource=composio"
    )
    mocks.lookupApps = [
      {
        ...apps.find((app) => app.slug === "notion")!,
        slug: "whatsapp",
        name: "WhatsApp Business",
        description: "Business messaging",
      },
    ]
    const manage = vi.fn()
    render(() => (
      <AppCatalog
        connectionDirectory
        nativePending
        nativeApps={[
          {
            slug: "whatsapp",
            name: "WhatsApp",
            description: "Personal chat",
            categories: ["Communication"],
            connected: false,
            onManage: manage,
          },
        ]}
      />
    ))
    expect(
      await screen.findByRole("region", {
        name: "Review WhatsApp Business connection",
      })
    ).toBeVisible()
    expect(manage).not.toHaveBeenCalled()
    expect(mocks.connect).not.toHaveBeenCalled()
    expect(mocks.nativeConnect).not.toHaveBeenCalled()
    fireEvent.click(
      screen.getByRole("button", { name: "Close connection details" })
    )
    flush()
    await waitFor(() => expect(window.location.search).toBe(""))
  })

  it("opens the real native GitHub manager from a chat suggestion", async () => {
    window.history.replaceState(
      {},
      "",
      "/connections/apps?connect=github&connectSource=ditto"
    )
    const manage = vi.fn()
    render(() => (
      <AppCatalog
        connectionDirectory
        nativeApps={[
          {
            slug: "__github",
            name: "GitHub",
            description: "Repositories",
            categories: ["Developer tools"],
            connected: false,
            onManage: manage,
          },
        ]}
      />
    ))
    await waitFor(() => expect(manage).toHaveBeenCalledTimes(1))
    expect(mocks.connect).not.toHaveBeenCalled()
    expect(mocks.nativeConnect).not.toHaveBeenCalled()
    expect(
      screen.queryByTestId("connector-deep-link-status")
    ).not.toBeInTheDocument()
  })

  it("opens the native Google account manager for a reconnect link", async () => {
    window.history.replaceState(
      {},
      "",
      "/connections/apps?connect=google&connectSource=ditto"
    )
    const manage = vi.fn()
    const workspace = vi.fn()
    render(() => (
      <AppCatalog
        connectionDirectory
        nativeApps={[
          {
            slug: "__google_workspace",
            name: "Google Workspace",
            description: "Gmail, Calendar and more",
            categories: ["Productivity"],
            connected: true,
            onManage: workspace,
          },
          {
            slug: "__google",
            name: "Google Workspace (legacy)",
            description: "Signed in",
            categories: ["Productivity"],
            connected: true,
            onManage: manage,
          },
        ]}
      />
    ))
    await waitFor(() => expect(manage).toHaveBeenCalledTimes(1))
    expect(workspace).not.toHaveBeenCalled()
    expect(mocks.connect).not.toHaveBeenCalled()
    expect(
      screen.queryByTestId("connector-deep-link-status")
    ).not.toBeInTheDocument()
  })

  it("does not route a missing native suggestion to a provider mirror", async () => {
    window.history.replaceState(
      {},
      "",
      "/connections/apps?connect=notion&connectSource=ditto"
    )
    render(() => <AppCatalog connectionDirectory />)
    await waitFor(() =>
      expect(
        screen.getByTestId("connector-deep-link-status")
      ).toHaveTextContent("isn't available")
    )
    expect(
      screen.queryByRole("region", { name: "Review Notion connection" })
    ).not.toBeInTheDocument()
    expect(mocks.connect).not.toHaveBeenCalled()
  })

  it("rejects an unknown chat suggestion source without starting authorization", async () => {
    window.history.replaceState(
      {},
      "",
      "/connections/apps?connect=notion&connectSource=unknown"
    )
    render(() => <AppCatalog connectionDirectory />)
    expect(screen.getByTestId("connector-deep-link-status")).toHaveTextContent(
      "Check the connection link"
    )
    expect(mocks.connect).not.toHaveBeenCalled()
  })

  it("starts an official MCP app's sign-in from a chat connect link instead of its settings", async () => {
    window.history.replaceState(
      {},
      "",
      "/connections/apps?connect=mcp-highlevel&connectSource=ditto"
    )
    const [pending, setPending] = createSignal(true)
    const manage = vi.fn()
    const linkConnect = vi.fn()
    const entry = {
      slug: "mcp-highlevel",
      name: "HighLevel",
      description: "CRM",
      categories: ["CRM"],
      connected: false,
      status: "available" as const,
      onConnect: vi.fn(),
      onLinkConnect: linkConnect,
      onManage: manage,
    }
    render(() => (
      <AppCatalog
        connectionDirectory
        nativePending={pending()}
        nativeApps={pending() ? [] : [entry]}
      />
    ))
    expect(linkConnect).not.toHaveBeenCalled()
    setPending(false)
    await waitFor(() => expect(linkConnect).toHaveBeenCalledOnce())
    expect(manage).not.toHaveBeenCalled()
    expect(mocks.connect).not.toHaveBeenCalled()
  })

  it("waits for native entries and opens GroupMe through its normal management action", async () => {
    window.history.replaceState({}, "", "/settings/apps?connect=groupme&tab=x")
    const [pending, setPending] = createSignal(true)
    const [open, setOpen] = createSignal<string>()
    const manage = vi.fn(() => setOpen("groupme"))
    const entry = {
      slug: "groupme",
      name: "GroupMe",
      description: "Chat",
      categories: ["Communication"],
      connected: false,
      onManage: manage,
    }
    render(() => (
      <AppCatalog
        connectionDirectory
        nativePending={pending()}
        nativeApps={pending() ? [] : [entry]}
        openNativeAppId={open()}
        onCloseNativeApp={() => setOpen(undefined)}
      />
    ))
    expect(screen.getByTestId("connector-deep-link-status")).toHaveTextContent(
      "Loading connection"
    )
    expect(manage).not.toHaveBeenCalled()
    setPending(false)
    await waitFor(() => expect(manage).toHaveBeenCalledOnce())
    expect(window.location.search).toBe("?connect=groupme&tab=x")
    expect(mocks.nativeConnect).not.toHaveBeenCalled()
    setOpen(undefined)
    await waitFor(() => expect(window.location.search).toBe("?tab=x"))
    expect(manage).toHaveBeenCalledOnce()
  })

  it("follows same-surface links and browser Back/Forward without leaving a stale dialog", async () => {
    window.history.replaceState({}, "", "/settings/apps?connect=groupme")
    const [open, setOpen] = createSignal<string>()
    const entries = ["groupme", "telegram"].map((slug) => ({
      slug,
      name: slug,
      description: "Chat",
      categories: ["Communication"],
      connected: true,
      onManage: () => setOpen(slug),
    }))
    render(() => (
      <>
        <a href="/settings/apps?connect=telegram">Choose Telegram</a>
        <output data-testid="open-app">{open()}</output>
        <AppCatalog
          connectionDirectory
          nativeApps={entries}
          openNativeAppId={open()}
          onCloseNativeApp={() => setOpen(undefined)}
        />
      </>
    ))
    await waitFor(() =>
      expect(screen.getByTestId("open-app")).toHaveTextContent("groupme")
    )
    fireEvent.click(screen.getByRole("link", { name: "Choose Telegram" }))
    flush()
    await waitFor(() =>
      expect(screen.getByTestId("open-app")).toHaveTextContent("telegram")
    )
    window.history.back()
    await waitFor(() =>
      expect(screen.getByTestId("open-app")).toHaveTextContent("groupme")
    )
    window.history.forward()
    await waitFor(() =>
      expect(screen.getByTestId("open-app")).toHaveTextContent("telegram")
    )
  })

  it.each(["", "&connectSource=ditto"])(
    "offers retry when native connection lookup fails %s",
    async (source) => {
      window.history.replaceState(
        {},
        "",
        "/settings/apps?connect=groupme" + source
      )
      const retry = vi.fn()
      render(() => (
        <AppCatalog connectionDirectory nativeError onRetryNative={retry} />
      ))
      expect(await screen.findByRole("alert")).toHaveTextContent(
        "Couldn't load this connection"
      )
      fireEvent.click(screen.getByRole("button", { name: "Try again" }))
      flush()
      expect(retry).toHaveBeenCalledOnce()
      expect(window.location.search).toBe("?connect=groupme" + source)
    }
  )

  it("does not open an unavailable native connector or start OAuth", async () => {
    window.history.replaceState({}, "", "/settings/apps?connect=teamsnap-one")
    render(() => <AppCatalog connectionDirectory />)
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "This connection isn't available for your account"
    )
    expect(mocks.nativeConnect).not.toHaveBeenCalled()
    expect(mocks.connect).not.toHaveBeenCalled()
  })

  it("shows malformed identifiers clearly", async () => {
    window.history.replaceState({}, "", "/settings/apps?connect=%3Cbad%3E")
    render(() => <AppCatalog connectionDirectory />)
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Check the connection link"
    )
    fireEvent.click(
      screen.getByRole("button", { name: "Browse apps & services" }),
      { detail: 1 }
    )
    flush()
    expect(screen.getByRole("searchbox")).not.toHaveFocus()
  })

  // backend#4606: a Google Docs sign-in nobody finished left the app reading
  // "Connecting…" with its only button disabled until the provider expired
  // the attempt, so there was no way to remove it or try again.
  const pendingDocs = (): ComposioApp => ({
    ...apps[3],
    slug: "googledocs",
    name: "Google Docs",
    description: "Read and edit documents.",
    connections: [{ id: "ca-docs-pending", status: "INITIATED", alias: "" }],
    connectionStatus: "connecting",
  })

  it.each([
    ["card", () => <AppCatalog />, "Connecting…"],
    ["directory", () => <AppCatalog connectionDirectory />, "Open Google Docs"],
  ] as const)(
    "opens a pending sign-in's account manager from the %s view so it can be cancelled or retried",
    async (_view, ui, name) => {
      mocks.catalogApps = [pendingDocs()]
      mocks.disconnect.mockResolvedValue({ success: true })
      const completeSpy = vi
        .spyOn(composioApi, "completeComposioConnection")
        .mockResolvedValue({
          ok: {
            connectedAccountId: "ca-docs-pending",
            status: "pending",
            reused: false,
          },
        })
      try {
        render(ui)
        if (_view === "directory") {
          expect(
            screen.queryByText("Connected account")
          ).not.toBeInTheDocument()
          expect(
            screen.getByText("Sign-in wasn't finished")
          ).toBeInTheDocument()
        }
        const open = screen.getByRole("button", { name })
        expect(open).toBeEnabled()
        fireEvent.click(open)
        flush()
        const dialog = screen.getByRole("dialog")
        expect(
          within(dialog).getByRole("heading", {
            name: "Manage Google Docs accounts",
          })
        ).toBeInTheDocument()
        expect(
          within(dialog).getByText(/This sign-in hasn't finished/)
        ).toBeInTheDocument()
        const cancelButton = within(dialog).getByRole("button", {
          name: /Cancel Google Docs account sign-in/i,
        })
        expect(cancelButton).toBeEnabled()
        expect(
          within(dialog).getByRole("button", {
            name: "Connect another account",
          })
        ).toBeEnabled()
        fireEvent.click(cancelButton)
        flush()
        await waitFor(() =>
          expect(mocks.disconnect).toHaveBeenCalledWith({
            slug: "googledocs",
            connectionId: "ca-docs-pending",
          })
        )
        expect(mocks.confirm).not.toHaveBeenCalled()
      } finally {
        completeSpy.mockRestore()
      }
    }
  )

  it("preserves a non-GSC pending sign-in that became active before cancel is clicked", async () => {
    mocks.catalogApps = [pendingDocs()]
    const toastSuccess = vi.spyOn(toast, "success")
    const completeSpy = vi
      .spyOn(composioApi, "completeComposioConnection")
      .mockResolvedValue({
        ok: {
          connectedAccountId: "ca-docs-pending",
          status: "active",
          reused: false,
        },
      })
    try {
      render(() => <AppCatalog connectionDirectory />)
      fireEvent.click(screen.getByRole("button", { name: "Open Google Docs" }))
      flush()
      const dialog = screen.getByRole("dialog")
      fireEvent.click(
        within(dialog).getByRole("button", {
          name: /Cancel Google Docs account sign-in/i,
        })
      )
      flush()
      await waitFor(() =>
        expect(toastSuccess).toHaveBeenCalledWith("Google Docs connected.")
      )
      expect(completeSpy).toHaveBeenCalledWith(
        "app-catalog-user",
        "googledocs",
        "ca-docs-pending"
      )
      expect(mocks.disconnect).not.toHaveBeenCalled()
      expect(mocks.refetch).toHaveBeenCalled()
    } finally {
      completeSpy.mockRestore()
      toastSuccess.mockRestore()
    }
  })

  it("shows cancel/retry guidance in the review panel after an OAuth popup closes unfinished", async () => {
    const popup = {
      closed: false,
      close: vi.fn(),
      location: { href: "about:blank" },
    }
    const open = vi
      .spyOn(window, "open")
      .mockReturnValue(popup as unknown as Window)
    const completeSpy = vi
      .spyOn(composioApi, "completeComposioConnection")
      .mockResolvedValue({
        ok: {
          connectedAccountId: "ca-notion-abandoned",
          status: "pending",
          reused: false,
        },
      })
    mocks.connect.mockResolvedValue({
      redirectUrl: "https://connect.composio.dev/link/notion",
      connectedAccountId: "ca-notion-abandoned",
    })
    mocks.disconnect.mockResolvedValue({ success: true })
    localStorage.setItem(
      "apps:pending-composio:app-catalog-user",
      JSON.stringify([
        {
          slug: "notion",
          id: "ca-notion-abandoned",
          started: Date.now(),
          authorizing: true,
        },
      ])
    )
    try {
      // The connect hook is mocked here, so run its completion check directly.
      const CompletionCheck = () => {
        useComposioConnectionCompletion()
        return null
      }
      render(() => (
        <QueryClientProvider client={new QueryClient()}>
          <CompletionCheck />
          <AppCatalog connectionDirectory />
        </QueryClientProvider>
      ))
      fireEvent.click(screen.getByRole("button", { name: "Connect Notion" }))
      flush()
      fireEvent.click(
        screen.getByRole("button", { name: /Continue to Notion/ })
      )
      flush()
      await waitFor(() => expect(mocks.connect).toHaveBeenCalledTimes(1))

      popup.closed = true
      // A closed window is not a failed sign-in: check before saying so, and
      // offer nothing that would delete an account that just connected.
      expect(await screen.findByText("Checking sign-in…")).toBeInTheDocument()
      expect(
        screen.queryByRole("button", { name: "Cancel sign-in" })
      ).not.toBeInTheDocument()
      await waitFor(
        () =>
          expect(
            screen.getByText(/Sign-in window closed before finishing/)
          ).toBeInTheDocument(),
        { timeout: 4_500 }
      )
      const cancelBtn = screen.getByRole("button", { name: "Cancel sign-in" })
      fireEvent.click(cancelBtn)
      flush()
      await waitFor(() =>
        expect(mocks.disconnect).toHaveBeenCalledWith({
          slug: "notion",
          connectionId: "ca-notion-abandoned",
        })
      )
    } finally {
      completeSpy.mockRestore()
      open.mockRestore()
    }
  })

  it("keeps connected management independent of catalog search results", async () => {
    window.history.replaceState({}, "", "/settings/apps?connect=notion")
    mocks.lookupApps = apps.map((app) =>
      app.slug === "notion"
        ? ({
            ...app,
            connectionStatus: "connected",
            connections: [
              { id: "notion-1", status: "ACTIVE", isDefault: true },
            ],
          } as ComposioApp)
        : app
    )
    mocks.catalogApps = []
    render(() => <AppCatalog connectionDirectory />)
    expect(
      await screen.findByRole("heading", { name: "Manage Notion accounts" })
    ).toBeVisible()
    expect(window.location.search).toBe("?connect=notion")
  })

  it("matches directory management for an expired saved account", async () => {
    window.history.replaceState({}, "", "/connections/apps?connect=notion")
    const notion = apps.find((app) => app.slug === "notion")!
    mocks.lookupApps = [
      {
        ...notion,
        connectionStatus: "needs_attention",
        connections: [
          { id: "expired-account", status: "EXPIRED", alias: "Saved account" },
        ],
      } as ComposioApp,
    ]
    mocks.catalogApps = []
    render(() => <AppCatalog connectionDirectory />)
    expect(
      await screen.findByRole("heading", { name: "Manage Notion accounts" })
    ).toBeVisible()
    expect(screen.getByText("Access expired")).toBeVisible()
    expect(
      screen.getByRole("button", { name: "Connect another account" })
    ).toBeVisible()
    expect(
      screen.getByRole("button", { name: "Disconnect Saved account" })
    ).toBeVisible()
    expect(mocks.connect).not.toHaveBeenCalled()
  })

  it("switches a requested setup panel to management after connection completion", async () => {
    window.history.replaceState({}, "", "/connections/apps?connect=notion")
    const notion = apps.find((app) => app.slug === "notion")!
    const [lookup, setLookup] = createSignal([notion])
    mocks.lookupState = lookup
    mocks.catalogApps = []
    render(() => <AppCatalog connectionDirectory />)
    expect(
      await screen.findByRole("region", { name: "Review Notion connection" })
    ).toBeVisible()
    mocks.lookupRefetch.mockImplementation(() =>
      setLookup([
        {
          ...notion,
          connectionStatus: "connected",
          connections: [
            { id: "new-account", status: "ACTIVE", label: "New account" },
          ],
        } as ComposioApp,
      ])
    )
    await Promise.resolve()
    window.dispatchEvent(
      new StorageEvent("storage", { key: "apps:composio-connection-complete" })
    )
    expect(
      await screen.findByRole("heading", { name: "Manage Notion accounts" })
    ).toBeVisible()
    expect(
      screen.queryByRole("region", { name: "Review Notion connection" })
    ).toBeNull()
    expect(screen.getByText("New account")).toBeVisible()
    expect(notion.connections).toHaveLength(0)
    expect(window.location.search).toBe("?connect=notion")
  })

  it("keeps an unsaved account label through an equal lookup refresh", async () => {
    window.history.replaceState({}, "", "/connections/apps?connect=notion")
    const notion = apps.find((app) => app.slug === "notion")!
    const connected = {
      ...notion,
      connectionStatus: "connected",
      connections: [
        { id: "notion-1", status: "ACTIVE", label: "Saved account" },
      ],
    } as ComposioApp
    const [lookup, setLookup] = createSignal([connected])
    const [catalog, setCatalog] = createSignal<ComposioApp[]>([])
    mocks.catalogState = catalog
    mocks.lookupState = lookup
    mocks.catalogApps = []
    render(() => <AppCatalog connectionDirectory />)
    fireEvent.click(await screen.findByRole("button", { name: "Edit label" }))
    flush()
    const input = screen.getByRole("textbox", {
      name: "Label for Notion account",
    })
    input.focus()
    fireEvent.input(input, { target: { value: "Unsaved draft" } })
    flush()
    setLookup([structuredClone(connected)])
    await waitFor(() =>
      expect(
        screen.getByRole("textbox", { name: "Label for Notion account" })
      ).toBe(input)
    )
    setCatalog([structuredClone(connected)])
    await waitFor(() =>
      expect(
        screen.getByRole("textbox", { name: "Label for Notion account" })
      ).toBe(input)
    )
    expect(input).toHaveValue("Unsaved draft")
    expect(document.activeElement).toBe(input)
  })

  it("refreshes a deep-linked account manager when the catalog does not contain its app", async () => {
    window.history.replaceState({}, "", "/connections/apps?connect=notion")
    const notion = apps.find((app) => app.slug === "notion")!
    const connection = {
      id: "notion-1",
      status: "ACTIVE",
      isDefault: true,
      alias: "Old account",
    }
    const [lookup, setLookup] = createSignal<ComposioApp[]>([
      {
        ...notion,
        connectionStatus: "connected",
        connections: [connection],
      } as ComposioApp,
    ])
    mocks.lookupState = lookup
    mocks.catalogApps = []
    render(() => <AppCatalog connectionDirectory />)
    expect(await screen.findByText("Old account")).toBeVisible()
    mocks.lookupRefetch.mockImplementation(() => {
      setLookup([
        {
          ...notion,
          connectionStatus: "connected",
          connections: [{ ...connection, alias: "Renamed account" }],
        } as ComposioApp,
      ])
    })
    await Promise.resolve()
    window.dispatchEvent(
      new StorageEvent("storage", { key: "apps:composio-connection-complete" })
    )
    expect(mocks.lookupRefetch).toHaveBeenCalledOnce()
    await waitFor(() =>
      expect(screen.getByText("Renamed account")).toBeVisible()
    )
    expect(screen.queryByText("Old account")).toBeNull()
    setLookup([])
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "This connection isn't available for your account"
    )
    expect(
      screen.queryByRole("heading", { name: "Manage Notion accounts" })
    ).toBeNull()
    expect(window.location.search).toBe("?connect=notion")
  })

  it.each(["notion", "qa-notion"])(
    "retires the %s review only after its live account is healthy, even when filtered out",
    async (slug) => {
      const notion = { ...apps.find((app) => app.slug === "notion")!, slug }
      const [lookup, setLookup] = createStore<ComposioApp[]>([
        structuredClone(notion),
      ])
      const [catalog, setCatalog] = createSignal([notion])
      const [fetching, setFetching] = createSignal(false)
      mocks.lookupState = () => lookup
      mocks.lookupFetching = fetching
      mocks.catalogState = catalog
      render(() => <AppCatalog connectionDirectory />)
      fireEvent.click(screen.getByRole("button", { name: "Connect Notion" }))
      flush()
      const review = screen.getByRole("region", {
        name: "Review Notion connection",
      })
      setLookup((rows) => {
        rows[0].connectionStatus = "connecting"
        rows[0].connections = [
          { id: "ca-review", status: "INITIATED", alias: "QA" },
        ]
      })
      window.dispatchEvent(
        new StorageEvent("storage", {
          key: "apps:composio-connection-complete",
        })
      )
      flush()
      expect(review).toBeVisible()
      expect(mocks.lookupRefetch).toHaveBeenCalled()
      // ACTIVE alone is insufficient when the catalog still requires reconnect.
      setLookup((rows) => {
        rows[0].connectionStatus = "needs_attention"
        rows[0].connections[0].status = "ACTIVE"
        rows[0].connections[0].needsReconnect = true
      })
      flush()
      expect(review).toBeVisible()
      // Solid Query reconciles this same proxy in place. The directory's
      // filtered page can omit it; the slug lookup remains authoritative.
      setCatalog([])
      setFetching(true)
      setLookup((rows) => {
        rows[0].slug = slug.replace(/-/g, "_")
        rows[0].connectionStatus = "connected"
        rows[0].connections[0].needsReconnect = false
      })
      flush()
      expect(review).toBeVisible()
      setFetching(false)
      flush()
      await waitFor(() => expect(review).not.toBeInTheDocument())
      expect(mocks.connect).not.toHaveBeenCalled()
    }
  )

  it("completes another app's review without consuming the URL-requested connection", async () => {
    window.history.replaceState({}, "", "/connections/apps?connect=notion")
    const notion = structuredClone(apps.find((app) => app.slug === "notion")!)
    const [rows, setRows] = createStore<ComposioApp[]>([
      notion,
      { ...structuredClone(notion), slug: "linear", name: "Linear" },
    ])
    mocks.lookupState = () => rows
    mocks.catalogState = () => rows
    render(() => <AppCatalog connectionDirectory />)
    await screen.findByRole("region", { name: "Review Notion connection" })
    fireEvent.input(
      screen.getByRole("searchbox", { name: "Search connections" }),
      {
        target: { value: "" },
      }
    )
    fireEvent.click(
      await screen.findByRole("button", { name: "Connect Linear" })
    )
    flush()
    expect(
      screen.getByRole("region", { name: "Review Linear connection" })
    ).toBeVisible()
    setRows((draft) => {
      draft[1].connectionStatus = "connected"
      draft[1].connections = [
        { id: "ca-linear", status: "ACTIVE", alias: "QA" },
      ]
    })
    flush()
    await waitFor(() =>
      expect(
        screen.queryByRole("region", { name: "Review Linear connection" })
      ).toBeNull()
    )
    expect(new URL(window.location.href).searchParams.get("connect")).toBe(
      "notion"
    )
    expect(
      screen.getByRole("region", { name: "Review Notion connection" })
    ).toBeVisible()
    setRows((draft) => {
      draft[0].connectionStatus = "connected"
      draft[0].connections = [
        { id: "ca-notion", status: "ACTIVE", alias: "QA" },
      ]
    })
    flush()
    await screen.findByRole("heading", { name: "Manage Notion accounts" })
  })

  it("restores review focus without consuming an unmatched URL request", async () => {
    window.history.replaceState({}, "", "/connections/apps?connect=unavailable")
    const notion = structuredClone(apps.find((app) => app.slug === "notion")!)
    const [lookup, setLookup] = createSignal([notion])
    mocks.lookupState = lookup
    mocks.catalogApps = [notion]
    render(() => <AppCatalog connectionDirectory />)
    await screen.findByRole("alert")
    fireEvent.input(
      screen.getByRole("searchbox", { name: "Search connections" }),
      { target: { value: "" } }
    )
    const trigger = await screen.findByRole("button", {
      name: "Connect Notion",
    })
    trigger.focus()
    fireEvent.click(trigger)
    flush()
    const continueButton = await screen.findByRole("button", {
      name: "Continue to Notion",
    })
    continueButton.focus()
    setLookup([
      {
        ...notion,
        connectionStatus: "connected",
        connections: [{ id: "ca-notion", status: "ACTIVE", alias: "QA" }],
      },
    ])
    flush()
    await waitFor(() => expect(document.activeElement).toBe(trigger))
    expect(new URL(window.location.href).searchParams.get("connect")).toBe(
      "unavailable"
    )
  })

  it("manages the exact selected app when normalized catalog slugs collide", async () => {
    const variant = (slug: string, name: string): ComposioApp => ({
      ...structuredClone(apps.find((app) => app.slug === "notion")!),
      slug,
      name,
      connectionStatus: "connected",
      connections: [{ id: `ca-${slug}`, status: "ACTIVE", alias: name }],
    })
    mocks.catalogApps = [
      variant("google-calendar", "Calendar hyphen"),
      variant("google_calendar", "Calendar underscore"),
    ]
    render(() => <AppCatalog connectionDirectory />)
    fireEvent.click(
      screen.getByRole("button", { name: "Open Calendar underscore" })
    )
    flush()
    await screen.findByRole("heading", {
      name: "Manage Calendar underscore accounts",
    })
    expect(
      screen.queryByRole("heading", { name: "Manage Calendar hyphen accounts" })
    ).toBeNull()
  })

  it("keeps account management open across equivalent catalog slug variants", async () => {
    const notion = {
      ...structuredClone(apps.find((app) => app.slug === "notion")!),
      slug: "qa-notion",
      connectionStatus: "connected" as const,
      connections: [
        { id: "ca-notion", status: "ACTIVE" as const, alias: "QA" },
      ],
    }
    const [catalog, setCatalog] = createSignal([notion])
    mocks.catalogState = catalog
    render(() => <AppCatalog connectionDirectory />)
    fireEvent.click(screen.getByRole("button", { name: "Open Notion" }))
    flush()
    await screen.findByRole("heading", { name: "Manage Notion accounts" })
    setCatalog([{ ...notion, slug: "qa_notion" }])
    flush()
    expect(
      screen.getByRole("heading", { name: "Manage Notion accounts" })
    ).toBeVisible()
  })

  it("opens the requested app's connection panel from a ?connect= link", async () => {
    // The Router sends a member here when an endpoint needs their own Jira.
    // It must land on that app's panel, browsing, without starting the hosted
    // flow: the popup needs the person's own click.
    window.history.replaceState({}, "", "/settings/apps?connect=notion&tab=x")
    const open = vi.spyOn(window, "open").mockReturnValue({
      location: { href: "" },
      opener: null,
      closed: false,
      close: vi.fn(),
    } as unknown as Window)
    render(() => <AppCatalog connectionDirectory />)

    const review = await screen.findByRole(
      "region",
      { name: "Review Notion connection" },
      { timeout: 2000 }
    )
    expect(review).toHaveTextContent("What this connection adds")
    expect(mocks.connect).not.toHaveBeenCalled()
    expect(window.location.search).toBe("?connect=notion&tab=x")
    fireEvent.click(
      screen.getByRole("button", { name: "Close connection details" })
    )
    flush()
    await waitFor(() => expect(window.location.search).toBe("?tab=x"))
    fireEvent.click(screen.getByRole("button", { name: "Connect Notion" }))
    flush()

    fireEvent.click(screen.getByRole("button", { name: "Continue to Notion" }))
    flush()
    expect(mocks.connect).toHaveBeenCalledWith({ slug: "notion" })
    open.mockRestore()
  })

  it.each([
    "original",
    "filtered",
    "moved",
    "pointer",
    "escape",
    "settings escape",
  ])(
    "returns focus after closing connection details (%s)",
    async (scenario) => {
      render(() => <AppCatalog connectionDirectory />)
      const trigger = await screen.findByRole("button", {
        name: "Connect Notion",
      })
      trigger.focus()
      fireEvent.click(trigger)
      flush()
      const close = await screen.findByRole("button", {
        name: "Close connection details",
      })
      const connected = screen.getByRole("button", { name: "Connected" })
      const search = screen.getByRole("searchbox", {
        name: "Search connections",
      })
      if (scenario !== "original" && scenario !== "moved") {
        fireEvent.click(connected)
        flush()
        expect(trigger.isConnected).toBe(false)
      }
      close.focus()
      if (scenario === "escape") fireEvent.keyDown(close, { key: "Escape" })
      else if (scenario === "settings escape")
        expect(runSettingsEscapeStep()).toBe(true)
      else fireEvent.click(close, { detail: scenario === "pointer" ? 1 : 0 })
      flush()
      expect(close.isConnected).toBe(false)
      if (scenario === "moved") connected.focus()
      await Promise.resolve()
      if (scenario === "pointer") expect(search).not.toHaveFocus()
      else if (scenario === "original") {
        expect(trigger).toHaveFocus()
        const held = { key: "Enter", repeat: true }
        expect(fireEvent.keyDown(trigger, held)).toBe(false)
        expect(fireEvent.keyDown(trigger, { ...held, isComposing: true })).toBe(
          true
        )
        expect(fireEvent.keyDown(trigger, { key: "Enter" })).toBe(true)
        expect(fireEvent.keyDown(trigger, { key: " " })).toBe(true)
      } else if (scenario === "moved") expect(connected).toHaveFocus()
      else expect(search).toHaveFocus()
      expect(mocks.connect).not.toHaveBeenCalled()
    }
  )

  it("closes the connection panel on Escape after focus has left it (DITTO-4458)", async () => {
    render(() => <AppCatalog connectionDirectory />)
    fireEvent.click(
      await screen.findByRole("button", { name: "Connect Notion" })
    )
    flush()
    await screen.findByRole("region", { name: "Review Notion connection" })

    // Settings runs this when Escape reaches the page, not the panel.
    expect(runSettingsEscapeStep()).toBe(true)
    flush()
    expect(
      screen.queryByRole("region", { name: "Review Notion connection" })
    ).toBeNull()
    expect(runSettingsEscapeStep()).toBe(false)
  })

  // DITTO-3107: "Continue to Notion" stayed above another app's results.
  it("puts an app's details away when the search moves to another app", async () => {
    render(() => <AppCatalog connectionDirectory />)
    fireEvent.click(
      await screen.findByRole("button", { name: "Connect Notion" })
    )
    flush()
    const region = { name: "Review Notion connection" }
    await screen.findByRole("region", region)
    const search = screen.getByRole("searchbox", { name: "Search connections" })
    const searchFor = async (value: string) => {
      search.focus()
      fireEvent.input(search, { target: { value } })
      flush()
      await waitFor(() => expect(mocks.options?.().query).toBe(value))
    }

    await searchFor("not")
    expect(screen.getByRole("region", region)).toBeVisible()
    await searchFor("")
    expect(screen.getByRole("region", region)).toBeVisible()

    await searchFor("dropbox")
    expect(screen.queryByRole("region", region)).toBeNull()
    expect(document.activeElement).toBe(search)
  })

  it.each(["Close connection details", "Connected"])(
    "keeps keyboard focus when search settles on %s",
    async (name) => {
      render(() => <AppCatalog connectionDirectory />)
      fireEvent.click(
        await screen.findByRole("button", { name: "Connect Notion" })
      )
      flush()
      const region = { name: "Review Notion connection" }
      await screen.findByRole("region", region)
      const search = screen.getByRole("searchbox", {
        name: "Search connections",
      })
      search.focus()
      fireEvent.input(search, { target: { value: "dropbox" } })
      flush()
      const button = screen.getByRole("button", { name })
      button.focus()
      expect(button).toHaveFocus()
      await waitFor(() =>
        expect(screen.queryByRole("region", region)).toBeNull()
      )
      expect(name === "Connected" ? button : search).toHaveFocus()
    }
  )

  it("opens a ?connect= app by slug before the search results show it", async () => {
    // Between the debounced search changing and its fetch starting, the
    // results still describe the previous search. The panel must not depend
    // on them: here they never contain Notion, while the slug lookup does.
    window.history.replaceState({}, "", "/settings/apps?connect=notion")
    mocks.lookupApps = apps
    mocks.catalogApps = apps.filter((app) => app.slug !== "notion")
    render(() => <AppCatalog connectionDirectory />)

    expect(
      await screen.findByRole(
        "region",
        { name: "Review Notion connection" },
        { timeout: 2000 }
      )
    ).toHaveTextContent("What this connection adds")
    expect(window.location.search).toBe("?connect=notion")
    expect(mocks.connect).not.toHaveBeenCalled()
  })

  it("stops waiting for a ?connect= app the catalog does not have", async () => {
    window.history.replaceState({}, "", "/settings/apps?connect=jira")
    render(() => <AppCatalog connectionDirectory />)

    expect(await screen.findByRole("alert")).toHaveTextContent(
      "This connection isn't available for your account"
    )
    const browse = screen.getByRole("button", {
      name: "Browse apps & services",
    })
    browse.focus()
    fireEvent.click(browse, { detail: 0 })
    flush()
    await waitFor(() => expect(window.location.search).toBe(""))
    expect(screen.getByRole("searchbox")).toHaveValue("")
    expect(screen.getByRole("searchbox")).toHaveFocus()
    expect(
      screen.queryByRole("region", { name: /^Review .* connection$/ })
    ).not.toBeInTheDocument()
    expect(mocks.connect).not.toHaveBeenCalled()
  })

  it.each(["Connected", "Suggested", "Needs attention (1)"])(
    "prevents held Enter from toggling %s twice",
    (name) => {
      render(() => (
        <AppCatalog
          connectionDirectory
          nativeApps={[
            {
              slug: "github-native",
              name: "GitHub",
              description: "Code access expired",
              categories: ["Developer tools"],
              connected: false,
              status: "attention",
              onManage: vi.fn(),
            },
          ]}
        />
      ))
      const view = screen.getByRole("button", { name })
      expect(fireEvent.keyDown(view, { key: "Enter" })).toBe(true)
      expect(fireEvent.keyDown(view, { key: " ", repeat: true })).toBe(true)
      expect(fireEvent.keyDown(view, { key: "Enter", repeat: true })).toBe(
        false
      )
    }
  )

  it("browses available services and limits attention to reported connection problems", () => {
    const change = vi.fn()
    render(() => (
      <AppCatalog
        connectionDirectory
        onDirectoryViewChange={change}
        nativeApps={[
          {
            slug: "github-native",
            name: "GitHub",
            description: "Reconnect your account",
            categories: ["Developer tools"],
            connected: false,
            status: "attention",
            onManage: vi.fn(),
          },
          {
            slug: "telegram",
            name: "Telegram",
            description: "Connect your chats",
            categories: ["Communication"],
            connected: false,
            status: "available",
            onManage: vi.fn(),
          },
        ]}
      />
    ))

    fireEvent.click(screen.getByRole("button", { name: "All apps" }))
    flush()
    expect(screen.getByText("Notion", { exact: true })).toBeInTheDocument()
    expect(
      screen.getByRole("button", { name: "Open Telegram" })
    ).toBeInTheDocument()
    expect(mocks.options?.()).toMatchObject({ status: undefined })
    fireEvent.click(screen.getByRole("button", { name: "Needs attention (1)" }))
    flush()
    expect(
      screen.getByRole("button", { name: "Reconnect GitHub" })
    ).toBeInTheDocument()
    expect(
      screen.queryByRole("button", { name: "Open Telegram" })
    ).not.toBeInTheDocument()
    expect(screen.queryByText("Gmail", { exact: true })).not.toBeInTheDocument()
    expect(mocks.options?.()).toMatchObject({ status: "needs_attention" })
    expect(change.mock.calls.map(([value]) => value)).toEqual([
      "browse",
      "attention",
    ])
  })

  it("searches native and catalog connections together without moving search focus", async () => {
    render(() => (
      <AppCatalog
        connectionDirectory
        nativeApps={[
          {
            slug: "telegram",
            name: "Telegram",
            description: "Personal chats",
            categories: ["Communication"],
            connected: true,
            onManage: vi.fn(),
          },
          {
            slug: "slack",
            name: "Slack",
            description: "Team chats",
            categories: ["Communication"],
            connected: true,
            onManage: vi.fn(),
          },
        ]}
      />
    ))
    const search = screen.getByRole("searchbox", {
      name: "Search connections",
    })
    search.focus()
    fireEvent.input(search, { target: { value: "telegram" } })
    flush()
    await waitFor(() =>
      expect(mocks.options?.()).toMatchObject({ query: "telegram" })
    )
    expect(
      screen.getByRole("button", { name: "Open Telegram" })
    ).toBeInTheDocument()
    expect(
      screen.queryByRole("button", { name: "Open Slack" })
    ).not.toBeInTheDocument()
    expect(document.activeElement).toBe(search)
  })

  // DITTO-1892: a Composio MCP variant of a native app is a duplicate row
  // unless the user connected it.
  it("folds Composio variants of native apps unless connected", async () => {
    const variant = (slug: string, name: string, connected: boolean) => ({
      ...apps[2],
      slug,
      name,
      connections: connected
        ? [{ ...apps[3].connections[0], id: `ca_${slug}` }]
        : [],
      connectionStatus: connected
        ? ("connected" as const)
        : ("available" as const),
    })
    mocks.catalogApps = [
      variant("github_mcp", "GitHub MCP", false),
      variant("zulip_mcp", "Zulip MCP", true),
      apps[2],
    ]
    mocks.catalogTotal = 3
    const { container } = render(() => (
      <AppCatalog
        connectionDirectory
        nativeApps={[
          {
            slug: "github",
            name: "GitHub",
            description: "Repositories",
            categories: ["Developer tools"],
            connected: false,
            onManage: vi.fn(),
          },
          {
            slug: "zulip",
            name: "Zulip",
            description: "Chat",
            categories: ["Communication"],
            connected: false,
            onManage: vi.fn(),
          },
        ]}
      />
    ))
    await waitFor(() =>
      expect(
        [...container.querySelectorAll(".settings-row-title")].map(
          (node) => node.textContent
        )
      ).toEqual(["Zulip MCP", "Notion", "GitHub", "Zulip"])
    )
    // The count leaves out the folded GitHub MCP row.
    expect(container.textContent).toContain("4 apps")
  })

  // DITTO-1888: a prefix match must not read as "Ditto has Loom".
  it("says when no app has the searched name", async () => {
    mocks.catalogApps = [{ ...apps[2], slug: "loomio", name: "Loomio" }]
    render(() => <AppCatalog connectionDirectory nativeApps={[]} />)
    fireEvent.input(
      screen.getByRole("searchbox", { name: "Search connections" }),
      { target: { value: "Loom" } }
    )
    flush()
    await waitFor(() =>
      expect(mocks.options?.()).toMatchObject({ query: "Loom" })
    )
    expect(
      await screen.findByText(/No app is named “Loom”/)
    ).toBeInTheDocument()
  })

  it("shows native search matches past the catalog cursor without loading another page", async () => {
    mocks.catalogApps = [apps[2]]
    mocks.catalogHasNextPage = true
    const { container } = render(() => (
      <AppCatalog
        connectionDirectory
        nativeApps={[
          {
            slug: "zulip",
            name: "Zulip",
            description: "Search native messages",
            categories: ["Communication"],
            connected: true,
            onManage: vi.fn(),
          },
        ]}
      />
    ))
    // Native entries are unranked and remain available after provider results.
    expect(screen.getByText("Zulip", { exact: true })).toBeInTheDocument()
    fireEvent.input(
      screen.getByRole("searchbox", { name: "Search connections" }),
      {
        // Names match, descriptions do not (DITTO-1888).
        target: { value: "zul" },
      }
    )
    flush()
    await waitFor(() =>
      expect(mocks.options?.()).toMatchObject({ query: "zul" })
    )
    expect(
      screen.getByRole("button", { name: "Open Zulip" })
    ).toBeInTheDocument()
    expect(
      [...container.querySelectorAll(".settings-row-title")].map(
        (node) => node.textContent
      )
    ).toEqual(["Zulip"])
    expect(mocks.fetchNextPage).not.toHaveBeenCalled()
  })

  it("preserves provider popularity when a display name is rewritten", () => {
    const whatsapp = { ...apps[2], slug: "whatsapp", name: "WhatsApp" }
    mocks.catalogApps = [whatsapp]
    mocks.catalogHasNextPage = true
    const first = render(() => <AppCatalog connectionDirectory />)
    // A display-name rewrite must not hold or reorder a popular provider.
    expect(
      screen.queryByRole("button", { name: "Connect WhatsApp Business" })
    ).toBeInTheDocument()
    expect(mocks.fetchNextPage).not.toHaveBeenCalled()
    first.unmount()
    mocks.catalogApps = [
      whatsapp,
      {
        ...apps[2],
        slug: "whatsapp-automations",
        name: "WhatsApp Automations",
      },
    ]
    mocks.catalogHasNextPage = false
    const last = render(() => <AppCatalog connectionDirectory />)
    expect(
      [...last.container.querySelectorAll(".settings-row-title")].map(
        (node) => node.textContent
      )
    ).toEqual(["WhatsApp Business", "WhatsApp Automations"])
  })

  it("preserves the provider issue order when display names are rewritten", () => {
    const whatsapp = { ...issueApp(), slug: "whatsapp", name: "WhatsApp" }
    mocks.catalogApps = [apps[3]]
    mocks.issueApps = [whatsapp]
    mocks.issuesHaveNextPage = true
    const first = render(() => <AppCatalog connectionDirectory />)
    fireEvent.click(screen.getByRole("button", { name: /^Connected$/ }))
    flush()
    expect(
      screen.queryByRole("button", {
        name: "Review WhatsApp Business connection",
      })
    ).toBeInTheDocument()
    expect(mocks.fetchNextAttentionPage).not.toHaveBeenCalled()
    first.unmount()
    mocks.issueApps = [
      whatsapp,
      {
        ...issueApp(),
        slug: "whatsapp-automations",
        name: "WhatsApp Automations",
      },
    ]
    mocks.issuesHaveNextPage = false
    const last = render(() => <AppCatalog connectionDirectory />)
    fireEvent.click(screen.getByRole("button", { name: /^Connected$/ }))
    flush()
    expect(
      [...last.container.querySelectorAll(".settings-row-title")].map(
        (node) => node.textContent
      )
    ).toEqual(["WhatsApp Business", "WhatsApp Automations", "Gmail"])
  })

  it("does not announce healthy connections while their status is unavailable or loading", () => {
    mocks.catalogApps = []
    const result = render(() => <AppCatalog connectionDirectory nativeError />)
    expect(
      screen.queryByRole("button", { name: /^Needs attention/ })
    ).not.toBeInTheDocument()
    expect(
      screen.getByText("Some connection statuses are unavailable")
    ).toBeInTheDocument()
    expect(
      screen.queryByText("Your loaded connections have no reported issues.")
    ).not.toBeInTheDocument()
    result.unmount()
    render(() => <AppCatalog connectionDirectory nativePending />)
    expect(
      screen.queryByRole("button", { name: /^Needs attention/ })
    ).not.toBeInTheDocument()
    expect(
      screen.getByRole("status", { name: "Loading connections" })
    ).toBeInTheDocument()
    expect(
      screen.queryByText("No connections need attention")
    ).not.toBeInTheDocument()
  })
  it("hides Needs attention when there are no known issues and disables its query outside the directory", () => {
    const catalog = render(() => <AppCatalog />)
    expect(mocks.attentionOptions?.()).toMatchObject({ enabled: false })
    catalog.unmount()

    render(() => <AppCatalog connectionDirectory />)
    expect(mocks.attentionOptions?.()).toMatchObject({
      enabled: true,
      status: "needs_attention",
    })
    expect(
      screen.queryByRole("button", { name: /^Needs attention/ })
    ).not.toBeInTheDocument()
    expect(screen.getByRole("button", { name: "All apps" })).toHaveAttribute(
      "aria-pressed",
      "true"
    )
    expect(screen.getByRole("button", { name: "All apps" })).toBeInTheDocument()
  })

  it("includes healthy and problem connections in Connected while excluding unconnected services", () => {
    const issue = issueApp()
    issue.connections.push({
      ...issue.connections[0],
      id: "ca-slack-second",
      status: "REVOKED",
    })
    mocks.catalogApps = [...apps, issue]
    const reconnect = vi.fn()
    render(() => (
      <AppCatalog
        connectionDirectory
        nativeApps={[
          {
            slug: "github-native",
            name: "GitHub",
            description: "Code access expired",
            categories: ["Developer tools"],
            connected: false,
            status: "attention",
            onManage: reconnect,
          },
          {
            slug: "telegram",
            name: "Telegram",
            description: "Personal chats",
            categories: ["Communication"],
            connected: true,
            onManage: vi.fn(),
          },
          {
            slug: "whatsapp",
            name: "WhatsApp",
            description: "Connect your chats",
            categories: ["Communication"],
            connected: false,
            status: "available",
            onManage: vi.fn(),
          },
        ]}
      />
    ))
    fireEvent.click(screen.getByRole("button", { name: "Connected" }))
    flush()
    expect(
      screen.getByRole("button", { name: "Open Gmail" })
    ).toBeInTheDocument()
    expect(
      screen.getByRole("button", { name: "Open Telegram" })
    ).toBeInTheDocument()
    expect(
      screen.getByRole("button", { name: "Review Slack connection" })
    ).toBeInTheDocument()
    const nativeIssue = screen.getByRole("button", {
      name: "Reconnect GitHub",
    })
    expect(nativeIssue.closest(".connection-row")).toHaveTextContent(
      "Code access expired"
    )
    expect(nativeIssue.closest(".connection-row")).toHaveTextContent(
      "Reconnect"
    )
    fireEvent.click(nativeIssue)
    flush()
    expect(reconnect).toHaveBeenCalledOnce()
    expect(
      screen.getByRole("button", { name: "Needs attention (2)" })
    ).toBeInTheDocument()
    expect(
      screen.queryByText("Notion", { exact: true })
    ).not.toBeInTheDocument()
    expect(
      screen.queryByText("Calculator", { exact: true })
    ).not.toBeInTheDocument()
    expect(
      screen.queryByText("WhatsApp", { exact: true })
    ).not.toBeInTheDocument()
    expect(mocks.options?.()).toMatchObject({ status: "connected" })
    expect(mocks.filteredAttentionOptions?.()).toMatchObject({
      enabled: true,
      status: "needs_attention",
      query: "",
    })
  })

  it("keeps the global issue total independent of loaded rows, search, and category", async () => {
    mocks.catalogApps = [...apps, issueApp()]
    mocks.attentionTotal = 27
    render(() => (
      <AppCatalog
        connectionDirectory
        nativeApps={[
          {
            slug: "github-native",
            name: "GitHub",
            description: "Code access expired",
            categories: ["Developer tools"],
            connected: false,
            status: "attention",
            onManage: vi.fn(),
          },
        ]}
      />
    ))
    fireEvent.click(screen.getByRole("button", { name: "Connected" }))
    flush()
    expect(
      screen.getByRole("button", { name: "Needs attention (28)" })
    ).toBeInTheDocument()
    fireEvent.input(
      screen.getByRole("searchbox", { name: "Search connections" }),
      { target: { value: "gmail" } }
    )
    flush()
    await waitFor(() =>
      expect(mocks.options?.()).toMatchObject({ query: "gmail" })
    )
    expect(
      screen.queryByRole("button", { name: "Review Slack connection" })
    ).not.toBeInTheDocument()
    expect(
      screen.queryByRole("button", { name: "Reconnect GitHub" })
    ).not.toBeInTheDocument()
    expect(
      screen.getByRole("button", { name: "Needs attention (28)" })
    ).toBeInTheDocument()

    fireEvent.click(screen.getByRole("button", { name: /^App category:/ }))
    flush()
    fireEvent.click(
      within(
        await screen.findByRole("group", { name: "Category choices" })
      ).getByRole("button", { name: "Productivity" })
    )
    flush()
    await waitFor(() =>
      expect(mocks.options?.()).toMatchObject({ category: "Productivity" })
    )
    expect(
      screen.getByRole("button", { name: "Needs attention (28)" })
    ).toBeInTheDocument()
    expect(mocks.filteredAttentionOptions?.()).toMatchObject({
      query: "gmail",
      category: "Productivity",
    })
    expect(mocks.attentionOptions?.()).toMatchObject({
      status: "needs_attention",
      enabled: true,
    })
    expect(mocks.attentionOptions?.().query ?? "").toBe("")
    expect(mocks.attentionOptions?.().category ?? "").toBe("")
  })

  it("opens the account manager for an app another surface asks to manage", () => {
    mocks.catalogApps = []
    const onClose = vi.fn()
    const [app, setApp] = createSignal<ComposioApp | undefined>()
    render(() => (
      <AppCatalog
        connectionDirectory
        manageApp={app()}
        onCloseManageApp={() => {
          onClose()
          setApp(undefined)
        }}
      />
    ))
    flush()
    expect(onClose).not.toHaveBeenCalled()
    setApp(issueApp())
    flush()
    expect(
      screen.getByRole("heading", { name: "Manage Slack accounts" })
    ).toBeInTheDocument()
    expect(screen.getByRole("button", { name: /Reconnect/ })).toBeEnabled()

    // The manager follows the caller's data once the account works again.
    setApp({
      ...issueApp("ACTIVE"),
      connectionStatus: "connected",
    })
    flush()
    expect(screen.queryByRole("button", { name: /Reconnect/ })).toBeNull()

    fireEvent.keyDown(document.activeElement ?? document.body, {
      key: "Escape",
    })
    flush()
    expect(onClose).toHaveBeenCalledTimes(1)
  })

  it("tells the caller its manager closed when the app leaves the list", () => {
    mocks.catalogApps = []
    const onClose = vi.fn()
    const [app, setApp] = createSignal<ComposioApp | undefined>(issueApp())
    render(() => (
      <AppCatalog
        connectionDirectory
        manageApp={app()}
        onCloseManageApp={onClose}
      />
    ))
    flush()
    expect(
      screen.getByRole("heading", { name: "Manage Slack accounts" })
    ).toBeInTheDocument()
    expect(onClose).not.toHaveBeenCalled()

    setApp(undefined)
    flush()
    expect(
      screen.queryByRole("heading", { name: "Manage Slack accounts" })
    ).toBeNull()
    expect(onClose).toHaveBeenCalledTimes(1)
  })

  it.each([
    ["EXPIRED", "Sign-in expired."],
    ["REVOKED", "Access was revoked."],
    ["INACTIVE", "Connection is inactive."],
    ["FAILED", "Connection failed."],
  ] as const)(
    "explains %s access and opens account review without starting OAuth",
    (status, reason) => {
      mocks.catalogApps = [issueApp(status)]
      render(() => <AppCatalog connectionDirectory />)
      const review = screen.getByRole("button", {
        name: "Review Slack connection",
      })
      expect(review.closest(".connection-row")).toHaveTextContent(reason)
      expect(review.closest(".connection-row")).toHaveTextContent(
        "Review connection"
      )
      fireEvent.click(review)
      flush()
      expect(
        screen.getByRole("heading", { name: "Manage Slack accounts" })
      ).toBeInTheDocument()
      expect(mocks.connect).not.toHaveBeenCalled()
      expect(mocks.disconnect).not.toHaveBeenCalled()
      expect(
        screen.queryByRole("region", { name: "Review Slack connection" })
      ).not.toBeInTheDocument()
    }
  )

  it("leads with why sign-in stopped, before any account", () => {
    mocks.catalogApps = [issueApp("EXPIRED")]
    render(() => <AppCatalog connectionDirectory />)
    const summary = screen
      .getByRole("button", { name: "Review Slack connection" })
      .closest(".connection-row")!
      .querySelector(".connection-summary")!
    // The row is one clipped line, so only what comes first is sure to show.
    expect(summary.textContent).toMatch(/^Sign-in expired\./)
    expect(summary).not.toHaveTextContent("Needs attention")
  })

  it.each([
    [["", "", ""], "3 accounts"],
    [[""], "Connected account"],
    [["Work", "", ""], "Work · 2 more"],
    [["Work", "Home"], "Work · Home"],
  ])("sums up accounts named %j as %s", (labels, expected) => {
    const app = issueApp("EXPIRED")
    mocks.catalogApps = [
      {
        ...app,
        connections: labels.map((label, index) => ({
          id: `ca_${index}`,
          status: "EXPIRED" as const,
          label,
          alias: "",
        })),
      },
    ]
    const { container } = render(() => <AppCatalog connectionDirectory />)
    expect(
      container.querySelector(".connection-account-summary")
    ).toHaveTextContent(new RegExp(`^${expected}$`))
  })

  it("counts and lists a native group next to the service that needs review", () => {
    mocks.catalogApps = [issueApp()]
    render(() => (
      <AppCatalog
        connectionDirectory
        nativeApps={[
          {
            slug: "google",
            name: "Google",
            description: "Reconnect your Google account",
            categories: ["Productivity"],
            connected: false,
            status: "attention",
            groupsServices: true,
            onManage: vi.fn(),
          },
        ]}
      />
    ))
    fireEvent.click(screen.getByRole("button", { name: "Needs attention (2)" }))
    flush()
    expect(
      screen.getByRole("button", { name: "Review Slack connection" })
    ).toBeInTheDocument()
    expect(
      screen.getByRole("button", { name: "Review Google connection" })
    ).toBeInTheDocument()
  })

  it.each([
    ["connected", "Review Slack connection"],
    ["attention", "Review One sign-in connection"],
  ] as const)(
    "lists an app once for attention when its own row is %s",
    (status, listed) => {
      mocks.catalogApps = [issueApp()]
      render(() => (
        <AppCatalog
          connectionDirectory
          nativeApps={[
            {
              slug: "__google_workspace",
              name: "One sign-in",
              description: "",
              categories: ["Productivity"],
              connected: true,
              status,
              groupsServices: true,
              sameAsSlug: "slack",
              onManage: vi.fn(),
            },
          ]}
        />
      ))
      fireEvent.click(
        screen.getByRole("button", { name: "Needs attention (1)" })
      )
      flush()
      expect(
        screen
          .getAllByRole("button", { name: /^Review / })
          .map((row) => row.getAttribute("aria-label"))
      ).toEqual([listed])
    }
  )

  it("browses one Google row, and names its services in a search", async () => {
    const service = (slug: string, name: string) => ({
      ...issueApp(),
      slug,
      name,
    })
    mocks.catalogApps = [
      service("googlesuper", "Google"),
      service("googledocs", "Google Docs"),
      service("slack", "Slack"),
    ]
    render(() => (
      <AppCatalog
        connectionDirectory
        nativeApps={[
          {
            slug: "__google_workspace",
            name: "Google",
            description: "2 accounts",
            categories: ["Productivity"],
            connected: true,
            groupsServices: true,
            foldedSlugs: ["googlesuper", "googledocs"],
            sameAsSlug: "googlesuper",
            onManage: vi.fn(),
          },
        ]}
      />
    ))
    const rows = () =>
      screen
        .getAllByRole("button", { name: /^(Open|Review|Reconnect) / })
        .map((row) => row.getAttribute("aria-label"))
    expect(rows().filter((name) => /Google/.test(name ?? ""))).toEqual([
      "Open Google",
    ])
    expect(rows()[0]).toBe("Open Google")
    expect(rows().some((name) => /Slack/.test(name ?? ""))).toBe(true)

    fireEvent.input(screen.getByRole("searchbox"), {
      target: { value: "google" },
    })
    await waitFor(() =>
      expect(rows().filter((name) => /Google/.test(name ?? ""))).toHaveLength(2)
    )
    expect(rows().some((name) => /Google Docs/.test(name ?? ""))).toBe(true)
  })

  it("returns to Connected when the last known native issue resolves", async () => {
    const [hasIssue, setHasIssue] = createSignal(true)
    render(() => (
      <AppCatalog
        connectionDirectory
        nativeApps={
          hasIssue()
            ? [
                {
                  slug: "github-native",
                  name: "GitHub",
                  description: "Code access expired",
                  categories: ["Developer tools"],
                  connected: false,
                  status: "attention",
                  onManage: vi.fn(),
                },
              ]
            : []
        }
      />
    ))
    fireEvent.click(screen.getByRole("button", { name: "Needs attention (1)" }))
    flush()
    expect(
      screen.getByRole("button", { name: "Needs attention (1)" })
    ).toHaveAttribute("aria-pressed", "true")
    setHasIssue(false)
    await waitFor(() =>
      expect(screen.getByRole("button", { name: "Connected" })).toHaveAttribute(
        "aria-pressed",
        "true"
      )
    )
    expect(
      screen.queryByRole("button", { name: /^Needs attention/ })
    ).not.toBeInTheDocument()
    expect(
      screen.getByRole("button", { name: "Open Gmail" })
    ).toBeInTheDocument()
  })

  it.each(["pending", "error"] as const)(
    "does not claim healthy connections when the global issue count is %s",
    (state) => {
      mocks.attentionPending = state === "pending"
      mocks.attentionError = state === "error"
      render(() => <AppCatalog connectionDirectory />)
      expect(
        screen.queryByRole("button", { name: /^Needs attention/ })
      ).not.toBeInTheDocument()
      expect(
        screen.queryByText("No connections need attention")
      ).not.toBeInTheDocument()
      expect(
        screen.queryByText("Your loaded connections have no reported issues.")
      ).not.toBeInTheDocument()
    }
  )
  it.each([
    [100, 200, "Review Slack connection"],
    [200, 100, "Open Slack"],
    [0, 0, "Review Slack connection"],
  ] as const)(
    "uses the newest status and counts overlapping rows once (healthy %i, issue %i)",
    (healthyAt, issueAt, actionLabel) => {
      const issue = issueApp()
      mocks.catalogApps = [
        {
          ...issue,
          connectionStatus: "connected",
          connections: [{ ...issue.connections[0], status: "ACTIVE" }],
        },
      ]
      mocks.issueApps = [issue]
      mocks.catalogTotal = 1
      mocks.catalogUpdatedAt = healthyAt
      mocks.issuesUpdatedAt = issueAt
      render(() => <AppCatalog connectionDirectory />)
      fireEvent.click(screen.getByRole("button", { name: "Connected" }))
      flush()
      expect(
        screen.getByRole("button", { name: actionLabel })
      ).toBeInTheDocument()
      expect(screen.getAllByText("Slack", { exact: true })).toHaveLength(1)
      expect(screen.getByText("1 app")).toBeInTheDocument()
      if (healthyAt > issueAt) {
        expect(
          screen.queryByRole("button", { name: "Review Slack connection" })
        ).not.toBeInTheDocument()
        expect(screen.queryByText("Sign-in expired.")).not.toBeInTheDocument()
      } else {
        expect(
          screen.queryByRole("button", { name: "Open Slack" })
        ).not.toBeInTheDocument()
        expect(screen.getByText("Sign-in expired.")).toBeInTheDocument()
      }
    }
  )

  it.each([
    [true, true],
    [true, false],
    [false, true],
    [false, false],
  ])(
    "loads only remaining Connected pages (healthy %s, issues %s)",
    (healthyMore, issuesMore) => {
      mocks.catalogHasNextPage = healthyMore
      mocks.issuesHaveNextPage = issuesMore
      mocks.catalogApps = [...apps, issueApp()]
      render(() => <AppCatalog connectionDirectory />)
      fireEvent.click(screen.getByRole("button", { name: "Connected" }))
      flush()
      if (!healthyMore && !issuesMore) {
        expect(
          screen.queryByRole("button", { name: "Load more apps" })
        ).not.toBeInTheDocument()
        return
      }
      fireEvent.click(screen.getByRole("button", { name: "Load more apps" }))
      flush()
      expect(mocks.fetchNextPage).toHaveBeenCalledTimes(healthyMore ? 1 : 0)
      expect(mocks.fetchNextAttentionPage).toHaveBeenCalledTimes(
        issuesMore ? 1 : 0
      )
    }
  )
  it("toggles Connected off and searches all apps without losing the query", async () => {
    render(() => <AppCatalog connectionDirectory />)
    fireEvent.click(screen.getByRole("button", { name: "Connected" }))
    flush()
    fireEvent.input(
      screen.getByRole("searchbox", { name: "Search connections" }),
      { target: { value: "Notion" } }
    )
    flush()
    await waitFor(() =>
      expect(mocks.options?.()).toMatchObject({
        query: "Notion",
        status: "connected",
        sort: "popular",
      })
    )
    expect(
      screen.queryByRole("button", { name: "Connect Notion" })
    ).not.toBeInTheDocument()
    const searchAll = screen.getByRole("button", { name: "Search all apps" })
    searchAll.focus()
    fireEvent.click(searchAll, { detail: 0 })
    flush()
    const search = screen.getByRole("searchbox", { name: "Search connections" })
    expect(search).toHaveValue("Notion")
    expect(search).toHaveFocus()
    expect(
      screen.getByRole("button", { name: "Connect Notion" })
    ).toBeInTheDocument()
    expect(mocks.options?.()).toMatchObject({
      query: "Notion",
      status: undefined,
    })
    fireEvent.click(screen.getByRole("button", { name: "Connected" }))
    flush()
    fireEvent.click(screen.getByRole("button", { name: "Connected" }))
    flush()
    expect(screen.getByRole("button", { name: "All apps" })).toHaveAttribute(
      "aria-pressed",
      "true"
    )
  })

  it("defers built-in app routes to AppsTabContent without clearing them on empty catalog lookup", () => {
    mocks.lookupApps = []
    const onInvalidRouteApp = vi.fn()
    render(() => (
      <AppCatalog
        connectionDirectory
        routeAppId="github"
        nativePending={false}
        onInvalidRouteApp={onInvalidRouteApp}
      />
    ))
    flush()
    expect(onInvalidRouteApp).not.toHaveBeenCalled()
  })

  it("defers chat and branded native app routes without letting a same-slug Composio lookup preempt or clear them", () => {
    mocks.lookupApps = [issueApp()]
    const onInvalidRouteApp = vi.fn()
    const [nativePending, setNativePending] = createSignal(true)
    const [nativeApps, setNativeApps] = createSignal<
      {
        slug: string
        name: string
        description: string
        categories: string[]
        connected: boolean
      }[]
    >([])
    render(() => (
      <AppCatalog
        connectionDirectory
        routeAppId="slack"
        nativePending={nativePending()}
        nativeApps={nativeApps()}
        onInvalidRouteApp={onInvalidRouteApp}
      />
    ))
    flush()
    expect(onInvalidRouteApp).not.toHaveBeenCalled()

    setNativeApps([
      {
        slug: "slack",
        name: "Slack",
        description: "Chat app",
        categories: ["Communication"],
        connected: true,
      },
    ])
    setNativePending(false)
    flush()
    expect(onInvalidRouteApp).not.toHaveBeenCalled()
  })

  it("closes the review panel when a route-opened unconnected app route is cleared", () => {
    mocks.lookupApps = [apps[2]]
    const [routeAppId, setRouteAppId] = createSignal<string | undefined>(
      "notion"
    )
    render(() => (
      <AppCatalog
        connectionDirectory
        routeAppId={routeAppId()}
        nativePending={false}
        onOpenRouteApp={vi.fn()}
        onCloseRouteApp={vi.fn()}
        onInvalidRouteApp={vi.fn()}
      />
    ))
    flush()
    expect(
      screen.getByRole("region", { name: "Review Notion connection" })
    ).toBeInTheDocument()

    setRouteAppId(undefined)
    flush()
    expect(
      screen.queryByRole("region", { name: "Review Notion connection" })
    ).not.toBeInTheDocument()
  })

  it("preserves an in-progress AppCatalog dialog when onOpenRouteApp turns on with no active route", () => {
    mocks.catalogApps = [apps[3]]
    const [flagReady, setFlagReady] = createSignal(false)
    render(() => (
      <AppCatalog
        connectionDirectory
        onOpenRouteApp={flagReady() ? vi.fn() : undefined}
        onCloseRouteApp={flagReady() ? vi.fn() : undefined}
      />
    ))
    flush()

    // Open the Gmail manager dialog before FLAG_APP_PAGE_URLS resolves.
    fireEvent.click(screen.getByRole("button", { name: "Open Gmail" }))
    flush()
    expect(screen.getByRole("dialog")).toBeInTheDocument()

    // Enabling route callbacks with no active route must not close the dialog.
    setFlagReady(true)
    flush()
    expect(screen.getByRole("dialog")).toBeInTheDocument()
  })

  it("preserves an app deep link on transient lookup error and hydrates once refetch succeeds", () => {
    mocks.lookupApps = [apps[2]]
    const [failed, setFailed] = createSignal(true)
    mocks.lookupError = failed
    const onInvalidRouteApp = vi.fn()
    try {
      render(() => (
        <AppCatalog
          connectionDirectory
          routeAppId="notion"
          nativePending={false}
          onOpenRouteApp={vi.fn()}
          onInvalidRouteApp={onInvalidRouteApp}
        />
      ))
      flush()
      expect(onInvalidRouteApp).not.toHaveBeenCalled()

      // Once the lookup succeeds, the deep-linked review panel hydrates.
      setFailed(false)
      flush()
      expect(onInvalidRouteApp).not.toHaveBeenCalled()
      expect(
        screen.getByRole("region", { name: "Review Notion connection" })
      ).toBeInTheDocument()
    } finally {
      mocks.lookupError = () => false
    }
  })

  it("does not reopen a dismissed route-hydrated review panel when the lookup refetches", () => {
    mocks.lookupApps = [apps[2]]
    const [fetching, setFetching] = createSignal(false)
    mocks.lookupFetching = fetching
    const onCloseRouteApp = vi.fn()
    try {
      render(() => (
        <AppCatalog
          connectionDirectory
          routeAppId="notion"
          nativePending={false}
          onOpenRouteApp={vi.fn()}
          onCloseRouteApp={onCloseRouteApp}
          onInvalidRouteApp={vi.fn()}
        />
      ))
      flush()
      expect(
        screen.getByRole("region", { name: "Review Notion connection" })
      ).toBeInTheDocument()

      // Dismiss the review panel; route close callback fires and review closes.
      fireEvent.click(
        screen.getByRole("button", { name: "Close connection details" })
      )
      flush()
      expect(onCloseRouteApp).toHaveBeenCalledTimes(1)
      expect(
        screen.queryByRole("region", { name: "Review Notion connection" })
      ).not.toBeInTheDocument()

      // A later lookup refetch must not reopen the dismissed review.
      setFetching(true)
      flush()
      setFetching(false)
      flush()
      expect(
        screen.queryByRole("region", { name: "Review Notion connection" })
      ).not.toBeInTheDocument()
    } finally {
      mocks.lookupFetching = () => false
    }
  })

  it("does not fall through to Composio lookup when owned-app loading fails", () => {
    mocks.lookupApps = [apps[2]]
    mocks.ownedAppsError = () => true
    const onInvalidRouteApp = vi.fn()
    try {
      render(() => (
        <AppCatalog
          connectionDirectory
          routeAppId="notion"
          nativePending={false}
          onOpenRouteApp={vi.fn()}
          onInvalidRouteApp={onInvalidRouteApp}
        />
      ))
      flush()
      expect(onInvalidRouteApp).not.toHaveBeenCalled()
      expect(
        screen.queryByRole("region", { name: "Review Notion connection" })
      ).not.toBeInTheDocument()
    } finally {
      mocks.ownedAppsError = () => false
    }
  })

  it("reports Desktop browser handoff failure for Google Search Console", async () => {
    const originalDesktop = window.dittoDesktop
    const openExternal = vi
      .fn()
      .mockResolvedValue({ ok: false, error: "blocked" })
    const toastError = vi.spyOn(toast, "error")
    Object.defineProperty(window, "dittoDesktop", {
      configurable: true,
      value: { platform: "electron", openExternal },
    })
    const gscApp: ComposioApp = {
      ...apps[2],
      slug: "google_search_console",
      name: "Google Search Console",
      description: "Inspect search performance.",
      connections: [],
      connectionStatus: "available",
    }
    mocks.catalogApps = [gscApp]
    mocks.connect.mockResolvedValueOnce({
      redirectUrl: "https://connect.composio.dev/gsc",
      connectedAccountId: "ca-gsc-handoff",
    })
    try {
      render(() => <AppCatalog connectionDirectory />)
      fireEvent.click(
        screen.getByRole("button", { name: "Connect Google Search Console" })
      )
      flush()
      const panel = screen.getByRole("region", {
        name: "Review Google Search Console connection",
      })
      fireEvent.click(
        within(panel).getByRole("button", {
          name: "Continue to Google Search Console",
        })
      )
      await waitFor(() =>
        expect(toastError).toHaveBeenCalledWith(
          "Couldn't open Google Search Console in your browser to sign in."
        )
      )
    } finally {
      toastError.mockRestore()
      Object.defineProperty(window, "dittoDesktop", {
        configurable: true,
        value: originalDesktop,
      })
    }
  })

  it("shows an error toast when cancelling a pending Google Search Console connection fails on panel close", async () => {
    const originalDesktop = window.dittoDesktop
    const openExternal = vi.fn().mockResolvedValue({ ok: true })
    const toastError = vi.spyOn(toast, "error")
    const cancelSpy = vi
      .spyOn(composioApi, "cancelPendingComposioConnection")
      .mockResolvedValue({ err: new Error("upstream error") })
    Object.defineProperty(window, "dittoDesktop", {
      configurable: true,
      value: { platform: "electron", openExternal },
    })
    const gscApp: ComposioApp = {
      ...apps[2],
      slug: "google_search_console",
      name: "Google Search Console",
      description: "Inspect search performance.",
      connections: [],
      connectionStatus: "available",
    }
    mocks.catalogApps = [gscApp]
    mocks.connect.mockResolvedValueOnce({
      redirectUrl: "https://connect.composio.dev/gsc",
      connectedAccountId: "ca-gsc-fail-cancel",
    })
    try {
      render(() => <AppCatalog connectionDirectory />)
      fireEvent.click(
        screen.getByRole("button", { name: "Connect Google Search Console" })
      )
      flush()
      const panel = screen.getByRole("region", {
        name: "Review Google Search Console connection",
      })
      fireEvent.click(
        within(panel).getByRole("button", {
          name: "Continue to Google Search Console",
        })
      )
      await waitFor(() => expect(openExternal).toHaveBeenCalledTimes(1))
      fireEvent.click(
        within(panel).getByRole("button", {
          name: "Close connection details",
        })
      )
      await waitFor(() =>
        expect(toastError).toHaveBeenCalledWith(
          "Couldn't cancel the pending Google Search Console connection. Try again."
        )
      )
      expect(mocks.refetch).toHaveBeenCalled()
    } finally {
      cancelSpy.mockRestore()
      toastError.mockRestore()
      Object.defineProperty(window, "dittoDesktop", {
        configurable: true,
        value: originalDesktop,
      })
    }
  })

  it("stops polling an abandoned Desktop system-browser connection at the 15-minute deadline", async () => {
    vi.useFakeTimers()
    const originalDesktop = window.dittoDesktop
    const openExternal = vi.fn().mockResolvedValue({ ok: true })
    Object.defineProperty(window, "dittoDesktop", {
      configurable: true,
      value: { platform: "electron", openExternal },
    })
    const gscApp: ComposioApp = {
      ...apps[2],
      slug: "google_search_console",
      name: "Google Search Console",
      description: "Inspect search performance.",
      connections: [],
      connectionStatus: "available",
    }
    mocks.catalogApps = [gscApp]
    mocks.connect.mockResolvedValueOnce({
      redirectUrl: "https://connect.composio.dev/gsc",
      connectedAccountId: "ca-gsc-abandoned",
    })
    try {
      render(() => <AppCatalog connectionDirectory />)
      fireEvent.click(
        screen.getByRole("button", { name: "Connect Google Search Console" })
      )
      flush()
      const panel = screen.getByRole("region", {
        name: "Review Google Search Console connection",
      })
      fireEvent.click(
        within(panel).getByRole("button", {
          name: "Continue to Google Search Console",
        })
      )
      await Promise.resolve()
      await Promise.resolve()
      expect(openExternal).toHaveBeenCalledTimes(1)
      mocks.refetch.mockClear()

      await vi.advanceTimersByTimeAsync(15 * 60_000 + 500)
      const callsAtDeadline = mocks.refetch.mock.calls.length
      expect(callsAtDeadline).toBeGreaterThan(0)

      // Advancing further must not trigger additional polls once stopped.
      await vi.advanceTimersByTimeAsync(5 * 60_000)
      expect(mocks.refetch).toHaveBeenCalledTimes(callsAtDeadline)
    } finally {
      vi.useRealTimers()
      Object.defineProperty(window, "dittoDesktop", {
        configurable: true,
        value: originalDesktop,
      })
    }
  })

  it("restores keyboard focus to the app row after closing a connected app dialog with Escape (DITTO-2838)", async () => {
    vi.useFakeTimers()
    try {
      mocks.catalogApps = [
        {
          ...apps[3],
          slug: "linear",
          name: "Linear",
          description: "Track issues and projects",
          connectionStatus: "connected",
          connections: [
            {
              ...apps[3].connections[0],
              id: "conn-linear-1",
              status: "ACTIVE",
              alias: "Engineering",
              isDefault: true,
              needsReconnect: false,
            },
          ],
        },
      ]

      render(() => <AppCatalog connectionDirectory />)
      const openLinear = screen.getByRole("button", { name: "Open Linear" })
      Object.defineProperty(openLinear, "getBoundingClientRect", {
        configurable: true,
        value: () => ({
          width: 300,
          height: 52,
          top: 20,
          left: 20,
          right: 320,
          bottom: 72,
          x: 20,
          y: 20,
          toJSON: () => ({}),
        }),
      })
      openLinear.focus()
      expect(openLinear).toHaveFocus()

      fireEvent.click(openLinear)
      flush()
      await Promise.resolve()
      vi.runAllTimers()

      const dialog = screen.getByRole("dialog")
      expect(
        within(dialog).getByRole("heading", { name: "Manage Linear accounts" })
      ).toBeInTheDocument()

      fireEvent.keyDown(dialog, { key: "Escape" })
      flush()
      await Promise.resolve()
      vi.runAllTimers()
      await Promise.resolve()

      expect(screen.queryByRole("dialog")).not.toBeInTheDocument()
      expect(openLinear).toHaveFocus()
    } finally {
      vi.useRealTimers()
    }
  })

  it("resumes an unfinished sign-in from AccountManagerDialog by cleaning up the abandoned pending row and starting a fresh connect (DITTO-3705)", async () => {
    const popup = {
      closed: false,
      close: vi.fn(),
      location: { href: "about:blank" },
    }
    const open = vi
      .spyOn(window, "open")
      .mockReturnValue(popup as unknown as Window)
    const completeSpy = vi
      .spyOn(composioApi, "completeComposioConnection")
      .mockResolvedValue({
        ok: {
          connectedAccountId: "ca-gcal-abandoned",
          status: "pending",
          reused: false,
        },
      })
    mocks.disconnect.mockResolvedValue({ success: true })
    mocks.connect.mockResolvedValue({
      redirectUrl: "https://connect.composio.dev/link/gcal-new",
      connectedAccountId: "ca-gcal-resumed",
    })
    localStorage.setItem(
      "apps:pending-composio:app-catalog-user",
      JSON.stringify([
        {
          slug: "googlecalendar",
          id: "ca-gcal-abandoned",
          started: Date.now(),
          authorizing: false,
        },
      ])
    )
    mocks.catalogApps = [
      {
        ...apps[2],
        slug: "googlecalendar",
        name: "Google Calendar",
        description: "Manage calendar events.",
        connectionStatus: "connecting",
        connections: [
          { id: "ca-gcal-abandoned", status: "INITIATED", alias: "" },
        ],
      },
    ]
    try {
      render(() => <AppCatalog connectionDirectory />)
      expect(screen.getByText("Sign-in wasn't finished")).toBeInTheDocument()
      expect(screen.getByText("Resume or cancel")).toBeInTheDocument()

      fireEvent.click(
        screen.getByRole("button", { name: "Open Google Calendar" })
      )
      flush()
      const dialog = screen.getByRole("dialog")
      const resumeButton = within(dialog).getByRole("button", {
        name: "Resume sign-in",
      })
      expect(resumeButton).toBeEnabled()

      fireEvent.click(resumeButton)
      flush()

      await waitFor(() =>
        expect(mocks.disconnect).toHaveBeenCalledWith({
          slug: "googlecalendar",
          connectionId: "ca-gcal-abandoned",
        })
      )
      await waitFor(() =>
        expect(mocks.connect).toHaveBeenCalledWith({
          slug: "googlecalendar",
        })
      )
      expect(popup.location.href).toBe(
        "https://connect.composio.dev/link/gcal-new"
      )
    } finally {
      completeSpy.mockRestore()
      open.mockRestore()
    }
  })

  it("keeps an abandoned expired-account reconnect in Needs attention instead of Connecting across reloads (DITTO-2550)", async () => {
    const gmailReconnect: ComposioApp = {
      ...apps[3],
      slug: "gmail",
      name: "Gmail",
      connectionStatus: "connecting",
      connections: [
        {
          ...apps[3].connections[0],
          id: "ca-gmail-reconnecting",
          status: "INITIATED",
          label: "Work",
        },
        {
          ...apps[3].connections[0],
          id: "ca-gmail-expired-2",
          status: "EXPIRED",
          label: "Personal",
        },
      ],
    }
    mocks.catalogApps = [gmailReconnect]
    mocks.lookupApps = [gmailReconnect]
    mocks.issueApps = []
    mocks.attentionTotal = 0
    localStorage.setItem(
      "apps:pending-composio:app-catalog-user",
      JSON.stringify([
        {
          slug: "gmail",
          id: "ca-gmail-reconnecting",
          started: Date.now(),
          reconnect: true,
          authorizing: false,
        },
      ])
    )
    const open = vi.spyOn(window, "open").mockReturnValue({
      closed: false,
      close: vi.fn(),
      location: { href: "about:blank" },
    } as unknown as Window)
    try {
      render(() => <AppCatalog connectionDirectory />)

      // Row stays in Needs attention and counted in the Needs attention pill.
      const attentionPill = screen.getByRole("button", {
        name: /Needs attention \(1\)/,
      })
      expect(attentionPill).toBeVisible()
      expect(
        screen.getByRole("button", { name: "Review Gmail connection" })
      ).toBeVisible()
      expect(screen.queryByText("Connecting")).not.toBeInTheDocument()

      // Filtering to Needs attention still includes Gmail.
      fireEvent.click(attentionPill)
      flush()
      expect(
        screen.getByRole("button", { name: "Review Gmail connection" })
      ).toBeVisible()

      // Opening Manage keeps Reconnect Gmail and confirmation-guarded Disconnect
      // (never unconfirmed "Cancel sign-in") for the abandoned reconnect row.
      fireEvent.click(
        screen.getByRole("button", { name: "Review Gmail connection" })
      )
      flush()
      const dialog = screen.getByRole("dialog")
      expect(
        within(dialog).getAllByRole("button", { name: "Reconnect Gmail" })
      ).toHaveLength(2)
      expect(
        within(dialog).queryByRole("button", { name: /Cancel .* sign-in/i })
      ).not.toBeInTheDocument()

      fireEvent.click(
        within(dialog).getByRole("button", { name: "Disconnect Work" })
      )
      flush()
      expect(mocks.confirm).toHaveBeenCalledTimes(1)
      expect(mocks.disconnect).not.toHaveBeenCalled()
    } finally {
      open.mockRestore()
    }
  })

  it.each([
    [
      "the server still flags it (Confluence is never tracked locally)",
      { needsReconnect: true },
      undefined,
    ],
    [
      "it kept its label after the attempt expired",
      { label: "Work" },
      undefined,
    ],
    [
      "this browser started the reconnect",
      {},
      JSON.stringify(["ca-confluence-saved"]),
    ],
  ])(
    "never deletes a saved account whose reconnect was abandoned when %s (DITTO-4062)",
    async (_evidence, fields, savedIds) => {
      if (savedIds)
        localStorage.setItem("apps:saved-composio:app-catalog-user", savedIds)
      mocks.disconnect.mockResolvedValue({ success: true })
      mocks.catalogApps = [
        {
          ...apps[3],
          slug: "confluence",
          name: "Confluence",
          connectionStatus: "needs_attention",
          connections: [
            {
              id: "ca-confluence-saved",
              status: "INITIATED",
              alias: "confluence",
              ...fields,
            },
          ],
        },
      ]
      const completeSpy = vi
        .spyOn(composioApi, "completeComposioConnection")
        .mockResolvedValue({
          ok: {
            connectedAccountId: "ca-confluence-saved",
            status: "pending",
            reused: false,
          },
        })
      try {
        render(() => <AppCatalog connectionDirectory />)
        fireEvent.click(
          screen.getByRole("button", { name: "Review Confluence connection" })
        )
        flush()
        const dialog = screen.getByRole("dialog")
        expect(
          within(dialog).queryByRole("button", { name: /sign-in/i })
        ).not.toBeInTheDocument()
        expect(
          within(dialog).getByRole("button", { name: "Reconnect Confluence" })
        ).toBeEnabled()

        fireEvent.click(
          within(dialog).getByRole("button", { name: /^Disconnect / })
        )
        flush()
        expect(mocks.confirm).toHaveBeenCalledTimes(1)
        expect(completeSpy).not.toHaveBeenCalled()
        expect(mocks.disconnect).not.toHaveBeenCalled()
      } finally {
        completeSpy.mockRestore()
      }
    }
  )

  it("still cancels a labelled first sign-in without asking", async () => {
    localStorage.setItem(
      "apps:pending-composio:app-catalog-user",
      JSON.stringify([
        {
          slug: "googledocs",
          id: "ca-docs-pending",
          started: Date.now(),
          authorizing: false,
        },
      ])
    )
    mocks.disconnect.mockResolvedValue({ success: true })
    mocks.catalogApps = [
      {
        ...apps[3],
        slug: "googledocs",
        name: "Google Docs",
        connectionStatus: "connecting",
        connections: [
          {
            id: "ca-docs-pending",
            status: "INITIATED",
            alias: "Work",
            label: "Work",
          },
        ],
      },
    ]
    const completeSpy = vi
      .spyOn(composioApi, "completeComposioConnection")
      .mockResolvedValue({
        ok: {
          connectedAccountId: "ca-docs-pending",
          status: "pending",
          reused: false,
        },
      })
    try {
      render(() => <AppCatalog connectionDirectory />)
      fireEvent.click(screen.getByRole("button", { name: "Open Google Docs" }))
      flush()
      fireEvent.click(
        within(screen.getByRole("dialog")).getByRole("button", {
          name: "Cancel Work sign-in",
        })
      )
      flush()
      await waitFor(() => expect(mocks.disconnect).toHaveBeenCalledTimes(1))
      expect(mocks.confirm).not.toHaveBeenCalled()
    } finally {
      completeSpy.mockRestore()
    }
  })

  it("closes the previous popup and releases its authorization when a second connect supersedes it", async () => {
    const firstPopup = {
      closed: false,
      close: vi.fn(),
      location: { href: "about:blank" },
    }
    const secondPopup = {
      closed: false,
      close: vi.fn(),
      location: { href: "about:blank" },
    }
    const open = vi
      .spyOn(window, "open")
      .mockReturnValueOnce(firstPopup as unknown as Window)
      .mockReturnValueOnce(secondPopup as unknown as Window)
    mocks.connect
      .mockResolvedValueOnce({
        redirectUrl: "https://connect.composio.dev/link/notion",
        connectedAccountId: "ca-notion-1",
      })
      .mockResolvedValueOnce({
        redirectUrl: "https://connect.composio.dev/link/linear",
        connectedAccountId: "ca-linear-2",
      })
    mocks.catalogApps = [
      apps[2],
      {
        ...apps[2],
        slug: "linear",
        name: "Linear",
        description: "Track issues.",
      },
    ]
    localStorage.setItem(
      "apps:pending-composio:app-catalog-user",
      JSON.stringify([
        {
          slug: "notion",
          id: "ca-notion-1",
          started: Date.now(),
          authorizing: true,
        },
        {
          slug: "linear",
          id: "ca-linear-2",
          started: Date.now(),
          authorizing: true,
        },
      ])
    )
    try {
      render(() => <AppCatalog connectionDirectory />)
      fireEvent.click(screen.getByRole("button", { name: "Connect Notion" }))
      flush()
      fireEvent.click(
        screen.getByRole("button", { name: /Continue to Notion/ })
      )
      await waitFor(() =>
        expect(firstPopup.location.href).toBe(
          "https://connect.composio.dev/link/notion"
        )
      )

      fireEvent.click(screen.getByRole("button", { name: "Connect Linear" }))
      flush()
      fireEvent.click(
        screen.getByRole("button", { name: /Continue to Linear/ })
      )
      await waitFor(() =>
        expect(secondPopup.location.href).toBe(
          "https://connect.composio.dev/link/linear"
        )
      )

      expect(firstPopup.close).toHaveBeenCalledTimes(1)
      const persisted = JSON.parse(
        localStorage.getItem("apps:pending-composio:app-catalog-user") ?? "[]"
      ) as Array<{ id: string; authorizing?: boolean }>
      expect(
        persisted.find((row) => row.id === "ca-notion-1")?.authorizing
      ).toBe(false)
      expect(
        persisted.find((row) => row.id === "ca-linear-2")?.authorizing
      ).toBe(true)
    } finally {
      open.mockRestore()
    }
  })

  it("preserves a tracked pending reconnect that became active before confirmed Disconnect runs", async () => {
    const gmailReconnect: ComposioApp = {
      ...apps[3],
      slug: "gmail",
      name: "Gmail",
      connectionStatus: "connecting",
      connections: [
        {
          ...apps[3].connections[0],
          id: "ca-gmail-reconnecting",
          status: "INITIATED",
          label: "Work",
        },
      ],
    }
    mocks.catalogApps = [gmailReconnect]
    mocks.lookupApps = [gmailReconnect]
    localStorage.setItem(
      "apps:pending-composio:app-catalog-user",
      JSON.stringify([
        {
          slug: "gmail",
          id: "ca-gmail-reconnecting",
          started: Date.now(),
          reconnect: true,
          authorizing: false,
        },
      ])
    )
    const toastSuccess = vi.spyOn(toast, "success")
    const completeSpy = vi
      .spyOn(composioApi, "completeComposioConnection")
      .mockResolvedValue({
        ok: {
          connectedAccountId: "ca-gmail-reconnecting",
          status: "active",
          reused: false,
        },
      })
    try {
      render(() => <AppCatalog connectionDirectory />)
      fireEvent.click(
        screen.getByRole("button", { name: "Review Gmail connection" })
      )
      flush()
      const dialog = screen.getByRole("dialog")
      fireEvent.click(
        within(dialog).getByRole("button", { name: "Disconnect Work" })
      )
      flush()
      expect(mocks.confirm).toHaveBeenCalledTimes(1)
      const confirmArg = mocks.confirm.mock.calls[0]?.[0] as {
        onConfirm?: () => Promise<void> | void
      }
      await confirmArg.onConfirm?.()

      expect(completeSpy).toHaveBeenCalledWith(
        "app-catalog-user",
        "gmail",
        "ca-gmail-reconnecting"
      )
      expect(mocks.disconnect).not.toHaveBeenCalled()
      expect(toastSuccess).toHaveBeenCalledWith("Gmail connected.")
    } finally {
      completeSpy.mockRestore()
      toastSuccess.mockRestore()
    }
  })

  it("does not mark a live reconnect popup abandoned after the 3-minute hold while it is still open", () => {
    const gmailReconnect: ComposioApp = {
      ...apps[3],
      slug: "gmail",
      name: "Gmail",
      connectionStatus: "connecting",
      connections: [
        {
          ...apps[3].connections[0],
          id: "ca-gmail-live-reconnect",
          status: "INITIATED",
          label: "Work",
        },
      ],
    }
    mocks.catalogApps = [gmailReconnect]
    mocks.lookupApps = [gmailReconnect]
    mocks.issueApps = []
    mocks.attentionTotal = 0
    localStorage.setItem(
      "apps:pending-composio:app-catalog-user",
      JSON.stringify([
        {
          slug: "gmail",
          id: "ca-gmail-live-reconnect",
          started: Date.now() - 4 * 60_000,
          reconnect: true,
          authorizing: true,
        },
      ])
    )
    render(() => <AppCatalog connectionDirectory />)
    expect(
      screen.queryByRole("button", { name: /Needs attention/ })
    ).not.toBeInTheDocument()
    expect(
      screen.queryByRole("button", { name: "Review Gmail connection" })
    ).not.toBeInTheDocument()
    expect(screen.getByRole("button", { name: "Open Gmail" })).toBeVisible()
  })

  // DITTO-4021: punctuation-only queries show the empty state instead of the
  // full catalog, and symbol queries like "c++" do not list noisy "c*" apps.
  it("shows empty state for punctuation-only queries and filters noisy single-letter fallback results for c++ (DITTO-4021)", async () => {
    // Include the raw query strings in descriptions so the test mock's
    // substring filter returns these rows (simulating a backend that strips
    // punctuation and falls back to unfiltered / single-letter "c*" results).
    const canva = {
      ...apps[2],
      slug: "canva",
      name: "Canva",
      description: "@#$% c++ design",
    }
    const confluence = {
      ...apps[2],
      slug: "confluence",
      name: "Confluence",
      description: "@#$% c++ docs",
    }
    const cal = {
      ...apps[2],
      slug: "cal",
      name: "Cal.com",
      description: "@#$% c++ calendar",
    }
    mocks.catalogState = () => [canva, confluence, cal]
    mocks.catalogTotal = 1682
    mocks.catalogHasNextPage = true

    const { container } = render(() => (
      <AppCatalog connectionDirectory nativeApps={[]} />
    ))
    const search = screen.getByRole("searchbox", { name: "Search connections" })

    fireEvent.input(search, { target: { value: "@#$%" } })
    flush()
    await waitFor(() =>
      expect(screen.getByText("No apps match these filters.")).toBeVisible()
    )
    expect(container.textContent).toContain("0 apps")
    expect(screen.queryByText("Canva")).not.toBeInTheDocument()
    expect(screen.queryByText(/No app is named/)).not.toBeInTheDocument()
    expect(
      screen.queryByRole("button", { name: /Load more/i })
    ).not.toBeInTheDocument()

    // Even if the backend returns "c*" prefix rows for "c++", client-side
    // strict filtering drops noisy single-letter matches.
    mocks.catalogTotal = 151
    fireEvent.input(search, { target: { value: "c++" } })
    flush()
    await waitFor(() =>
      expect(mocks.options?.()).toMatchObject({ query: "c++" })
    )
    expect(screen.getByText("No apps match these filters.")).toBeVisible()
    expect(container.textContent).toContain("0 apps")
    expect(screen.queryByText("Canva")).not.toBeInTheDocument()
    expect(screen.queryByText("Confluence")).not.toBeInTheDocument()
    expect(screen.queryByText(/No app is named/)).not.toBeInTheDocument()
  })

  it("keeps plausible symbol matches for c++ while dropping unrelated c* apps (DITTO-4021)", async () => {
    const canva = {
      ...apps[2],
      slug: "canva",
      name: "Canva",
      description: "c++ design",
    }
    const cppDocs = { ...apps[2], slug: "cpp_docs", name: "C++ Docs" }
    mocks.catalogApps = [canva, cppDocs]
    mocks.catalogTotal = 151

    const { container } = render(() => (
      <AppCatalog connectionDirectory nativeApps={[]} />
    ))
    fireEvent.input(
      screen.getByRole("searchbox", { name: "Search connections" }),
      { target: { value: "c++" } }
    )
    flush()
    await waitFor(() =>
      expect(mocks.options?.()).toMatchObject({ query: "c++" })
    )
    await waitFor(() =>
      expect(
        [...container.querySelectorAll(".settings-row-title")].map(
          (node) => node.textContent
        )
      ).toEqual(["C++ Docs"])
    )
    expect(container.textContent).toContain("1 app")
    expect(screen.getByText(/No app is named “c\+\+”/)).toBeInTheDocument()
  })

  it("keeps pagination available for strict queries so a later page can reveal a match (DITTO-4021)", async () => {
    const canva = {
      ...apps[2],
      slug: "canva",
      name: "Canva",
      description: "c++ design",
    }
    const cppDocs = { ...apps[2], slug: "cpp_docs", name: "C++ Docs" }
    const [loaded, setLoaded] = createSignal<ComposioApp[]>([canva])
    mocks.catalogState = loaded
    mocks.catalogTotal = 2
    mocks.catalogHasNextPage = true
    mocks.fetchNextPage.mockImplementation(() => {
      mocks.catalogHasNextPage = false
      setLoaded([canva, cppDocs])
    })

    const { container } = render(() => (
      <AppCatalog connectionDirectory nativeApps={[]} />
    ))
    fireEvent.input(
      screen.getByRole("searchbox", { name: "Search connections" }),
      { target: { value: "c++" } }
    )
    flush()
    await waitFor(() =>
      expect(mocks.options?.()).toMatchObject({ query: "c++" })
    )
    expect(screen.getByText("No apps match these filters.")).toBeVisible()

    const loadMore = screen.getByRole("button", { name: "Load more apps" })
    fireEvent.click(loadMore)
    flush()
    expect(mocks.fetchNextPage).toHaveBeenCalledTimes(1)
    await waitFor(() =>
      expect(
        [...container.querySelectorAll(".settings-row-title")].map(
          (node) => node.textContent
        )
      ).toEqual(["C++ Docs"])
    )
  })
})
