import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@solidjs/testing-library"
import { QueryClient, QueryClientProvider } from "@tanstack/solid-query"
import { createSignal, Loading } from "solid-js"
import { afterEach, beforeEach, expect, it, vi } from "vitest"
import { setTestFlags } from "@/test/featureFlags"
import { ChatAppConnectionsCard } from "./ChatAppConnectionsCard"
import { type ChatAppDiscoveryApp } from "./chatAppConnectionsCardProtocol"

const mocks = vi.hoisted(() => ({
  list: vi.fn(),
  connect: vi.fn(),
  reconnect: vi.fn(),
  complete: vi.fn(),
  open: vi.fn(),
  success: vi.fn(),
  error: vi.fn(),
  info: vi.fn(),
  user: undefined as undefined | (() => { uid: string } | undefined),
}))
vi.mock(
  "@/hooks/useFeatures",
  async () => (await import("@/test/featureFlags")).featuresMock
)
vi.mock("@/hooks/useThreads", () => ({
  useThreads: () => ({ activeThreadId: () => "romanee-thread" }),
}))
vi.mock("@/hooks/useActiveGraph", () => ({
  useActiveGraphState: () => () => ({ ready: true, canWrite: true, kgID: "" }),
}))
vi.mock("@/hooks/useAuth", () => ({
  useAuth: () => ({ user: () => mocks.user?.() }),
}))
vi.mock("@/api/composio", async (original) => ({
  ...(await original<typeof import("@/api/composio")>()),
  listComposioApps: mocks.list,
  connectComposioApp: mocks.connect,
  reconnectComposioConnection: mocks.reconnect,
  completeComposioConnection: mocks.complete,
}))
vi.mock("@/lib/composioConnectFlow", async (original) => ({
  ...(await original<typeof import("@/lib/composioConnectFlow")>()),
  openComposioConnectPopup: mocks.open,
}))
vi.mock("@/lib/toast", () => ({
  toast: { success: mocks.success, error: mocks.error, info: mocks.info },
}))

