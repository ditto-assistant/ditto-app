import { flush } from "solid-js"
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@solidjs/testing-library"
import { createSignal } from "solid-js"
import { afterEach, describe, expect, it, vi } from "vitest"
import type { Connection } from "@/api/connectors"
import { DrawerDialogContext } from "@/components/ui/dialog"
import {
  type ChatApp,
  ChatAppDialog,
  chatAppStatus,
  CONNECTION_DIAGNOSTICS_REFRESH_MS,
} from "./ChatAppDialog"
import type { JSX } from "@solidjs/web"

vi.mock("@/components/apps/ConnectionReach", () => ({
  AccountReach: (props: { mcp?: boolean }) => (
    <p data-testid={props.mcp ? "mcp-reach" : "account-reach"} />
  ),
  HistoryReach: (props: { app: string }) => (
    <p data-testid="history-reach">{props.app}</p>
  ),
}))
vi.mock("@/i18n", () => ({
  T: (props: { children: JSX.Element }) => <>{props.children}</>,
  msg: (key: string) => key,
  useT:
    () =>
    (key: string, params: Record<string, string> = {}): string =>
      key.replace(/\{\{(\w+)\}\}/g, (_, name: string) => params[name] ?? ""),
}))

vi.mock("@/components/connectors/ConnectorLogo", () => ({
  default: () => <span aria-hidden="true" />,
}))

vi.mock("./AppsTabContent", () => ({
  DiscordBotPanel: () => null,
  SlackBotPanel: () => null,
}))

vi.mock("./SettingsAppShell", () => ({
  SettingsAppDialog: (props: {
    children: JSX.Element
    name: string
    status: string
  }) => (
    <section role="dialog" aria-label={props.name} data-status={props.status}>
      {props.children}
    </section>
  ),
  SettingsAppStatusPill: () => <span>History connection status</span>,
  SettingsAppSection: (props: {
    children: JSX.Element
    description?: JSX.Element
    title: JSX.Element
  }) => (
    <section>
      <h2>{props.title}</h2>
      <p>{props.description}</p>
      {props.children}
    </section>
  ),
}))

const makeConnection = (overrides: Partial<Connection> = {}): Connection => ({
  id: "connection-1",
  provider: "telegram",
  name: "Telegram",
  displayName: "Telegram",
  status: "active",
  graphId: "app_telegram_user",
  agentId: "",
  messageCount: 12,
  lastSyncedAt: undefined,
  lastCheckedAt: undefined,
  isCatchingUp: false,
  lastError: "",
  logoKey: "telegram",
  capabilities: undefined,
  ...overrides,
})

const makeApp = (connection: Connection): ChatApp => ({
  id: connection.provider,
  name: connection.name || connection.provider,
  logoKey: connection.logoKey,
  description: "",
  connection,
  bot: null,
  botInstalls: 0,
  connected: connection.status !== "disconnected",
  needsAttention: connection.status === "error",
  comingSoon: false,
})

const renderDialog = (
  app: () => ChatApp | null,
  onRefresh = vi.fn(),
  onConnect = vi.fn()
) =>
  render(() => (
    <ChatAppDialog
      app={app()}
      onRefresh={onRefresh}
      onOpenChange={vi.fn()}
      onConnect={onConnect}
      onDisconnect={vi.fn()}
    />
  ))

afterEach(() => {
  cleanup()
  vi.useRealTimers()
})

describe("account-based history connection", () => {
  it.each([false, true])(
    "explains memory import and selects listed accounts, multiple=%s",
    async (multiSelect) => {
      const onConnect = vi.fn().mockResolvedValue({
        kind: "challenge",
        challenge: {
          kind: "select",
          field: "nativeConnectionID",
          prompt:
            "Choose the GroupMe account whose group messages you want to import into your Ditto memories.",
          state: "opaque-state",
          options: [
            { id: "native-account", label: "Synthetic GroupMe account" },
            { id: "second-account", label: "Second synthetic account" },
          ],
          multiSelect,
        },
      })
      renderDialog(
        () => ({
          id: "account-app",
          name: "GroupMe",
          logoKey: "account-app",
          description: "",
          bot: null,
          botInstalls: 0,
          connected: false,
          needsAttention: false,
          comingSoon: false,
          connector: {
            id: "account-app",
            name: "GroupMe",
            authKind: "account",
            logoKey: "account-app",
            enabled: true,
            comingSoon: false,
            officialApi: true,
            description: "",
            setupSummary:
              "Connecting imports group messages into Ditto memories. Sending uses your existing account permission.",
            setupUrl: "",
          },
        }),
        vi.fn(),
        onConnect
      )
      expect(
        screen.getByText(/Connecting imports group messages/)
      ).toBeInTheDocument()
      expect(screen.queryByRole("textbox")).toBeNull()
      fireEvent.click(
        screen.getByRole("button", { name: "Connect", exact: true })
      )
      flush()
      await waitFor(() =>
        expect(onConnect).toHaveBeenCalledWith("account-app", { start: "1" })
      )
      await waitFor(() =>
        expect(
          screen.getByText("Synthetic GroupMe account")
        ).toBeInTheDocument()
      )
      const select = screen.getByRole(
        multiSelect ? "listbox" : "combobox"
      ) as HTMLSelectElement
      if (multiSelect) {
        for (const option of Array.from(select.options)) option.selected = true
        fireEvent.change(select)
        flush()
        expect(
          Array.from(select.selectedOptions, (option) => option.value)
        ).toEqual(["native-account", "second-account"])
      } else {
        fireEvent.change(select, { target: { value: "native-account" } })
        flush()
      }
      fireEvent.click(
        screen.getByRole("button", { name: "Connect", exact: true })
      )
      flush()
      await waitFor(() =>
        expect(onConnect).toHaveBeenLastCalledWith("account-app", {
          nativeConnectionID: multiSelect
            ? "native-account,second-account"
            : "native-account",
          _state: "opaque-state",
        })
      )
    }
  )
})

