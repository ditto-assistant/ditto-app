import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@solidjs/testing-library"
import { createSignal, flush } from "solid-js"
import {
  afterEach,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from "vitest"
import type { ChatApp } from "@/components/modals/Settings/ChatAppDialog"
import { setConversationalOnboarding } from "@/components/onboarding/conversationalOnboardingState"
import { CONNECTOR_OAUTH_POPUP_DONE_KEY } from "@/lib/connectorOAuth"
import { takeOnboardingReturn } from "@/lib/onboardingReturn"
import { setTestFlags } from "@/test/featureFlags"
import { ChatAppConnectionsCard } from "./ChatAppConnectionsCard"
import { type ChatAppDiscoveryApp } from "./chatAppConnectionsCardProtocol"

// DITTO-2778: during conversational onboarding a chat app connects inside the
// setup chat's card: no dialog over the chat, no link to Settings, and an
// app that signs in with its provider does so in a pop-out that comes back
// to this same chat.

vi.mock("@/components/apps/ConnectionReach", () => ({
  AccountReach: (props: { mcp?: boolean }) => (
    <p data-testid={props.mcp ? "mcp-reach" : "account-reach"} />
  ),
  HistoryReach: (props: { app: string }) => (
    <p data-testid="history-reach">{props.app}</p>
  ),
}))
vi.mock(
  "@/hooks/useFeatures",
  async () => (await import("@/test/featureFlags")).featuresMock
)
const composio = vi.hoisted(() => ({ mutate: vi.fn() }))
vi.mock("@/hooks/useComposioApps", () => ({
  useComposioApps: () => ({ isPending: true }),
  useConnectComposioApp: () => composio,
}))
vi.mock("@/hooks/useMCPServers", () => ({
  useMCPServersList: () => ({ isPending: true, isPlaceholderData: true }),
}))
vi.mock("@/api/brandedConnectors", () => ({
  useBrandedConnectors: () => ({ isPending: true }),
}))
vi.mock("@/hooks/useAuth", () => ({
  useAuth: () => ({ user: () => ({ uid: "new-account" }) }),
}))
vi.mock("@/hooks/useThreads", () => ({
  useThreads: () => ({ activeThreadId: () => null }),
}))
const graphState = vi.hoisted(() => ({ ready: true, canWrite: true, kgID: "" }))
vi.mock("@/hooks/useActiveGraph", () => ({
  useActiveGraphState: () => () => ({ ...graphState }),
}))

const [apps, setApps] = createSignal<ChatApp[]>([])
const [paid, setPaid] = createSignal(false)
const handleConnect = vi.fn()
const refreshConnections = vi.fn()
vi.mock("@/components/modals/Settings/useChatApps", () => ({
  useChatApps: () => ({
    apps: () => apps(),
    loading: () => false,
    error: () => false,
    retryLists: vi.fn(),
    refreshConnections: () => refreshConnections(),
    handleConnect: (...args: unknown[]) => handleConnect(...args),
    requiresPaidPlan: () => paid(),
  }),
}))
// The real form is the Settings one; here it is one submit that calls the
// card's onConnect inside the click, as the real one does.
vi.mock(
  "@/components/modals/Settings/ChatAppDialog",
  async (importOriginal) => ({
    ...(await importOriginal<
      typeof import("@/components/modals/Settings/ChatAppDialog")
    >()),
    ConnectForm: (props: {
      connector: { id: string }
      onConnect: (provider: string, creds: Record<string, string>) => unknown
    }) => (
      <button
        type="button"
        data-testid="connect-form-submit"
        onClick={() => void props.onConnect(props.connector.id, {})}
      >
        Submit
      </button>
    ),
  })
)

const tile = (slug: string, name: string): ChatAppDiscoveryApp => ({
  slug,
  name,
  source: "ditto",
  connectionStatus: "available",
  connectUrl: `/connections/apps?connect=${slug}&connectSource=ditto`,
})
// The catalog's auth kinds, as the backend serves them.
const AUTH_KIND: Record<string, string> = {
  slack: "oauth",
  discord: "oauth",
  telegram: "phone",
  googlemessages: "qr",
}
const chatApp = (
  id: string,
  name: string,
  connected = false,
  options: { authKind?: string; pending?: boolean } = {}
): ChatApp =>
  ({
    id,
    name,
    logoKey: id,
    description: "",
    connector: {
      id,
      name,
      authKind: options.authKind ?? AUTH_KIND[id] ?? "token",
    },
    connection: connected
      ? { id: `c-${id}`, provider: id, status: "active" }
      : options.pending
        ? { id: `c-${id}`, provider: id, status: "pending" }
        : undefined,
    bot: null,
    botInstalls: 0,
    connected,
    needsAttention: false,
    comingSoon: false,
  }) as unknown as ChatApp

// The forms are a lazy chunk (Settings code kept out of the chat bundle). Load
// it once up front, so each test waits only on its own render.
beforeAll(async () => {
  await import("./ChatAppSetupProvider")
}, 60_000)

beforeEach(() => {
  setTestFlags({})
  setApps([chatApp("telegram", "Telegram"), chatApp("slack", "Slack")])
  setPaid(false)
  handleConnect.mockReset()
  refreshConnections.mockReset()
  sessionStorage.clear()
  localStorage.clear()
  setConversationalOnboarding({ uid: "new-account", stage: "chat" })
  flush()
})
afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
  setConversationalOnboarding(null)
  flush()
  setTestFlags({})
})