const snapshot: ChatAppDiscoveryApp = {
  slug: "airtable",
  name: "Airtable",
  source: "composio",
  connectionStatus: "available",
  connectUrl: "/connections/apps?connect=airtable&connectSource=composio",
}
let client: QueryClient
let serverStatus = "available"
let setUid: (uid: string) => void
let popup: {
  closed: boolean
  location: { href: string }
  close: ReturnType<typeof vi.fn>
}
const catalogApp = (status: string) => ({
  slug: "airtable",
  name: "Airtable",
  description: "A database app",
  categories: [],
  toolCount: 1,
  triggerCount: 0,
  authSchemes: ["OAUTH2"],
  noAuth: false,
  iconUrl: "/icon",
  source: "composio",
  connections: [],
  connectionStatus: status,
  maxConnections: 10,
})
beforeEach(() => {
  vi.useFakeTimers({ shouldAdvanceTime: true })
  localStorage.clear()
  vi.clearAllMocks()
  setTestFlags({})
  const [uid, updateUid] = createSignal("tile-lifecycle-user")
  setUid = updateUid
  mocks.user = () => ({ uid: uid() })
  client = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  })
  serverStatus = "available"
  popup = { closed: false, location: { href: "" }, close: vi.fn() }
  mocks.open.mockReturnValue(popup)
  mocks.list.mockImplementation(async (uid: string) => ({
    ok: {
      apps: [
        catalogApp(uid === "tile-lifecycle-user" ? serverStatus : "available"),
      ],
      total: 1,
      categories: [],
    },
  }))
  mocks.connect.mockImplementation(async () => {
    serverStatus = "connecting"
    return {
      ok: {
        redirectUrl: "https://provider.example/authorize",
        connectedAccountId: "ca-tile",
      },
    }
  })
  mocks.complete.mockResolvedValue({
    ok: { status: "pending", connectedAccountId: "ca-tile", reused: false },
  })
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
function mount(two = false) {
  return render(() => (
    <QueryClientProvider client={client}>
      <Loading fallback={<div>Unexpected composer suspension</div>}>
        <ChatAppConnectionsCard apps={[snapshot]} />
        {two && <ChatAppConnectionsCard apps={[snapshot]} />}
        <textarea aria-label="Draft" />
      </Loading>
    </QueryClientProvider>
  ))
}
it("adopts a verified connection for a saved available tile without starting OAuth", async () => {
  serverStatus = "connected"
  mount()
  await waitFor(() =>
    expect(
      screen.getByRole("group", { name: "Airtable, connected" })
    ).toBeVisible()
  )
  expect(screen.queryByRole("button", { name: "Connect Airtable" })).toBeNull()
  expect(mocks.connect).not.toHaveBeenCalled()
  expect(mocks.complete).not.toHaveBeenCalled()
  expect(mocks.open).not.toHaveBeenCalled()
  expect(mocks.list).toHaveBeenCalledWith(
    "tile-lifecycle-user",
    expect.objectContaining({ slugs: ["airtable"], limit: 5 })
  )
})
it("keeps verification alive through connecting and confirms only verified success", async () => {
  mount()
  const draft = screen.getByRole("textbox", {
    name: "Draft",
  }) as HTMLTextAreaElement
  draft.value = "keep this draft"
  draft.focus()
  await waitFor(() => expect(mocks.list).toHaveBeenCalledTimes(1))
  fireEvent.click(screen.getByRole("button", { name: "Connect Airtable" }))
  await waitFor(() =>
    expect(
      screen.getByRole("group", { name: "Airtable: Connecting" })
    ).toBeVisible()
  )
  expect(mocks.success).not.toHaveBeenCalled()
  serverStatus = "connected"
  mocks.complete.mockResolvedValue({
    ok: { status: "active", connectedAccountId: "ca-tile", reused: false },
  })
  window.dispatchEvent(new Event("focus"))
  await waitFor(() =>
    expect(
      screen.getByRole("group", { name: "Airtable, connected" })
    ).toBeVisible()
  )
  expect(mocks.success).toHaveBeenCalledTimes(1)
  expect(mocks.success).toHaveBeenCalledWith(
    "Airtable connected.",
    expect.anything()
  )
  expect(screen.queryByRole("button", { name: "Connect Airtable" })).toBeNull()
  expect(screen.queryByText("Unexpected composer suspension")).toBeNull()
  expect(screen.getByRole("textbox", { name: "Draft" })).toBe(draft)
  expect(draft.value).toBe("keep this draft")
  expect(document.activeElement).toBe(draft)
})
it("does not claim success when the popup closes while verification is pending", async () => {
  mount()
  fireEvent.click(screen.getByRole("button", { name: "Connect Airtable" }))
  await waitFor(() => expect(mocks.complete).toHaveBeenCalled())
  popup.closed = true
  window.dispatchEvent(new Event("focus"))
  await waitFor(() =>
    expect(
      screen.getByRole("group", { name: "Airtable: Connecting" })
    ).toBeVisible()
  )
  expect(mocks.success).not.toHaveBeenCalled()
  expect(
    screen.queryByRole("group", { name: "Airtable, connected" })
  ).toBeNull()
})
it("never turns a finished failed authorization into success", async () => {
  mount()
  fireEvent.click(screen.getByRole("button", { name: "Connect Airtable" }))
  await waitFor(() => expect(mocks.complete).toHaveBeenCalled())
  serverStatus = "needs_attention"
  mocks.complete.mockResolvedValue({
    ok: { status: "finished", connectedAccountId: "ca-tile", reused: false },
  })
  window.dispatchEvent(new Event("focus"))
  await waitFor(() =>
    expect(
      screen.getByRole("group", { name: "Airtable: Needs attention" })
    ).toBeVisible()
  )
  expect(mocks.success).not.toHaveBeenCalled()
  expect(
    screen.queryByRole("group", { name: "Airtable, connected" })
  ).toBeNull()
})
it("does not show a previous account's late success", async () => {
  let finish!: (value: unknown) => void
  mocks.complete.mockImplementation(
    () =>
      new Promise((resolve) => {
        finish = resolve
      })
  )
  mount()
  fireEvent.click(screen.getByRole("button", { name: "Connect Airtable" }))
  await waitFor(() => expect(mocks.complete).toHaveBeenCalled())
  setUid("another-user")
  finish({
    ok: { status: "active", connectedAccountId: "ca-tile", reused: false },
  })
  await waitFor(() =>
    expect(mocks.list).toHaveBeenCalledWith("another-user", expect.anything())
  )
  expect(mocks.success).not.toHaveBeenCalled()
  expect(
    screen.queryByRole("group", { name: "Airtable, connected" })
  ).toBeNull()
})
it("shares catalog reads and verifies an explicit resumed attempt once across duplicate historical tiles", async () => {
  let finish!: (value: unknown) => void
  mocks.complete.mockImplementation(
    () =>
      new Promise((resolve) => {
        finish = resolve
      })
  )
  localStorage.setItem(
    "apps:pending-composio:tile-lifecycle-user",
    JSON.stringify([
      {
        slug: "airtable",
        id: "ca-tile",
        name: "Airtable",
        started: Date.now(),
      },
    ])
  )
  mount(true)
  await waitFor(() => expect(mocks.complete).toHaveBeenCalledTimes(1))
  expect(mocks.connect).not.toHaveBeenCalled()
  serverStatus = "connected"
  finish({
    ok: { status: "active", connectedAccountId: "ca-tile", reused: false },
  })
  await waitFor(() =>
    expect(
      screen.getAllByRole("group", { name: "Airtable, connected" })
    ).toHaveLength(2)
  )
  expect(mocks.success).toHaveBeenCalledTimes(1)
  expect(mocks.list.mock.calls.length).toBeLessThanOrEqual(2)
})

