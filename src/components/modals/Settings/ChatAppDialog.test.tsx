import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@solidjs/testing-library"
import { createSignal, type JSX } from "solid-js"
import { afterEach, describe, expect, it, vi } from "vitest"
import type { Connection } from "@/api/connectors"
import {
  type ChatApp,
  ChatAppDialog,
  chatAppStatus,
  CONNECTION_DIAGNOSTICS_REFRESH_MS,
} from "./ChatAppDialog"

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
  SettingsAppSection: (props: {
    children: JSX.Element
    title: JSX.Element
  }) => (
    <section>
      <h2>{props.title}</h2>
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
  vi.restoreAllMocks()
})

describe("ChatAppDialog connection diagnostics", () => {
  it("keeps plan navigation guidance when onboarding has no plans callback", () => {
    render(() => (
      <ChatAppDialog
        app={makeApp(makeConnection())}
        paidPlanRequired
        onRefresh={vi.fn()}
        onOpenChange={vi.fn()}
        onConnect={vi.fn()}
        onDisconnect={vi.fn()}
      />
    ))
    expect(
      screen.getByText(/After setup, choose a plan in Settings › Plans & usage/)
    ).toBeVisible()
  })
  it("offers plans and a fresh entitlement check without connecting automatically", () => {
    const [restricted, setRestricted] = createSignal(true)
    const plans = vi.fn()
    const retry = vi.fn()
    const connect = vi.fn()
    render(() => (
      <ChatAppDialog
        app={makeApp(makeConnection())}
        paidPlanRequired={restricted()}
        onRetryBilling={retry}
        onViewPlans={plans}
        onRefresh={vi.fn()}
        onOpenChange={vi.fn()}
        onConnect={connect}
        onDisconnect={vi.fn()}
      />
    ))
    expect(retry).toHaveBeenCalledOnce()
    fireEvent.click(screen.getByRole("button", { name: "View plans" }))
    expect(plans).toHaveBeenCalledOnce()
    fireEvent.click(screen.getByRole("button", { name: "Refresh plan access" }))
    expect(retry).toHaveBeenCalledTimes(2)
    setRestricted(false)
    expect(screen.queryByRole("button", { name: "View plans" })).toBeNull()
    expect(
      screen.queryByText(/Chat connections require a paid plan/)
    ).toBeNull()
    expect(connect).not.toHaveBeenCalled()
  })
  it.each(["paid", "closed", "timeout"])(
    "bounds automatic entitlement checks and stops when %s",
    async (stop) => {
      vi.useFakeTimers()
      const [app, setApp] = createSignal<ChatApp | null>(
        makeApp(makeConnection())
      )
      const [restricted, setRestricted] = createSignal(true)
      const retry = vi.fn()
      render(() => (
        <ChatAppDialog
          app={app()}
          paidPlanRequired={restricted()}
          onRetryBilling={retry}
          onRefresh={vi.fn()}
          onOpenChange={vi.fn()}
          onConnect={vi.fn()}
          onDisconnect={vi.fn()}
        />
      ))
      expect(retry).toHaveBeenCalledOnce()
      await vi.advanceTimersByTimeAsync(5_000)
      expect(retry).toHaveBeenCalledTimes(2)
      if (stop === "paid") setRestricted(false)
      if (stop === "closed") setApp(null)
      if (stop === "timeout") await vi.advanceTimersByTimeAsync(60_000)
      const count = retry.mock.calls.length
      await vi.advanceTimersByTimeAsync(120_000)
      expect(retry).toHaveBeenCalledTimes(count)
    }
  )
  it("does not poll plan access while the app is in the background", async () => {
    vi.useFakeTimers()
    const visibility = vi
      .spyOn(document, "visibilityState", "get")
      .mockReturnValue("hidden")
    const retry = vi.fn()
    render(() => (
      <ChatAppDialog
        app={makeApp(makeConnection())}
        paidPlanRequired
        onRetryBilling={retry}
        onRefresh={vi.fn()}
        onOpenChange={vi.fn()}
        onConnect={vi.fn()}
        onDisconnect={vi.fn()}
      />
    ))
    await vi.advanceTimersByTimeAsync(10_000)
    expect(retry).not.toHaveBeenCalled()
    visibility.mockReturnValue("visible")
    await vi.advanceTimersByTimeAsync(5_000)
    expect(retry).toHaveBeenCalledOnce()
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
  it("does not upsell a paid bot for an app that has no bot", () => {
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
      screen.getByText(/Ditto doesn't have a bot for this app yet/)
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
    expect(screen.getByRole("status")).toHaveTextContent("Automatic")

    vi.advanceTimersByTime(CONNECTION_DIAGNOSTICS_REFRESH_MS)
    expect(onRefresh).toHaveBeenCalledTimes(2)

    setApp(null)
    vi.advanceTimersByTime(CONNECTION_DIAGNOSTICS_REFRESH_MS)
    expect(onRefresh).toHaveBeenCalledTimes(2)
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

    await waitFor(() => expect(onConnect).toHaveBeenCalledTimes(1))
    expect(onConnect).toHaveBeenCalledWith(id, { start: "1" })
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
      screen.queryByText(/Chat connections require a paid plan/)
    ).toBeNull()
    expect(onConnect).not.toHaveBeenCalled()
    setRestricted(false)
    setChecking(false)
    expect(screen.getByRole("button", { name: "Connect" })).toBeVisible()
    setRestricted(true)
    expect(screen.queryByRole("button", { name: "Connect" })).toBeNull()
    expect(
      screen.getByText(/Chat connections require a paid plan/)
    ).toBeVisible()
    expect(onConnect).not.toHaveBeenCalled()
  })
  it("offers retry after a billing error while keeping connections blocked", () => {
    const [failed, setFailed] = createSignal(true)
    const [restricted, setRestricted] = createSignal(true)
    const onConnect = vi.fn()
    const retry = vi.fn(() => {
      setFailed(false)
      setRestricted(false)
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
      screen.queryByText(/Chat connections require a paid plan/)
    ).toBeNull()
    expect(screen.queryByRole("button", { name: "Connect" })).toBeNull()
    fireEvent.click(screen.getByRole("button", { name: "Retry plan access" }))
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
      screen.queryByText(/Chat connections require a paid plan/)
    ).toBeNull()
    expect(screen.queryByRole("button", { name: "Reconnect Slack" })).toBeNull()
    expect(onConnect).not.toHaveBeenCalled()
    setChecking(false)
    expect(
      screen.getByRole("button", { name: "Reconnect Slack" })
    ).toBeVisible()
    setRestricted(true)
    expect(screen.queryByRole("button", { name: "Reconnect Slack" })).toBeNull()
    expect(
      screen.getByText(/Chat connections require a paid plan/)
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
      "Earn 1B free credits when you connect Telegram for the first time."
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