it.each([
  { options: undefined, multiSelect: false },
  { options: [], multiSelect: false },
  {
    options: [{ id: "second,account", label: "Unrepresentable choice" }],
    multiSelect: false,
  },
  {
    options: [{ id: "second,account", label: "Unrepresentable choice" }],
    multiSelect: true,
  },
])(
  "retries an empty account choice challenge without accepting arbitrary input: %s",
  async ({ options, multiSelect }) => {
    const onConnect = vi.fn().mockResolvedValue({
      kind: "challenge",
      challenge: {
        kind: "select",
        field: "nativeConnectionID",
        prompt: "Choose account",
        options,
        multiSelect,
        state: "opaque-state",
      },
    })
    renderDialog(
      () => ({
        ...makeApp(makeConnection({ provider: "account-app" })),
        connection: undefined,
        connected: false,
        connector: {
          id: "account-app",
          name: "GroupMe",
          authKind: "account",
          logoKey: "account-app",
          enabled: true,
          comingSoon: false,
          officialApi: true,
          description: "",
          setupSummary: "",
          setupUrl: "",
        },
      }),
      vi.fn(),
      onConnect
    )
    fireEvent.click(
      screen.getByRole("button", { name: "Connect", exact: true })
    )
    flush()
    await waitFor(() =>
      expect(screen.getByRole("alert")).toHaveTextContent(
        "Try connecting again"
      )
    )
    expect(screen.queryByRole("textbox")).toBeNull()
    expect(screen.queryByRole("combobox")).toBeNull()
    fireEvent.click(
      screen.getByRole("button", { name: "Connect", exact: true })
    )
    flush()
    await waitFor(() => expect(onConnect).toHaveBeenCalledTimes(2))
    expect(onConnect).toHaveBeenLastCalledWith("account-app", { start: "1" })
  }
)