it.each(["EXPIRED", "INITIATED", "INITIALIZING", "ACTIVE"])(
  "reconnects the live owned account in one gesture and verifies only after its callback (%s)",
  async (status) => {
    serverStatus = "needs_attention"
    mocks.list.mockImplementation(async () => ({
      ok: {
        apps: [
          {
            ...catalogApp(serverStatus),
            connections: [
              {
                id: "ca-outlook-old",
                status,
                alias: "Work",
                isDefault: true,
              },
            ],
          },
        ],
        total: 1,
        categories: [],
      },
    }))
    mocks.reconnect.mockImplementation(async () => {
      serverStatus = "connected"
      return {
        ok: {
          redirectUrl: "https://login.microsoftonline.com/authorize",
          connectedAccountId: "ca-outlook-old",
        },
      }
    })
    mocks.complete.mockImplementation(async () => {
      serverStatus = "connected"
      return {
        ok: {
          status: "active",
          reused: false,
          connectedAccountId: "ca-outlook-old",
        },
      }
    })
    mount()
    const tile = await screen.findByRole("button", {
      name: "Reconnect Airtable",
    })
    tile.focus()
    fireEvent.click(tile)
    fireEvent.click(tile)
    await waitFor(() =>
      expect(popup.location.href).toBe(
        "https://login.microsoftonline.com/authorize"
      )
    )
    expect(mocks.reconnect).toHaveBeenCalledExactlyOnceWith(
      "tile-lifecycle-user",
      "airtable",
      "ca-outlook-old"
    )
    expect(mocks.connect).not.toHaveBeenCalled()
    expect(mocks.complete).not.toHaveBeenCalled()
    expect(mocks.success).not.toHaveBeenCalled()
    await screen.findByRole("group", { name: "Airtable: Connecting" })
    expect(
      screen.queryByRole("group", { name: "Airtable, connected" })
    ).toBeNull()
    // Closure or COOP must recover a retry action without claiming success.
    popup.closed = true
    await screen.findByRole("button", { name: "Reconnect Airtable" })
    expect(
      screen.queryByRole("group", { name: "Airtable, connected" })
    ).toBeNull()
    expect(mocks.success).not.toHaveBeenCalled()
    const callback = JSON.stringify({
      connectionId: "ca-outlook-old",
      completedAt: Date.now(),
    })
    localStorage.setItem("apps:composio-connection-complete", callback)
    window.dispatchEvent(
      new StorageEvent("storage", {
        key: "apps:composio-connection-complete",
        newValue: callback,
      })
    )
    await waitFor(() =>
      expect(
        screen.getByRole("group", { name: "Airtable, connected" })
      ).toBeInTheDocument()
    )
    expect(mocks.success).toHaveBeenCalledTimes(1)
    expect(document.activeElement).toBe(
      screen.getByRole("group", { name: "Airtable, connected" })
    )
  }
)