const links = (container: HTMLElement) =>
  [...container.querySelectorAll("a[href]")].map((a) => a.getAttribute("href"))

// While the forms load the tile is a disabled stand-in, replaced (a new node)
// once they arrive: wait for the live one.
const readyTile = async (name: string) => {
  const live = () => screen.getByRole("button", { name: `Connect ${name}` })
  await waitFor(() => expect(live()).not.toBeDisabled())
  return live()
}

describe("connecting a chat app during setup", () => {
  it("opens its form inside the card: never a dialog, never a link", async () => {
    const { container } = render(() => (
      <ChatAppConnectionsCard apps={[tile("telegram", "Telegram")]} />
    ))
    // No link to Settings, not even while the forms load.
    expect(links(container)).toEqual([])
    const button = await readyTile("Telegram")
    expect(links(container)).toEqual([])
    await fireEvent.click(button)
    flush()
    const panel = await screen.findByTestId("chat-app-inline-connect")
    expect(container.contains(panel)).toBe(true)
    expect(button).toHaveAttribute("aria-expanded", "true")
    expect(button.getAttribute("aria-controls")).toBe(panel.id)
    expect(document.querySelector('[role="dialog"]')).toBeNull()

    // Connected: the form closes and the tile reads Connected.
    handleConnect.mockImplementation(async () => {
      setApps([chatApp("telegram", "Telegram", true)])
      return { kind: "done" }
    })
    await fireEvent.click(screen.getByTestId("connect-form-submit"))
    flush()
    await waitFor(() =>
      expect(screen.queryByTestId("chat-app-inline-connect")).toBeNull()
    )
    expect(handleConnect).toHaveBeenCalledWith("telegram", {}, undefined, {
      oauthWindow: null,
    })
    expect(refreshConnections).toHaveBeenCalled()
    expect(
      screen.getByRole("group", { name: "Telegram, connected" })
    ).toBeTruthy()
  })

  it("signs in to Slack in a pop-out and comes back to the same chat", async () => {
    const popup = {
      closed: false,
      close: vi.fn(),
      location: { href: "" },
      opener: {},
    } as unknown as Window
    const open = vi.spyOn(window, "open").mockReturnValue(popup)
    handleConnect.mockResolvedValue({ kind: "oauth-opened" })
    const before = window.location.href

    render(() => <ChatAppConnectionsCard apps={[tile("slack", "Slack")]} />)
    await fireEvent.click(await readyTile("Slack"))
    flush()
    await fireEvent.click(await screen.findByTestId("connect-form-submit"))
    flush()

    // Opened inside the click, and handed to the connect step.
    expect(open).toHaveBeenCalledTimes(1)
    expect(handleConnect).toHaveBeenCalledWith("slack", {}, undefined, {
      oauthWindow: popup,
    })
    await screen.findByText(
      "Finish signing in to Slack in the window that opened. This chat updates when you're done."
    )
    expect(window.location.href).toBe(before)
    expect(popup.close).not.toHaveBeenCalled()
    // The trip stayed in the pop-out: no return is left armed for this tab.
    expect(takeOnboardingReturn()).toBe("")

    // Start over, then the pop-out finishes anyway: the card still refreshes.
    await fireEvent.click(screen.getByRole("button", { name: "Start over" }))
    flush()
    refreshConnections.mockClear()

    // The pop-out's callback reports back; the card catches up.
    setApps([chatApp("slack", "Slack", true)])
    window.dispatchEvent(
      new StorageEvent("storage", {
        key: CONNECTOR_OAUTH_POPUP_DONE_KEY,
        newValue: JSON.stringify({
          provider: "slack",
          outcome: "connected",
          nonce: "n-1",
        }),
      })
    )
    flush()
    expect(refreshConnections).toHaveBeenCalled()
    await waitFor(() =>
      expect(screen.queryByTestId("chat-app-inline-connect")).toBeNull()
    )
    expect(screen.getByRole("group", { name: "Slack, connected" })).toBeTruthy()
  })

  it("brings a blocked pop-out's trip back to the chat, not Settings", async () => {
    vi.spyOn(window, "open").mockReturnValue(null)
    handleConnect.mockResolvedValue({
      kind: "challenge",
      challenge: { kind: "oauth", prompt: "https://slack.com/x", state: "s" },
    })

    render(() => <ChatAppConnectionsCard apps={[tile("slack", "Slack")]} />)
    await fireEvent.click(await readyTile("Slack"))
    flush()
    await fireEvent.click(await screen.findByTestId("connect-form-submit"))
    flush()

    await waitFor(() => expect(handleConnect).toHaveBeenCalled())
    expect(handleConnect).toHaveBeenCalledWith("slack", {}, undefined, {
      oauthWindow: null,
    })
    expect(takeOnboardingReturn()).toBe("/")
  })

  it("brings the trip back to the chat when the pop-out closed before the authorize page", async () => {
    const popup = {
      closed: false,
      close: vi.fn(),
      location: { href: "" },
      opener: {},
    } as unknown as Window
    vi.spyOn(window, "open").mockReturnValue(popup)
    // useChatApps found the pop-out closed and sent this tab instead.
    handleConnect.mockResolvedValue({
      kind: "challenge",
      challenge: { kind: "oauth", prompt: "https://slack.com/x", state: "s" },
    })

    render(() => <ChatAppConnectionsCard apps={[tile("slack", "Slack")]} />)
    await fireEvent.click(await readyTile("Slack"))
    flush()
    await fireEvent.click(await screen.findByTestId("connect-form-submit"))
    flush()

    await waitFor(() => expect(handleConnect).toHaveBeenCalled())
    await waitFor(() => expect(popup.close).toHaveBeenCalled())
    expect(takeOnboardingReturn()).toBe("/")
  })

  it("shows an unavailable chat app without an upsell", async () => {
    setPaid(true)
    const { container } = render(() => (
      <ChatAppConnectionsCard apps={[tile("telegram", "Telegram")]} />
    ))
    // A receipt that says so, not a control that opens a form.
    const receipt = await screen.findByRole("group", {
      name: "Telegram: Unavailable for this account",
    })
    expect(receipt).toHaveTextContent("Unavailable for this account")
    expect(
      screen.queryByRole("button", { name: "Connect Telegram" })
    ).toBeNull()
    expect(screen.queryByTestId("connect-form-submit")).toBeNull()
    expect(links(container)).toEqual([])
    expect(screen.queryByText(/Settings/)).toBeNull()
  })

  it("shows an app that is already connecting as a receipt, not a second attempt", async () => {
    setApps([
      chatApp("telegram", "Telegram", false, { pending: true }),
      chatApp("slack", "Slack"),
    ])
    render(() => (
      <ChatAppConnectionsCard
        apps={[tile("telegram", "Telegram"), tile("slack", "Slack")]}
      />
    ))
    // Control: an available app is still a button.
    await readyTile("Slack")
    const receipt = screen.getByRole("group", { name: "Telegram: Connecting" })
    expect(receipt).toHaveTextContent("Connecting")
    // Focus can land on it (its panel closing), so it shows a focus ring.
    expect(receipt).toHaveAttribute("tabindex", "-1")
    expect(receipt.className).toContain("focus-visible:ring-2")
    expect(
      screen.queryByRole("button", { name: "Connect Telegram" })
    ).toBeNull()
  })

  it("decides a provider sign-in from the catalog, not from the app's name", async () => {
    const popup = {
      closed: false,
      close: vi.fn(),
      location: { href: "" },
      opener: {},
    } as unknown as Window
    const open = vi.spyOn(window, "open").mockReturnValue(popup)
    handleConnect.mockResolvedValue({ kind: "oauth-opened" })
    // A provider sign-in that is neither Slack nor Discord.
    setApps([chatApp("teams", "Teams", false, { authKind: "oauth" })])
    render(() => <ChatAppConnectionsCard apps={[tile("teams", "Teams")]} />)
    await fireEvent.click(await readyTile("Teams"))
    flush()
    await fireEvent.click(await screen.findByTestId("connect-form-submit"))
    flush()
    await waitFor(() =>
      expect(handleConnect).toHaveBeenCalledWith("teams", {}, undefined, {
        oauthWindow: popup,
      })
    )
    expect(open).toHaveBeenCalledTimes(1)
    cleanup()

    // Control: a code-based app opens no pop-out.
    open.mockClear()
    handleConnect.mockReset().mockResolvedValue({ kind: "done" })
    setApps([chatApp("telegram", "Telegram")])
    render(() => (
      <ChatAppConnectionsCard apps={[tile("telegram", "Telegram")]} />
    ))
    await fireEvent.click(await readyTile("Telegram"))
    flush()
    await fireEvent.click(await screen.findByTestId("connect-form-submit"))
    flush()
    await waitFor(() =>
      expect(handleConnect).toHaveBeenCalledWith("telegram", {}, undefined, {
        oauthWindow: null,
      })
    )
    expect(open).not.toHaveBeenCalled()
  })

  it("gives focus back to the tile when its panel closes", async () => {
    render(() => (
      <ChatAppConnectionsCard apps={[tile("telegram", "Telegram")]} />
    ))
    const button = await readyTile("Telegram")
    await fireEvent.click(button)
    flush()
    const panel = await screen.findByTestId("chat-app-inline-connect")
    const close = within(panel).getByRole("button", { name: "Close" })
    close.focus()
    await fireEvent.click(close)
    flush()
    await waitFor(() =>
      expect(screen.queryByTestId("chat-app-inline-connect")).toBeNull()
    )
    await waitFor(() =>
      expect(document.activeElement).toBe(
        screen.getByRole("button", { name: "Connect Telegram" })
      )
    )
  })

  it("hands its footer what is connected, and connects Gmail with its reply in personal Main", async () => {
    // The setup chat (DITTO-2778) ships behind its flag.
    setTestFlags({ inbox_first_setup: true })
    const gmail: ChatAppDiscoveryApp = {
      slug: "gmail",
      name: "Gmail",
      source: "composio",
      connectionStatus: "available",
      connectUrl: "/connections/apps?connect=gmail&connectSource=composio",
    }
    const popup = {
      closed: false,
      close: vi.fn(),
      location: { href: "" },
    } as unknown as Window & { closed: boolean }
    vi.spyOn(window, "open").mockReturnValue(popup)
    composio.mutate.mockReset().mockResolvedValue({
      redirectUrl: "https://connect.example/authorize",
      connectedAccountId: "ca-1",
    })
    const connect = async () => {
      await fireEvent.click(
        screen.getByRole("button", { name: "Connect Gmail" })
      )
      await waitFor(() => expect(composio.mutate).toHaveBeenCalledOnce())
      return composio.mutate.mock.calls[0]![0] as Record<string, unknown>
    }
    const first = render(() => (
      <ChatAppConnectionsCard
        apps={[gmail, tile("telegram", "Telegram")]}
        footer={(connected) => (
          <p data-testid="footer">
            {connected()
              .map((app) => app.name)
              .join(",") || "none"}
          </p>
        )}
      />
    ))
    await readyTile("Telegram")
    expect(screen.getByTestId("footer")).toHaveTextContent("none")
    setApps([chatApp("telegram", "Telegram", true), chatApp("slack", "Slack")])
    flush()
    await waitFor(() =>
      expect(screen.getByTestId("footer")).toHaveTextContent("Telegram")
    )
    // Setup completes in personal Main even when its card lives in a draft,
    // so a graph still resolving does not hold the connection back.
    graphState.ready = false
    try {
      expect((await connect()).replyTarget).toEqual({
        threadId: "main",
        kgID: "",
      })
    } finally {
      graphState.ready = true
    }
    first.unmount()

    // Control: outside setup the same tile asks Ditto to reply in the chat.
    popup.closed = true
    setConversationalOnboarding(null)
    flush()
    composio.mutate.mockClear()
    localStorage.clear()
    popup.closed = false
    render(() => <ChatAppConnectionsCard apps={[gmail]} />)
    expect(await connect()).toMatchObject({
      replyTarget: { threadId: "main" },
    })
    popup.closed = true
  })

  it("asks for Ditto's reply as before when the setup chat is off", async () => {
    // In onboarding, with inbox_first_setup off: the card connects exactly
    // as it does on main, reply target and all.
    const gmail: ChatAppDiscoveryApp = {
      slug: "gmail",
      name: "Gmail",
      source: "composio",
      connectionStatus: "available",
      connectUrl: "/connections/apps?connect=gmail&connectSource=composio",
    }
    const popup = {
      closed: false,
      close: vi.fn(),
      location: { href: "" },
    } as unknown as Window & { closed: boolean }
    vi.spyOn(window, "open").mockReturnValue(popup)
    composio.mutate.mockReset().mockResolvedValue({
      redirectUrl: "https://connect.example/authorize",
      connectedAccountId: "ca-1",
    })
    render(() => (
      <ChatAppConnectionsCard apps={[gmail, tile("telegram", "Telegram")]} />
    ))
    await readyTile("Telegram")
    await fireEvent.click(screen.getByRole("button", { name: "Connect Gmail" }))
    await waitFor(() => expect(composio.mutate).toHaveBeenCalledOnce())
    expect(composio.mutate.mock.calls[0]![0]).toMatchObject({
      replyTarget: { threadId: "main" },
    })
    popup.closed = true
  })
})