describe("ChatAppDialog connection diagnostics", () => {
  it.each([
    ["telegram", "Telegram"],
    ["slack", "Slack"],
    ["whatsapp", "WhatsApp"],
  ])(
    "explains %s reauthorization even when lastError is empty",
    (provider, name) => {
      renderDialog(() =>
        makeApp(
          makeConnection({
            provider,
            name,
            status: "error",
            needsReconnect: true,
            lastError: "",
          })
        )
      )
      expect(screen.getByRole("alert")).toHaveTextContent(
        `Reconnect ${name} to resume updates. Your imported history is kept.`
      )
      if (provider !== "telegram") {
        expect(screen.queryByText(/Reconnect Telegram/)).toBeNull()
      }
    }
  )

  it("reauthorizes Telegram in place while keeping imported history", async () => {
    const revoked = makeConnection({
      status: "error",
      needsReconnect: true,
      lastError: "provider-internal-sentinel",
    })
    const [app, setApp] = createSignal<ChatApp | null>({
      ...makeApp(revoked),
      connector: {
        id: "telegram",
        name: "Telegram",
        authKind: "phone",
        logoKey: "telegram",
        description: "",
        enabled: true,
        comingSoon: false,
        officialApi: true,
        setupSummary: "",
        setupUrl: "",
      },
    })
    const onDisconnect = vi.fn()
    const onConnect = vi.fn().mockResolvedValue({
      kind: "challenge",
      challenge: {
        kind: "code",
        field: "code",
        prompt: "Enter the Telegram login code",
        state: "encrypted-state",
        options: [],
        multiSelect: false,
      },
    })
    render(() => (
      <ChatAppDialog
        app={app()}
        onRefresh={vi.fn()}
        onOpenChange={vi.fn()}
        onConnect={onConnect}
        onDisconnect={onDisconnect}
      />
    ))
    expect(screen.getByText("Reconnect required")).toBeVisible()
    expect(screen.getByRole("status")).toHaveTextContent("Paused")
    expect(screen.getByText("12")).toBeVisible()
    expect(screen.queryByText("provider-internal-sentinel")).toBeNull()
    fireEvent.click(screen.getByRole("button", { name: "Reconnect Telegram" }))
    flush()
    expect(screen.getByText("Phone number")).toBeVisible()
    const phone = screen.getByRole("textbox")
    fireEvent.input(phone, { target: { value: "+14165550123" } })
    flush()
    fireEvent.click(screen.getByRole("button", { name: "Connect" }))
    flush()
    await waitFor(() => expect(onConnect).toHaveBeenCalled())
    expect(onConnect.mock.calls[0][0]).toBe("telegram")
    expect(onConnect.mock.calls[0][1]).toEqual({ phone: "+14165550123" })
    expect(onDisconnect).not.toHaveBeenCalled()
    expect(screen.getByText("12")).toBeVisible()
    setApp({ ...app()!, connection: makeConnection(), needsAttention: false })
    flush()
    expect(screen.getByRole("status")).toHaveTextContent("Automatic")
    expect(
      screen.queryByRole("button", { name: "Reconnect Telegram" })
    ).toBeNull()
    expect(screen.queryByText("Phone number")).toBeNull()
  })

  const whatsAppConnector = {
    id: "whatsapp",
    name: "WhatsApp",
    authKind: "qr" as const,
    logoKey: "whatsapp",
    description: "",
    enabled: true,
    comingSoon: false,
    officialApi: false,
    risk: "high" as const,
    setupSummary: "",
    setupUrl: "",
    connectionBonus: 0,
  }
  const whatsAppConnection = (overrides: Partial<Connection> = {}) =>
    makeConnection({
      provider: "whatsapp",
      name: "WhatsApp",
      displayName: "WhatsApp",
      logoKey: "whatsapp",
      ...overrides,
    })

  // Covers the dialog's half: the revoked row offers a re-link that starts
  // pairing over the existing connection and never disconnects it. Pairing and
  // history retention themselves are the backend's reconnect path.
  it("offers a WhatsApp re-link that starts pairing without disconnecting", async () => {
    const [app, setApp] = createSignal<ChatApp | null>({
      ...makeApp(
        whatsAppConnection({
          status: "error",
          needsReconnect: true,
          lastError: "provider-internal-sentinel",
        })
      ),
      connector: whatsAppConnector,
    })
    const onDisconnect = vi.fn()
    // A failed start keeps the form open without drawing a QR in jsdom.
    const onConnect = vi.fn().mockResolvedValue({ kind: "error" })
    render(() => (
      <ChatAppDialog
        app={app()}
        onRefresh={vi.fn()}
        onOpenChange={vi.fn()}
        onConnect={onConnect}
        onDisconnect={onDisconnect}
      />
    ))
    expect(screen.getByText("Reconnect required")).toBeVisible()
    expect(screen.getByRole("alert")).toHaveTextContent(
      "Reconnect WhatsApp to resume updates. Your imported history is kept."
    )
    expect(screen.queryByText("provider-internal-sentinel")).toBeNull()
    expect(
      screen.queryByRole("button", { name: "Reconnect Telegram" })
    ).toBeNull()
    expect(screen.queryByRole("button", { name: "Connect" })).toBeNull()

    fireEvent.click(screen.getByRole("button", { name: "Reconnect WhatsApp" }))
    flush()
    expect(screen.getByText(/or ban your account/)).toBeVisible()
    expect(
      screen.queryByRole("button", { name: "Reconnect WhatsApp" })
    ).toBeNull()
    expect(screen.getByText("12")).toBeVisible()
    fireEvent.click(screen.getByRole("button", { name: "Connect" }))
    flush()
    await waitFor(() => expect(onConnect).toHaveBeenCalledTimes(1))
    expect(onConnect).toHaveBeenCalledWith("whatsapp", { start: "1" })
    expect(onDisconnect).not.toHaveBeenCalled()

    setApp({
      ...app()!,
      connection: whatsAppConnection(),
      needsAttention: false,
    })
    flush()
    expect(screen.getByRole("status")).toHaveTextContent("Automatic")
    expect(
      screen.queryByRole("button", { name: "Reconnect WhatsApp" })
    ).toBeNull()
    expect(screen.queryByRole("button", { name: "Connect" })).toBeNull()
  })

  it("closes the WhatsApp re-link form on cancel without disconnecting", () => {
    const onDisconnect = vi.fn()
    const onConnect = vi.fn()
    render(() => (
      <ChatAppDialog
        app={{
          ...makeApp(
            whatsAppConnection({ status: "error", needsReconnect: true })
          ),
          connector: whatsAppConnector,
        }}
        onRefresh={vi.fn()}
        onOpenChange={vi.fn()}
        onConnect={onConnect}
        onDisconnect={onDisconnect}
      />
    ))
    fireEvent.click(screen.getByRole("button", { name: "Reconnect WhatsApp" }))
    flush()
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }))
    flush()
    expect(screen.queryByRole("button", { name: "Connect" })).toBeNull()
    expect(
      screen.getByRole("button", { name: "Reconnect WhatsApp" })
    ).toBeVisible()
    expect(onConnect).not.toHaveBeenCalled()
    expect(onDisconnect).not.toHaveBeenCalled()
  })

  it("does not offer WhatsApp re-linking for a transient sync error", () => {
    renderDialog(() => ({
      ...makeApp(
        whatsAppConnection({ status: "error", needsReconnect: false })
      ),
      connector: whatsAppConnector,
    }))
    expect(screen.getByText("Needs attention")).toBeVisible()
    expect(
      screen.queryByRole("button", { name: "Reconnect WhatsApp" })
    ).toBeNull()
  })

  it("does not offer Telegram reauthorization for a transient sync error", () => {
    const app = makeApp(
      makeConnection({ status: "error", needsReconnect: false })
    )
    renderDialog(() => app)
    expect(screen.getByTestId("account-reach")).toBeInTheDocument()
    expect(screen.getByTestId("history-reach")).toHaveTextContent("Telegram")
    expect(screen.getByText("Needs attention")).toBeVisible()
    expect(
      screen.queryByRole("button", { name: "Reconnect Telegram" })
    ).toBeNull()
  })

  it("explains unavailable billing for an uninstalled paid bot", () => {
    render(() => (
      <ChatAppDialog
        app={{ ...makeApp(makeConnection()), bot: "slack", botInstalls: 0 }}
        paidPlanRequired
        billingError
        onOpenChange={vi.fn()}
        onRefresh={vi.fn()}
        onConnect={vi.fn()}
        onDisconnect={vi.fn()}
      />
    ))
    expect(
      screen.getAllByText("Could not check plan access. Please try again.")
        .length
    ).toBeGreaterThan(0)
    expect(
      screen.queryByText(/Using the Ditto bot in this app requires a paid plan/)
    ).toBeNull()
  })
  it.each([
    [
      "slack",
      "Talk to Ditto from inside the app. In direct messages it uses your memories, in channels the shared Spaces set for the workspace that you have access to. It answers only when you address it.",
    ],
    [
      "discord",
      "Talk to Ditto from inside the app. It answers from shared Spaces you have access to, and only when you address it.",
    ],
    [null, ""],
  ] as const)("describes the %s bot, and none without a bot", (bot, text) => {
    render(() => (
      <ChatAppDialog
        app={{ ...makeApp(makeConnection()), id: "app", name: "App", bot }}
        onOpenChange={vi.fn()}
        onRefresh={vi.fn()}
        onConnect={vi.fn()}
        onDisconnect={vi.fn()}
      />
    ))
    const heading = screen.getByRole("heading", { name: "/ditto in App" })
    expect(heading.nextElementSibling?.textContent).toBe(text)
  })

  it("offers Telegram bot setup separately from personal account diagnostics", () => {
    render(() => (
      <ChatAppDialog
        app={makeApp(makeConnection())}
        paidPlanRequired
        onClose={vi.fn()}
        onRefresh={vi.fn()}
        onConnect={vi.fn()}
      />
    ))
    expect(
      screen.getByRole("button", { name: "Set up or manage bots" })
    ).toBeTruthy()
    expect(
      screen.queryByText(/Using the Ditto bot in this app requires a paid plan/)
    ).toBeNull()
  })
  it("refreshes only while an open connection is visible and reacts in place", () => {
    vi.useFakeTimers()
    vi.setSystemTime(new Date("2026-09-01T12:00:00Z"))
    const [app, setApp] = createSignal<ChatApp | null>(
      makeApp(
        makeConnection({
          isCatchingUp: true,
          lastCheckedAt: new Date("2026-09-01T11:59:00Z"),
          lastSyncedAt: new Date("2026-09-01T11:55:00Z"),
        })
      )
    )
    const onRefresh = vi.fn()
    renderDialog(app, onRefresh)

    expect(onRefresh).toHaveBeenCalledTimes(1)
    expect(screen.getByRole("status")).toHaveTextContent("Catching up")
    expect(screen.getByRole("status")).toHaveAttribute("aria-live", "polite")
    expect(screen.getByText("Last import with messages")).toBeVisible()

    setApp(
      makeApp(
        makeConnection({
          isCatchingUp: false,
          lastCheckedAt: new Date("2026-09-01T12:00:00Z"),
          lastSyncedAt: new Date("2026-09-01T11:55:00Z"),
        })
      )
    )
    flush()
    expect(screen.getByRole("status")).toHaveTextContent("Automatic")

    vi.advanceTimersByTime(CONNECTION_DIAGNOSTICS_REFRESH_MS)
    expect(onRefresh).toHaveBeenCalledTimes(2)

    setApp(null)
    flush()
    vi.advanceTimersByTime(CONNECTION_DIAGNOSTICS_REFRESH_MS)
    expect(onRefresh).toHaveBeenCalledTimes(2)
  })

  it("pauses connection diagnostics refresh while hidden and catches up on visibilitychange", () => {
    vi.useFakeTimers()
    const [app] = createSignal<ChatApp | null>(makeApp(makeConnection()))
    const onRefresh = vi.fn()
    renderDialog(app, onRefresh)
    expect(onRefresh).toHaveBeenCalledTimes(1)

    try {
      Object.defineProperty(document, "visibilityState", {
        configurable: true,
        value: "hidden",
      })
      vi.advanceTimersByTime(CONNECTION_DIAGNOSTICS_REFRESH_MS * 4)
      expect(onRefresh).toHaveBeenCalledTimes(1)

      Object.defineProperty(document, "visibilityState", {
        configurable: true,
        value: "visible",
      })
      document.dispatchEvent(new Event("visibilitychange"))
      expect(onRefresh).toHaveBeenCalledTimes(2)
    } finally {
      Object.defineProperty(document, "visibilityState", {
        configurable: true,
        value: "visible",
      })
    }
  })

  it("renders older connection responses without invented timestamps", () => {
    const [app] = createSignal<ChatApp | null>(makeApp(makeConnection()))
    renderDialog(app)

    expect(screen.getByRole("status")).toHaveTextContent("Automatic")
    expect(screen.queryByText("Last update check")).toBeNull()
    expect(screen.queryByText("Last import with messages")).toBeNull()
    expect(screen.getByText("Messages imported")).toBeVisible()
    expect(screen.getByText("12")).toBeVisible()
  })

  it("keeps the shell and diagnostic status consistent while pending", () => {
    const pending = makeApp(makeConnection({ status: "pending" }))
    const [app] = createSignal<ChatApp | null>(pending)
    renderDialog(app)

    expect(chatAppStatus(pending)).toBe("pending")
    expect(screen.getByRole("dialog")).toHaveAttribute("data-status", "pending")
    expect(screen.getByText("Connecting")).toBeVisible()
  })
})