it("returns an abandoned expired-account reconnect to Reconnect when backend temporarily reports connecting (DITTO-2550)", async () => {
  serverStatus = "needs_attention"
  mocks.list.mockImplementation(async () => ({
    ok: {
      apps: [
        {
          ...catalogApp(serverStatus),
          connections: [
            {
              id: "ca-expired",
              status: serverStatus === "connecting" ? "INITIATED" : "EXPIRED",
              alias: "Work",
              isDefault: true,
            },
          ],
        },
      ],
      total: 1,
      categories: [],
    },
  }))
  mocks.reconnect.mockImplementation(async () => {
    serverStatus = "connecting"
    return {
      ok: {
        redirectUrl: "https://provider.example/reconnect",
        connectedAccountId: "ca-expired",
      },
    }
  })
  mount()
  const tile = await screen.findByRole("button", {
    name: "Reconnect Airtable",
  })
  fireEvent.click(tile)
  await screen.findByRole("group", { name: "Airtable: Connecting" })

  // Closing the reconnect popup immediately recovers the Reconnect action
  // instead of staying stuck in Connecting until backend timeout.
  popup.closed = true
  await screen.findByRole("button", { name: "Reconnect Airtable" })
  expect(mocks.complete).not.toHaveBeenCalled()
})

it("stops POST /complete polling when the OAuth popup is abandoned and across full reloads (DITTO-3705)", async () => {
  mount()
  fireEvent.click(screen.getByRole("button", { name: "Connect Airtable" }))
  await waitFor(() => expect(mocks.complete).toHaveBeenCalledTimes(1))

  // Abandon the popup without finishing sign-in. One short check confirms it.
  popup.closed = true
  await vi.advanceTimersByTimeAsync(3_600)
  mocks.complete.mockClear()

  await vi.advanceTimersByTimeAsync(15_000)
  window.dispatchEvent(new Event("focus"))
  await vi.advanceTimersByTimeAsync(15_000)
  expect(mocks.complete).not.toHaveBeenCalled()

  // Simulate full page reload: unmount and mount a fresh tree with a fresh QueryClient.
  cleanup()
  client.clear()
  client = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  })
  mount()
  await vi.advanceTimersByTimeAsync(15_000)
  window.dispatchEvent(new Event("focus"))
  await vi.advanceTimersByTimeAsync(15_000)
  expect(mocks.complete).not.toHaveBeenCalled()
})

it("lets the person try again after closing the sign-in window (DITTO-2982)", async () => {
  mount()
  fireEvent.click(screen.getByRole("button", { name: "Connect Airtable" }))
  await waitFor(() => expect(mocks.complete).toHaveBeenCalledTimes(1))
  // The server keeps reporting the abandoned attempt for minutes.
  mocks.list.mockResolvedValue({
    ok: {
      apps: [
        {
          ...catalogApp("connecting"),
          connections: [
            { id: "ca-airtable-1", status: "INITIATED", alias: "" },
          ],
        },
      ],
      total: 1,
      categories: [],
    },
  })
  await client.refetchQueries({ queryKey: ["composio-apps"] })
  await screen.findByRole("group", { name: "Airtable: Connecting" })

  popup.closed = true
  await vi.advanceTimersByTimeAsync(3_600)
  const retry = await screen.findByRole("button", { name: "Connect Airtable" })
  expect(retry).toHaveTextContent("Not finished")

  popup.closed = false
  fireEvent.click(retry)
  await waitFor(() => expect(mocks.connect).toHaveBeenCalledTimes(2))
})

it("offers Reconnect for a saved account whose reconnect this browser is not following (DITTO-4062)", async () => {
  const pending = (label: string) => ({
    ok: {
      apps: [
        {
          ...catalogApp("connecting"),
          connections: [
            { id: "ca-saved", status: "INITIATED", alias: "", label },
          ],
        },
      ],
      total: 1,
      categories: [],
    },
  })
  mocks.list.mockResolvedValue(pending("Work"))
  mocks.reconnect.mockResolvedValue({
    ok: {
      redirectUrl: "https://provider.example/authorize",
      connectedAccountId: "ca-saved",
    },
  })
  mount()
  fireEvent.click(
    await screen.findByRole("button", { name: "Reconnect Airtable" })
  )
  await waitFor(() => expect(mocks.reconnect).toHaveBeenCalled())
  expect(JSON.stringify(mocks.reconnect.mock.calls[0])).toContain("ca-saved")
  expect(mocks.connect).not.toHaveBeenCalled()

  // An unfinished first sign-in still reads Connecting.
  cleanup()
  localStorage.clear()
  client.clear()
  mocks.list.mockResolvedValue(pending(""))
  mount()
  await screen.findByRole("group", { name: "Airtable: Connecting" })
})
