import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@solidjs/testing-library"
import { QueryClient, QueryClientProvider } from "@tanstack/solid-query"
import { Loading } from "solid-js"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { setTestFlags } from "@/test/featureFlags"
import { ChatAppConnectionsCard } from "./ChatAppConnectionsCard"
import { type ChatAppDiscoveryApp } from "./chatAppConnectionsCardProtocol"

const mocks = vi.hoisted(() => ({
  list: vi.fn(),
  connect: vi.fn(),
  cancel: vi.fn(),
  complete: vi.fn(),
  open: vi.fn(),
  success: vi.fn(),
  error: vi.fn(),
  info: vi.fn(),
}))

vi.mock(
  "@/hooks/useFeatures",
  async () => (await import("@/test/featureFlags")).featuresMock
)
vi.mock("@/hooks/useThreads", () => ({
  useThreads: () => ({ activeThreadId: () => "gsc-thread" }),
}))
vi.mock("@/hooks/useActiveGraph", () => ({
  useActiveGraphState: () => () => ({ ready: true, canWrite: true, kgID: "" }),
}))
vi.mock("@/hooks/useAuth", () => ({
  useAuth: () => ({ user: () => ({ uid: "gsc-user" }) }),
}))
vi.mock("@/api/composio", async (original) => ({
  ...(await original<typeof import("@/api/composio")>()),
  listComposioApps: mocks.list,
  connectComposioApp: mocks.connect,
  cancelPendingComposioConnection: mocks.cancel,
  completeComposioConnection: mocks.complete,
}))
vi.mock("@/lib/composioConnectFlow", async (original) => ({
  ...(await original<typeof import("@/lib/composioConnectFlow")>()),
  openComposioConnectPopup: mocks.open,
}))
vi.mock("@/lib/toast", () => ({
  toast: { success: mocks.success, error: mocks.error, info: mocks.info },
}))

const gscSnapshot: ChatAppDiscoveryApp = {
  slug: "google_search_console",
  name: "Google Search Console",
  source: "composio",
  connectionStatus: "available",
  connectUrl:
    "/connections/apps?connect=google_search_console&connectSource=composio",
}

const airtableSnapshot: ChatAppDiscoveryApp = {
  slug: "airtable",
  name: "Airtable",
  source: "composio",
  connectionStatus: "available",
  connectUrl: "/connections/apps?connect=airtable&connectSource=composio",
}

let client: QueryClient
let serverStatus = "available"
let serverConnectionId = ""
let attemptCounter = 0
let popup: {
  closed: boolean
  location: { href: string }
  close: ReturnType<typeof vi.fn>
}

const buildCatalogApp = (slug: string, name: string, status: string) => ({
  slug,
  name,
  description: `${name} integration`,
  categories: [],
  toolCount: 4,
  triggerCount: 0,
  authSchemes: ["OAUTH2"],
  noAuth: false,
  iconUrl: `/api/v2/composio/apps/${slug}/icon`,
  source: "composio",
  connections:
    status === "connecting" && serverConnectionId
      ? [
          {
            id: serverConnectionId,
            status: "INITIATED",
            alias: "",
          },
        ]
      : status === "connected" && serverConnectionId
        ? [
            {
              id: serverConnectionId,
              status: "ACTIVE",
              alias: "primary",
            },
          ]
        : [],
  connectionStatus: status,
  maxConnections: 10,
})

function mount(apps: ChatAppDiscoveryApp[] = [gscSnapshot]) {
  return render(() => (
    <QueryClientProvider client={client}>
      <Loading fallback={<div>Unexpected suspension</div>}>
        <ChatAppConnectionsCard apps={apps} />
        <textarea aria-label="Chat draft" />
      </Loading>
    </QueryClientProvider>
  ))
}