describe("ChatAppDialog connection flow", () => {
  it("explains Slack's read and write permissions before connecting", () => {
    const app: ChatApp = {
      id: "slack",
      name: "Slack",
      logoKey: "slack",
      description: "",
      connector: {
        id: "slack",
        name: "Slack",
        authKind: "oauth",
        logoKey: "slack",
        description: "",
        enabled: true,
        comingSoon: false,
        officialApi: true,
        setupSummary: "",
        setupUrl: "",
      },
      bot: null,
      botInstalls: 0,
      connected: false,
      needsAttention: false,
      comingSoon: false,
    }
    renderDialog(() => app)

    expect(
      screen.getByText(/Ditto can read your Slack conversations and files/)
    ).toHaveTextContent(
      "send messages and upload files as you, and manage conversations"
    )
    expect(screen.queryByText(/authorize read-only access/)).toBeNull()
  })

  it.each([
    ["whatsapp", "WhatsApp"],
    ["googlemessages", "Google Messages"],
  ])("starts %s pairing with one Connect press", async (id, name) => {
    const app: ChatApp = {
      id,
      name,
      logoKey: id,
      description: "",
      connector: {
        id,
        name,
        authKind: "qr",
        logoKey: id,
        description: "",
        enabled: true,
        comingSoon: false,
        officialApi: false,
        setupSummary: "",
        setupUrl: "",
      },
      bot: null,
      botInstalls: 0,
      connected: false,
      needsAttention: false,
      comingSoon: false,
    }
    const onConnect = vi.fn().mockResolvedValue({ kind: "error" })
    const [openApp] = createSignal<ChatApp | null>(app)
    renderDialog(openApp, vi.fn(), onConnect)

    fireEvent.click(screen.getByRole("button", { name: "Connect" }))
    flush()

    await waitFor(() => expect(onConnect).toHaveBeenCalledTimes(1))
    expect(onConnect).toHaveBeenCalledWith(id, { start: "1" })
  })

  it("defaults Google Messages to native Sign in with Google on Ditto Desktop and shows the pairing emoji", async () => {
    const signIn = vi.fn().mockResolvedValue({
      ok: true,
      cookies: {
        SID: "sid",
        HSID: "hsid",
        SSID: "ssid",
        APISID: "apisid",
        SAPISID: "sapisid",
        OSID: "osid",
      },
    })
    const cancelSignIn = vi.fn().mockResolvedValue({ ok: true })
    const previousDesktop = window.dittoDesktop
    window.dittoDesktop = {
      platform: "electron",
      googleMessages: { signIn, cancelSignIn },
      clearAuthSession: vi.fn(),
      openExternal: vi.fn(),
      persistWindowStateForSmoke: vi.fn(),
      onCommand: vi.fn(() => () => {}),
    }

    try {
      const app: ChatApp = {
        id: "googlemessages",
        name: "Google Messages",
        logoKey: "googlemessages",
        description: "",
        connector: {
          id: "googlemessages",
          name: "Google Messages",
          authKind: "qr",
          authMethods: ["qr", "cookies"],
          logoKey: "googlemessages",
          description: "",
          enabled: true,
          comingSoon: false,
          officialApi: false,
          setupSummary: "",
          setupUrl: "",
        },
        bot: null,
        botInstalls: 0,
        connected: false,
        needsAttention: false,
        comingSoon: false,
      }
      const onConnect = vi.fn().mockResolvedValue({
        kind: "challenge",
        challenge: {
          field: "poll",
          kind: "emoji",
          prompt: "🐱",
          state: "enc-emoji-state",
        },
      })
      const [openApp] = createSignal<ChatApp | null>(app)
      renderDialog(openApp, vi.fn(), onConnect)

      const signInButton = screen.getByRole("button", {
        name: /Sign in with Google/i,
      })
      expect(signInButton).toBeVisible()
      expect(
        screen.getByRole("button", { name: /Use a QR code instead/i })
      ).toBeVisible()

      fireEvent.click(signInButton)
      flush()

      await waitFor(() => expect(signIn).toHaveBeenCalledTimes(1))
      await waitFor(() => expect(onConnect).toHaveBeenCalledTimes(1))
      expect(onConnect).toHaveBeenCalledWith("googlemessages", {
        method: "google",
        cookies: JSON.stringify({
          SID: "sid",
          HSID: "hsid",
          SSID: "ssid",
          APISID: "apisid",
          SAPISID: "sapisid",
          OSID: "osid",
        }),
      })
      expect(
        await screen.findByRole("img", { name: "Pairing emoji 🐱" })
      ).toBeVisible()
    } finally {
      window.dittoDesktop = previousDesktop
    }
  })

  it("cancels an in-progress Desktop Google Messages sign-in when Cancel is clicked", async () => {
    let resolveSignIn!: (value: { ok: false; code: "closed" }) => void
    const signIn = vi.fn(
      () =>
        new Promise<{ ok: false; code: "closed" }>((resolve) => {
          resolveSignIn = resolve
        })
    )
    const cancelSignIn = vi.fn().mockResolvedValue({ ok: true })
    const previousDesktop = window.dittoDesktop
    window.dittoDesktop = {
      platform: "electron",
      googleMessages: { signIn, cancelSignIn },
      clearAuthSession: vi.fn(),
      openExternal: vi.fn(),
      persistWindowStateForSmoke: vi.fn(),
      onCommand: vi.fn(() => () => {}),
    }

    try {
      const app: ChatApp = {
        id: "googlemessages",
        name: "Google Messages",
        logoKey: "googlemessages",
        description: "",
        connector: {
          id: "googlemessages",
          name: "Google Messages",
          authKind: "qr",
          authMethods: ["qr", "cookies"],
          logoKey: "googlemessages",
          description: "",
          enabled: true,
          comingSoon: false,
          officialApi: false,
          setupSummary: "",
          setupUrl: "",
        },
        bot: null,
        botInstalls: 0,
        connected: false,
        needsAttention: false,
        comingSoon: false,
      }
      const onConnect = vi.fn()
      const [openApp] = createSignal<ChatApp | null>(app)
      renderDialog(openApp, vi.fn(), onConnect)

      fireEvent.click(
        screen.getByRole("button", { name: /Sign in with Google/i })
      )
      flush()

      expect(
        await screen.findByText(/Sign in to Google in the window/i)
      ).toBeVisible()
      fireEvent.click(screen.getByRole("button", { name: "Cancel" }))
      flush()
      expect(cancelSignIn).toHaveBeenCalledTimes(1)
      resolveSignIn({ ok: false, code: "closed" })
      expect(onConnect).not.toHaveBeenCalled()
    } finally {
      window.dittoDesktop = previousDesktop
    }
  })

  it("allows falling back to QR on Desktop and switching back to Sign in with Google", () => {
    const previousDesktop = window.dittoDesktop
    window.dittoDesktop = {
      platform: "electron",
      googleMessages: {
        signIn: vi.fn(),
        cancelSignIn: vi.fn(),
      },
      clearAuthSession: vi.fn(),
      openExternal: vi.fn(),
      persistWindowStateForSmoke: vi.fn(),
      onCommand: vi.fn(() => () => {}),
    }

    try {
      const app: ChatApp = {
        id: "googlemessages",
        name: "Google Messages",
        logoKey: "googlemessages",
        description: "",
        connector: {
          id: "googlemessages",
          name: "Google Messages",
          authKind: "qr",
          authMethods: ["qr", "cookies"],
          logoKey: "googlemessages",
          description: "",
          enabled: true,
          comingSoon: false,
          officialApi: false,
          setupSummary: "",
          setupUrl: "",
        },
        bot: null,
        botInstalls: 0,
        connected: false,
        needsAttention: false,
        comingSoon: false,
      }
      const [openApp] = createSignal<ChatApp | null>(app)
      renderDialog(openApp, vi.fn(), vi.fn())

      fireEvent.click(
        screen.getByRole("button", { name: /Use a QR code instead/i })
      )
      flush()
      expect(screen.getByRole("button", { name: "Connect" })).toBeVisible()
      expect(
        screen.getByRole("button", { name: /Sign in with Google instead/i })
      ).toBeVisible()

      fireEvent.click(
        screen.getByRole("button", { name: /Sign in with Google instead/i })
      )
      flush()
      expect(
        screen.getByRole("button", { name: /Sign in with Google/i })
      ).toBeVisible()
    } finally {
      window.dittoDesktop = previousDesktop
    }
  })

  it("offers a Ditto Desktop handoff link when switching to Google Account sign-in on web", () => {
    const app: ChatApp = {
      id: "googlemessages",
      name: "Google Messages",
      logoKey: "googlemessages",
      description: "",
      connector: {
        id: "googlemessages",
        name: "Google Messages",
        authKind: "qr",
        authMethods: ["qr", "cookies"],
        logoKey: "googlemessages",
        description: "",
        enabled: true,
        comingSoon: false,
        officialApi: false,
        setupSummary: "",
        setupUrl: "",
      },
      bot: null,
      botInstalls: 0,
      connected: false,
      needsAttention: false,
      comingSoon: false,
    }
    const [openApp] = createSignal<ChatApp | null>(app)
    renderDialog(openApp, vi.fn(), vi.fn())

    fireEvent.click(
      screen.getByRole("button", {
        name: /Use Google Account sign-in instead/i,
      })
    )
    flush()
    expect(
      screen.getByRole("link", { name: /Get Ditto Desktop/i })
    ).toHaveAttribute("href", "https://heyditto.ai/downloads")
    expect(screen.queryByRole("button", { name: "Connect" })).toBeNull()
  })

  it("reports a backend connect rejection separately from a sign-in window failure", async () => {
    const signIn = vi.fn().mockResolvedValue({
      ok: true,
      cookies: {
        SID: "sid",
        HSID: "hsid",
        SSID: "ssid",
        APISID: "apisid",
        SAPISID: "sapisid",
        OSID: "osid",
      },
    })
    const previousDesktop = window.dittoDesktop
    window.dittoDesktop = {
      platform: "electron",
      googleMessages: {
        signIn,
        cancelSignIn: vi.fn().mockResolvedValue({ ok: true }),
      },
      clearAuthSession: vi.fn(),
      openExternal: vi.fn(),
      persistWindowStateForSmoke: vi.fn(),
      onCommand: vi.fn(() => () => {}),
    }

    try {
      const app: ChatApp = {
        id: "googlemessages",
        name: "Google Messages",
        logoKey: "googlemessages",
        description: "",
        connector: {
          id: "googlemessages",
          name: "Google Messages",
          authKind: "qr",
          authMethods: ["qr", "cookies"],
          logoKey: "googlemessages",
          description: "",
          enabled: true,
          comingSoon: false,
          officialApi: false,
          setupSummary: "",
          setupUrl: "",
        },
        bot: null,
        botInstalls: 0,
        connected: false,
        needsAttention: false,
        comingSoon: false,
      }
      const onConnect = vi.fn().mockRejectedValue(new Error("network down"))
      const [openApp] = createSignal<ChatApp | null>(app)
      renderDialog(openApp, vi.fn(), onConnect)

      fireEvent.click(
        screen.getByRole("button", { name: /Sign in with Google/i })
      )
      flush()

      expect(
        await screen.findByText(/Couldn't start Google Messages pairing/i)
      ).toBeVisible()
      expect(
        screen.queryByText(/Couldn't open the Google sign-in window/i)
      ).toBeNull()
    } finally {
      window.dittoDesktop = previousDesktop
    }
  })

  it("reports a resolved error step from Google Messages connect", async () => {
    const signIn = vi.fn().mockResolvedValue({
      ok: true,
      cookies: {
        SID: "sid",
        HSID: "hsid",
        SSID: "ssid",
        APISID: "apisid",
        SAPISID: "sapisid",
        OSID: "osid",
      },
    })
    const previousDesktop = window.dittoDesktop
    window.dittoDesktop = {
      platform: "electron",
      googleMessages: {
        signIn,
        cancelSignIn: vi.fn().mockResolvedValue({ ok: true }),
      },
      clearAuthSession: vi.fn(),
      openExternal: vi.fn(),
      persistWindowStateForSmoke: vi.fn(),
      onCommand: vi.fn(() => () => {}),
    }

    try {
      const app: ChatApp = {
        id: "googlemessages",
        name: "Google Messages",
        logoKey: "googlemessages",
        description: "",
        connector: {
          id: "googlemessages",
          name: "Google Messages",
          authKind: "qr",
          authMethods: ["qr", "cookies"],
          logoKey: "googlemessages",
          description: "",
          enabled: true,
          comingSoon: false,
          officialApi: false,
          setupSummary: "",
          setupUrl: "",
        },
        bot: null,
        botInstalls: 0,
        connected: false,
        needsAttention: false,
        comingSoon: false,
      }
      const onConnect = vi.fn().mockResolvedValue({
        kind: "error",
        error: new Error("bridge unavailable"),
      })
      const [openApp] = createSignal<ChatApp | null>(app)
      renderDialog(openApp, vi.fn(), onConnect)

      fireEvent.click(
        screen.getByRole("button", { name: /Sign in with Google/i })
      )
      flush()

      expect(
        await screen.findByText(/Couldn't start Google Messages pairing/i)
      ).toBeVisible()
      expect(
        screen.queryByText(/Couldn't open the Google sign-in window/i)
      ).toBeNull()
    } finally {
      window.dittoDesktop = previousDesktop
    }
  })

  it("keeps pairing failure feedback visible when a QR restart resolves with an error", async () => {
    vi.useFakeTimers()
    try {
      const app: ChatApp = {
        id: "googlemessages",
        name: "Google Messages",
        logoKey: "googlemessages",
        description: "",
        connector: {
          id: "googlemessages",
          name: "Google Messages",
          authKind: "qr",
          authMethods: ["qr", "cookies"],
          logoKey: "googlemessages",
          description: "",
          enabled: true,
          comingSoon: false,
          officialApi: false,
          setupSummary: "",
          setupUrl: "",
        },
        bot: null,
        botInstalls: 0,
        connected: false,
        needsAttention: false,
        comingSoon: false,
      }
      const onConnect = vi
        .fn()
        .mockResolvedValueOnce({
          kind: "challenge",
          challenge: {
            field: "poll",
            kind: "qr",
            prompt: "qr-payload-1",
            state: "enc-qr-state",
          },
        })
        .mockResolvedValueOnce({
          kind: "error",
          error: new Error("pairing expired"),
        })
        .mockResolvedValueOnce({
          kind: "error",
          error: new Error("bridge unavailable"),
        })
      const [openApp] = createSignal<ChatApp | null>(app)
      renderDialog(openApp, vi.fn(), onConnect)

      fireEvent.click(screen.getByRole("button", { name: "Connect" }))
      await Promise.resolve()
      await Promise.resolve()
      flush()

      await vi.advanceTimersByTimeAsync(1800)
      flush()
      expect(screen.getByText(/Pairing check failed/i)).toBeVisible()
      const retryButton = screen.getByRole("button", { name: /Try again/i })
      expect(retryButton).toBeVisible()

      fireEvent.click(retryButton)
      await Promise.resolve()
      await Promise.resolve()
      flush()

      expect(onConnect).toHaveBeenLastCalledWith("googlemessages", {
        start: "1",
      })
      expect(screen.getByText(/Pairing check failed/i)).toBeVisible()
      const retryAgain = screen.getByRole("button", { name: /Try again/i })
      expect(retryAgain).toBeVisible()

      onConnect.mockResolvedValueOnce({
        kind: "challenge",
        challenge: {
          field: "poll",
          kind: "qr",
          prompt: "qr-payload-2",
          state: "enc-qr-state-2",
        },
      })
      fireEvent.click(retryAgain)
      await Promise.resolve()
      await Promise.resolve()
      flush()

      expect(onConnect).toHaveBeenLastCalledWith("googlemessages", {
        start: "1",
      })
    } finally {
      vi.useRealTimers()
    }
  })
})

describe("pending connection billing access", () => {
  it("does not expose a new pairing form or an upgrade denial before billing resolves", () => {
    const [checking, setChecking] = createSignal(true)
    const [restricted, setRestricted] = createSignal(true)
    const onConnect = vi.fn()
    const app: ChatApp = {
      id: "whatsapp",
      name: "WhatsApp",
      logoKey: "whatsapp",
      description: "",
      connector: {
        id: "whatsapp",
        name: "WhatsApp",
        authKind: "qr",
        logoKey: "whatsapp",
        description: "",
        enabled: true,
        comingSoon: false,
        officialApi: false,
        setupSummary: "",
        setupUrl: "",
      },
      bot: null,
      botInstalls: 0,
      connected: false,
      needsAttention: false,
      comingSoon: false,
    }
    render(() => (
      <ChatAppDialog
        app={app}
        billingChecking={checking()}
        paidPlanRequired={restricted()}
        onRefresh={vi.fn()}
        onOpenChange={vi.fn()}
        onConnect={onConnect}
        onDisconnect={vi.fn()}
      />
    ))
    expect(screen.getByText("Checking plan access…")).toBeVisible()
    expect(screen.queryByRole("button", { name: "Connect" })).toBeNull()
    expect(
      screen.queryByText(/This connection is unavailable for this account/)
    ).toBeNull()
    expect(onConnect).not.toHaveBeenCalled()
    setRestricted(false)
    flush()
    setChecking(false)
    flush()
    expect(screen.getByRole("button", { name: "Connect" })).toBeVisible()
    setRestricted(true)
    flush()
    expect(screen.queryByRole("button", { name: "Connect" })).toBeNull()
    expect(
      screen.getByText(/This connection is unavailable for this account/)
    ).toBeVisible()
    expect(onConnect).not.toHaveBeenCalled()
  })
  it("offers retry after a billing error while keeping connections blocked", () => {
    const [failed, setFailed] = createSignal(true)
    const [restricted, setRestricted] = createSignal(true)
    const onConnect = vi.fn()
    const retry = vi.fn(() => {
      setFailed(false)
      flush()
      setRestricted(false)
      flush()
    })
    render(() => (
      <ChatAppDialog
        app={{
          ...makeApp(makeConnection()),
          connection: undefined,
          connected: false,
          connector: {
            id: "telegram",
            name: "Telegram",
            authKind: "qr",
            logoKey: "telegram",
            description: "",
            enabled: true,
            comingSoon: false,
            officialApi: false,
            setupSummary: "",
            setupUrl: "",
          },
        }}
        billingError={failed()}
        paidPlanRequired={restricted()}
        onRetryBilling={retry}
        onRefresh={vi.fn()}
        onOpenChange={vi.fn()}
        onConnect={onConnect}
        onDisconnect={vi.fn()}
      />
    ))
    expect(screen.getByRole("alert")).toHaveTextContent(
      "Could not check plan access"
    )
    expect(screen.queryByText("Checking plan access…")).toBeNull()
    expect(
      screen.queryByText(/This connection is unavailable for this account/)
    ).toBeNull()
    expect(screen.queryByRole("button", { name: "Connect" })).toBeNull()
    fireEvent.click(screen.getByRole("button", { name: "Retry plan access" }))
    flush()
    expect(retry).toHaveBeenCalledOnce()
    expect(screen.getByRole("button", { name: "Connect" })).toBeVisible()
    expect(onConnect).not.toHaveBeenCalled()
  })
  it("keeps checking separate from a paid-plan denial and guards reconnect until access resolves", () => {
    const [checking, setChecking] = createSignal(true)
    const [restricted, setRestricted] = createSignal(false)
    const onConnect = vi.fn().mockResolvedValue({ kind: "error" })
    render(() => (
      <ChatAppDialog
        app={makeApp(makeConnection({ provider: "slack", name: "Slack" }))}
        billingChecking={checking()}
        paidPlanRequired={restricted()}
        onRefresh={vi.fn()}
        onOpenChange={vi.fn()}
        onConnect={onConnect}
        onDisconnect={vi.fn()}
      />
    ))
    expect(screen.getByText("Checking plan access…")).toBeVisible()
    expect(
      screen.queryByText(/This connection is unavailable for this account/)
    ).toBeNull()
    expect(screen.queryByRole("button", { name: "Reconnect Slack" })).toBeNull()
    expect(onConnect).not.toHaveBeenCalled()
    setChecking(false)
    flush()
    expect(
      screen.getByRole("button", { name: "Reconnect Slack" })
    ).toBeVisible()
    setRestricted(true)
    flush()
    expect(screen.queryByRole("button", { name: "Reconnect Slack" })).toBeNull()
    expect(
      screen.getByText(/This connection is unavailable for this account/)
    ).toBeVisible()
    expect(onConnect).not.toHaveBeenCalled()
  })
})

describe("Slack reconnect", () => {
  it("keeps existing diagnostics and disconnect available without offering an unentitled reconnect", () => {
    const onConnect = vi.fn()
    render(() => (
      <ChatAppDialog
        app={makeApp(makeConnection({ provider: "slack", name: "Slack" }))}
        paidPlanRequired
        onRefresh={vi.fn()}
        onOpenChange={vi.fn()}
        onConnect={onConnect}
        onDisconnect={vi.fn()}
      />
    ))
    expect(screen.getByText("Messages imported")).toBeVisible()
    expect(screen.getByRole("button", { name: "Disconnect" })).toBeVisible()
    expect(screen.queryByRole("button", { name: "Reconnect Slack" })).toBeNull()
    expect(onConnect).not.toHaveBeenCalled()
  })
  it("asks to disconnect over the open drawer, not behind it", () => {
    const conn = makeConnection({ provider: "slack", name: "Slack" })
    const disconnectFrom = (active: boolean | undefined) => {
      const onDisconnect = vi.fn()
      const dialog = () => (
        <ChatAppDialog
          app={makeApp(conn)}
          onRefresh={vi.fn()}
          onOpenChange={vi.fn()}
          onConnect={vi.fn()}
          onDisconnect={onDisconnect}
        />
      )
      const { unmount } = render(() =>
        active === undefined ? (
          dialog()
        ) : (
          <DrawerDialogContext
            value={{ requestedOpen: () => true, active: () => active }}
          >
            {dialog()}
          </DrawerDialogContext>
        )
      )
      fireEvent.click(screen.getByRole("button", { name: "Disconnect" }))
      unmount()
      return onDisconnect.mock.calls[0]
    }
    // The confirmation hook lives outside this drawer; without the drawer's
    // priority its question waited until the drawer was closed.
    expect(disconnectFrom(true)).toEqual([
      expect.objectContaining({ id: conn.id }),
      { drawerPriority: true },
    ])
    expect(disconnectFrom(false)?.[1]).toEqual({ drawerPriority: false })
    expect(disconnectFrom(undefined)?.[1]).toEqual({ drawerPriority: false })
  })
  it("starts OAuth without removing the existing connection and prevents duplicate requests", async () => {
    let finish!: (value: { kind: "error" }) => void
    const onConnect = vi.fn(
      () =>
        new Promise<{ kind: "error" }>((resolve) => {
          finish = resolve
        })
    )
    const app = makeApp(makeConnection({ provider: "slack", name: "Slack" }))
    renderDialog(() => app, vi.fn(), onConnect)
    const button = screen.getByRole("button", { name: "Reconnect Slack" })
    fireEvent.click(button)
    flush()
    expect(button).toBeDisabled()
    expect(onConnect).toHaveBeenCalledWith(
      "slack",
      { redirectUri: expect.stringContaining("slack") },
      expect.any(AbortSignal)
    )
    expect(screen.getByText("Messages imported")).toBeVisible()
    expect(screen.getByRole("button", { name: "Disconnect" })).toBeVisible()
    finish({ kind: "error" })
    await waitFor(() => expect(button).not.toBeDisabled())
    expect(screen.getByText("Messages imported")).toBeVisible()
  })
  it("does not show Slack reconnect on other providers", () => {
    renderDialog(() => makeApp(makeConnection()))
    expect(screen.queryByRole("button", { name: "Reconnect Slack" })).toBeNull()
  })
  it("aborts a pending reconnect when the dialog unmounts", () => {
    const onConnect = vi.fn(() => new Promise<never>(() => {}))
    const result = renderDialog(
      () => makeApp(makeConnection({ provider: "slack", name: "Slack" })),
      vi.fn(),
      onConnect
    )
    fireEvent.click(screen.getByRole("button", { name: "Reconnect Slack" }))
    flush()
    const signal = onConnect.mock.calls[0][2] as AbortSignal
    result.unmount()
    expect(signal.aborted).toBe(true)
  })
})

describe("ChatAppDialog chat app bonus offer (DITTO-1070)", () => {
  const unconnected = (connectionBonus: number): ChatApp => ({
    id: "telegram",
    name: "Telegram",
    logoKey: "telegram",
    description: "",
    connector: {
      id: "telegram",
      name: "Telegram",
      authKind: "phone",
      logoKey: "telegram",
      description: "",
      enabled: true,
      comingSoon: false,
      officialApi: false,
      setupSummary: "",
      setupUrl: "",
      connectionBonus,
    },
    bot: null,
    botInstalls: 0,
    connected: false,
    needsAttention: false,
    comingSoon: false,
  })

  it("offers the bonus before the first connection", () => {
    renderDialog(() => unconnected(1_000_000_000))
    expect(screen.getByTestId("chat-app-connection-bonus").textContent).toBe(
      "Earn $1.00 free credits when you connect Telegram for the first time."
    )
  })

  it("offers nothing once the bonus cannot be earned", () => {
    renderDialog(() => unconnected(0))
    expect(screen.queryByTestId("chat-app-connection-bonus")).toBeNull()
  })

  it("offers nothing on a connected app or behind the paid-plan gate", () => {
    renderDialog(() => ({
      ...unconnected(1_000_000_000),
      connection: makeConnection(),
      connected: true,
    }))
    expect(screen.queryByTestId("chat-app-connection-bonus")).toBeNull()
    cleanup()
    render(() => (
      <ChatAppDialog
        app={unconnected(1_000_000_000)}
        paidPlanRequired
        onRefresh={vi.fn()}
        onOpenChange={vi.fn()}
        onConnect={vi.fn()}
        onDisconnect={vi.fn()}
      />
    ))
    expect(screen.queryByTestId("chat-app-connection-bonus")).toBeNull()
  })
})

vi.mock("@/components/apps/GroupMeAccountDialog", () => ({
  default: (props: { historyActive?: boolean }) => (
    <section role="dialog" aria-label="Unified GroupMe">
      <button>Connect GroupMe</button>
      <span>{props.historyActive ? "Sync active" : "Sync inactive"}</span>
    </section>
  ),
}))
it("opens GroupMe directly in its unified account flow", () => {
  renderDialog(() => ({
    id: "groupme",
    name: "GroupMe",
    logoKey: "groupme",
    description: "",
    bot: null,
    botInstalls: 0,
    connected: false,
    needsAttention: false,
    comingSoon: false,
  }))
  expect(screen.getAllByRole("dialog")).toHaveLength(1)
  expect(screen.getByRole("button", { name: "Connect GroupMe" })).toBeVisible()
  expect(screen.queryByText("Chat history")).toBeNull()
})

it.each([
  ["active", false, true],
  ["active", true, false],
  ["pending", false, false],
  ["error", false, false],
  ["disconnected", false, false],
] as const)(
  "reports GroupMe history status %s with reconnect %s accurately",
  (status, needsReconnect, active) => {
    renderDialog(() => ({
      id: "groupme",
      name: "GroupMe",
      logoKey: "groupme",
      description: "",
      bot: null,
      botInstalls: 0,
      connected: true,
      needsAttention: false,
      comingSoon: false,
      connection: {
        id: "synthetic",
        provider: "groupme",
        status,
        needsReconnect,
      },
    }))
    expect(
      screen.getByText(active ? "Sync active" : "Sync inactive")
    ).toBeVisible()
  }
)