describe("Google Search Console connector recovery in ChatAppConnectionsCard", () => {
  beforeEach(() => {
    vi.useFakeTimers({ shouldAdvanceTime: true })
    localStorage.clear()
    vi.clearAllMocks()
    setTestFlags({
      gsc_connector_recovery: true,
    })
    client = new QueryClient({
      defaultOptions: {
        queries: { retry: false },
        mutations: { retry: false },
      },
    })
    serverStatus = "available"
    serverConnectionId = ""
    attemptCounter = 0
    popup = { closed: false, location: { href: "" }, close: vi.fn() }
    mocks.open.mockImplementation(() => {
      popup = { closed: false, location: { href: "" }, close: vi.fn() }
      return popup
    })
    mocks.list.mockImplementation(
      async (_uid: string, params: { slugs?: string[] }) => {
        const slug = params.slugs?.[0] ?? "google_search_console"
        const name = slug === "airtable" ? "Airtable" : "Google Search Console"
        return {
          ok: {
            apps: [buildCatalogApp(slug, name, serverStatus)],
            total: 1,
            categories: [],
          },
        }
      }
    )
    mocks.connect.mockImplementation(async () => {
      attemptCounter += 1
      serverConnectionId = `ca-gsc-${attemptCounter}`
      serverStatus = "connecting"
      return {
        ok: {
          redirectUrl: `https://backend.composio.dev/link/${serverConnectionId}`,
          connectedAccountId: serverConnectionId,
        },
      }
    })
    mocks.cancel.mockImplementation(
      async (_uid: string, _slug: string, id: string) => {
        serverStatus = "available"
        serverConnectionId = ""
        return {
          ok: {
            connectedAccountId: id,
            status: "cancelled",
          },
        }
      }
    )
    mocks.complete.mockImplementation(
      async (_uid: string, _slug: string, id: string) => ({
        ok: {
          status: serverStatus === "connected" ? "active" : "pending",
          connectedAccountId: id,
          reused: false,
        },
      })
    )
  })

  afterEach(async () => {
    cleanup()
    popup.closed = true
    await vi.advanceTimersByTimeAsync(300)
    vi.useRealTimers()
    client.clear()
    localStorage.clear()
    setTestFlags({})
  })

  it("resets Google Search Console from connecting to available when closed and allows retry", async () => {
    mount()
    const draft = screen.getByRole("textbox", {
      name: "Chat draft",
    }) as HTMLTextAreaElement
    draft.value = "check search traffic"
    draft.focus()

    await waitFor(() => expect(mocks.list).toHaveBeenCalledTimes(1))
    expect(mocks.connect).not.toHaveBeenCalled()

    // User initiates connect -> Desktop system browser option is passed.
    fireEvent.click(
      screen.getByRole("button", { name: "Connect Google Search Console" })
    )
    await waitFor(() =>
      expect(
        screen.getByRole("group", { name: "Google Search Console: Connecting" })
      ).toBeVisible()
    )
    expect(mocks.open).toHaveBeenCalledWith(
      "google_search_console",
      expect.objectContaining({ useDesktopSystemBrowser: true })
    )
    // Pending state does not block the chat composer.
    expect(screen.getByRole("textbox", { name: "Chat draft" })).toBe(draft)
    expect(draft.value).toBe("check search traffic")

    // User clicks X to cancel out of connecting -> resets to available.
    fireEvent.click(
      screen.getByRole("button", {
        name: "Cancel connecting Google Search Console",
      })
    )
    await waitFor(() =>
      expect(mocks.cancel).toHaveBeenCalledExactlyOnceWith(
        "gsc-user",
        "google_search_console",
        "ca-gsc-1"
      )
    )
    await waitFor(() =>
      expect(
        screen.getByRole("button", { name: "Connect Google Search Console" })
      ).toBeVisible()
    )

    // Retry after cancel starts a fresh attempt and completes cleanly.
    fireEvent.click(
      screen.getByRole("button", { name: "Connect Google Search Console" })
    )
    await waitFor(() => expect(mocks.connect).toHaveBeenCalledTimes(2))

    serverStatus = "connected"
    window.dispatchEvent(new Event("focus"))
    await waitFor(() =>
      expect(
        screen.getByRole("group", { name: "Google Search Console, connected" })
      ).toBeVisible()
    )
  })

  it("unlocks card to Not finished when popup closes and retries cleanly", async () => {
    mount()
    await waitFor(() => expect(mocks.list).toHaveBeenCalledTimes(1))

    fireEvent.click(
      screen.getByRole("button", { name: "Connect Google Search Console" })
    )
    await waitFor(() =>
      expect(
        screen.getByRole("group", { name: "Google Search Console: Connecting" })
      ).toBeVisible()
    )

    // Popup closes before OAuth finishes -> card unlocks to actionable retry
    // once a check confirms nothing was connected.
    popup.closed = true
    await vi.advanceTimersByTimeAsync(3_600)

    await waitFor(() =>
      expect(
        screen.getByRole("button", { name: "Connect Google Search Console" })
      ).toBeVisible()
    )
    expect(screen.getByText("Not finished")).toBeVisible()

    // Retrying cancels the abandoned attempt first, then starts a new connect.
    fireEvent.click(
      screen.getByRole("button", { name: "Connect Google Search Console" })
    )
    await waitFor(() =>
      expect(mocks.cancel).toHaveBeenCalledWith(
        "gsc-user",
        "google_search_console",
        "ca-gsc-1"
      )
    )
    await waitFor(() => expect(mocks.connect).toHaveBeenCalledTimes(2))
  })

  it("preserves an active connection if cancel races with OAuth completion", async () => {
    mocks.cancel.mockImplementation(
      async (_uid: string, _slug: string, id: string) => {
        serverStatus = "connected"
        return {
          ok: {
            connectedAccountId: id,
            status: "active",
          },
        }
      }
    )

    mount()
    await waitFor(() => expect(mocks.list).toHaveBeenCalledTimes(1))
    fireEvent.click(
      screen.getByRole("button", { name: "Connect Google Search Console" })
    )
    await waitFor(() =>
      expect(
        screen.getByRole("button", {
          name: "Cancel connecting Google Search Console",
        })
      ).toBeVisible()
    )

    fireEvent.click(
      screen.getByRole("button", {
        name: "Cancel connecting Google Search Console",
      })
    )
    await waitFor(() =>
      expect(
        screen.getByRole("group", { name: "Google Search Console, connected" })
      ).toBeVisible()
    )
  })

  it("stays completely dark when gsc_connector_recovery flag is off", async () => {
    setTestFlags({
      gsc_connector_recovery: false,
    })
    mount()
    await waitFor(() => expect(mocks.list).toHaveBeenCalledTimes(1))

    fireEvent.click(
      screen.getByRole("button", { name: "Connect Google Search Console" })
    )
    await waitFor(() =>
      expect(
        screen.getByRole("group", { name: "Google Search Console: Connecting" })
      ).toBeVisible()
    )
    expect(mocks.open).toHaveBeenCalledWith("google_search_console", {
      closeButtonText: "Cancel",
      onReturn: expect.any(Function),
    })
    expect(
      screen.queryByRole("button", {
        name: "Cancel connecting Google Search Console",
      })
    ).toBeNull()
  })

  it("surfaces Desktop browser handoff failure via onDesktopOpenFailed", async () => {
    mount()
    await waitFor(() => expect(mocks.list).toHaveBeenCalledTimes(1))

    fireEvent.click(
      screen.getByRole("button", { name: "Connect Google Search Console" })
    )
    await waitFor(() => expect(mocks.open).toHaveBeenCalledTimes(1))

    const openOptions = mocks.open.mock.calls[0]?.[1] as {
      useDesktopSystemBrowser?: boolean
      onDesktopOpenFailed?: () => void
    }
    expect(openOptions.useDesktopSystemBrowser).toBe(true)
    expect(typeof openOptions.onDesktopOpenFailed).toBe("function")

    openOptions.onDesktopOpenFailed?.()
    expect(mocks.error).toHaveBeenCalledWith(
      "Couldn't start the Google Search Console connection."
    )
  })

  it("treats an empty 2xx cancel response as settled and resets the card", async () => {
    mocks.cancel.mockImplementation(async () => {
      serverStatus = "available"
      return { ok: undefined }
    })

    mount()
    await waitFor(() => expect(mocks.list).toHaveBeenCalledTimes(1))

    fireEvent.click(
      screen.getByRole("button", { name: "Connect Google Search Console" })
    )
    await waitFor(() =>
      expect(
        screen.getByRole("button", {
          name: "Cancel connecting Google Search Console",
        })
      ).toBeVisible()
    )

    fireEvent.click(
      screen.getByRole("button", {
        name: "Cancel connecting Google Search Console",
      })
    )
    await waitFor(() =>
      expect(
        screen.getByRole("button", { name: "Connect Google Search Console" })
      ).toBeVisible()
    )
    expect(mocks.error).not.toHaveBeenCalled()
  })

  it("does not alter any other connector flow even when flag is on", async () => {
    mount([airtableSnapshot])
    await waitFor(() => expect(mocks.list).toHaveBeenCalledTimes(1))

    fireEvent.click(screen.getByRole("button", { name: "Connect Airtable" }))
    await waitFor(() =>
      expect(
        screen.getByRole("group", { name: "Airtable: Connecting" })
      ).toBeVisible()
    )
    expect(mocks.open).toHaveBeenCalledWith("airtable", {
      closeButtonText: "Cancel",
      onReturn: expect.any(Function),
    })
    expect(
      screen.queryByRole("button", { name: /Cancel connecting/i })
    ).toBeNull()
    expect(mocks.cancel).not.toHaveBeenCalled()
  })
})
