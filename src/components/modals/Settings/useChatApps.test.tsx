import { flush } from "solid-js"
/// <reference lib="dom" />
import { fireEvent, render, screen, waitFor } from "@solidjs/testing-library"
import { Capacitor } from "@capacitor/core"
import { InAppBrowser } from "@capacitor/inappbrowser"
import { Errored, Show } from "solid-js"
import { beforeEach, describe, expect, it, vi } from "vitest"
import { useChatApps } from "./useChatApps"
import type { BillingResources } from "@/api/billingResources"
import { resourcesFixture } from "./resourceBilling.test.fixtures"
import { toast } from "@/lib/toast"
import { DittoBackendError } from "@/types/errors"
import {
  connectorOAuthRedirectUri,
  takePendingConnectorOAuth,
} from "@/lib/connectorOAuth"

const mocks = vi.hoisted(() => ({
  uid: "actor",
  client: {} as object,
  billing: undefined as BillingResources | undefined,
  billingError: false,
  connectProvider: vi.fn(),
  disconnectConnection: vi.fn(),
  showConfirmationDialog: vi.fn(),
  refetchBilling: vi.fn(),
  invalidateQueries: vi.fn(),
  listConnectors: vi.fn(),
  listConnections: vi.fn(),
  requestSettings: vi.fn(),
  setSettingsSurfaceTab: vi.fn(),
  notifyError: vi.fn(),
}))
vi.mock("@/lib/errors", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/errors")>()),
  notifyError: mocks.notifyError,
}))
vi.mock("@/hooks/useResourceBilling", () => ({
  useResourceBilling: () => ({
    snapshot: () => mocks.billing,
    query: {
      refetch: mocks.refetchBilling,
      get isError() {
        return mocks.billingError
      },
    },
  }),
}))
vi.mock("@/hooks/useHomeScreen", () => ({
  requestSettings: mocks.requestSettings,
  setSettingsSurfaceTab: mocks.setSettingsSurfaceTab,
}))

vi.mock("@/api/connectors", () => ({
  listConnectors: mocks.listConnectors,
  listConnections: mocks.listConnections,
  connectProvider: mocks.connectProvider,
  disconnectConnection: mocks.disconnectConnection,
  syncConnection: vi.fn(),
}))

vi.mock("@tanstack/solid-query", () => ({
  useQueryClient: () => mocks.client,
}))

vi.mock("@/hooks/useAuth", () => ({
  useAuth: () => ({ user: () => ({ uid: mocks.uid }) }),
}))

beforeEach(() => {
  mocks.uid = "actor"
  mocks.client = { invalidateQueries: mocks.invalidateQueries }
})

vi.mock("@/hooks/useConfirmationDialog", () => ({
  useConfirmationDialog: () => ({
    showConfirmationDialog: mocks.showConfirmationDialog,
  }),
}))

vi.mock("@/hooks/useDiscord", () => ({
  useDiscordStatus: () => ({
    isLoading: false,
    isPending: false,
    data: undefined,
  }),
}))

vi.mock("@/hooks/useSlack", () => ({
  useSlackStatus: () => ({
    isLoading: false,
    isPending: false,
    data: undefined,
  }),
}))

vi.mock("@/hooks/useFeatures", () => ({
  useFeature: () => () => false,
  useCachedFeature: () => () => false,
}))

vi.mock("@capacitor/inappbrowser", () => ({
  InAppBrowser: { openInExternalBrowser: vi.fn() },
}))

describe("native chat history authorization", () => {
  it("saves the pending challenge before launch and leaves Connect available to retry", async () => {
    const native = vi.spyOn(Capacitor, "isNativePlatform").mockReturnValue(true)
    const browser = vi.mocked(InAppBrowser.openInExternalBrowser)
    mocks.billing = resourcesFixture()
    mocks.listConnectors.mockResolvedValue({ ok: [] })
    mocks.listConnections.mockResolvedValue({ ok: [] })
    const redirectUri = "https://assistant.heyditto.ai/slack/callback"
    const url =
      "https://slack.com/oauth/v2/authorize?" +
      new URLSearchParams({ redirect_uri: redirectUri, state: "native-nonce" })
    mocks.connectProvider.mockResolvedValue({
      ok: { challenge: { kind: "oauth", prompt: url, state: "challenge" } },
    })
    browser.mockImplementation(async () => {
      expect(takePendingConnectorOAuth("slack", "native-nonce")).toEqual({
        state: "challenge",
      })
    })

    let chatApps: ReturnType<typeof useChatApps> | undefined
    try {
      render(() => {
        chatApps = useChatApps()
        return <p>ready</p>
      })
      flush()
      const connect = () =>
        chatApps!.handleConnect("slack", {
          redirectUri: connectorOAuthRedirectUri("slack"),
        })
      expect(await connect()).toEqual({ kind: "oauth-opened" })
      expect(mocks.connectProvider).toHaveBeenLastCalledWith(
        "slack",
        { redirectUri },
        undefined
      )
      expect(browser).toHaveBeenLastCalledWith({ url })
      expect(await connect()).toEqual({ kind: "oauth-opened" })
      expect(browser).toHaveBeenCalledTimes(2)
    } finally {
      native.mockRestore()
      browser.mockReset()
      localStorage.clear()
    }
  })
})

/**
 * Regression: the chat-app list fetchers throw into their createResources to
 * mark them errored, and the tab then READ those resources while rendering.
 * Reading an errored Solid resource re-throws, and with no boundary short of
 * the chat-level one the whole settings surface was replaced with the
 * "Something went wrong — Reload Chat" screen (Safari report: Settings → Apps
 * flashes, then dies, on every reload). The hook must expose the failure as
 * state (error + retry) instead of ever letting an errored resource read throw.
 */
describe("useChatApps error handling", () => {
  beforeEach(() => {
    vi.clearAllMocks()
    mocks.billing = undefined
    mocks.billingError = false
    mocks.refetchBilling.mockResolvedValue({ data: undefined })
    const err = { err: new Error("list failed") }
    mocks.listConnectors.mockResolvedValue(err)
    mocks.listConnections.mockResolvedValue(err)
  })
  it("exposes a failed initial billing read and retries without connecting", async () => {
    mocks.billingError = true
    let chatApps: ReturnType<typeof useChatApps> | undefined
    render(() => {
      chatApps = useChatApps()
      return <p>ready</p>
    })
    flush()
    expect(chatApps!.billingReady()).toBe(false)
    expect(chatApps!.billingError()).toBe(true)
    await chatApps!.retryBilling()
    expect(mocks.refetchBilling).toHaveBeenCalledOnce()
    expect(mocks.connectProvider).not.toHaveBeenCalled()
    mocks.billing = resourcesFixture({ status: "legacy" })
    expect(chatApps!.billingReady()).toBe(true)
    expect(chatApps!.billingError()).toBe(false)
  })
  it("waits for eligible billing instead of treating an unresolved plan as free", async () => {
    const free = resourcesFixture({
      billingModel: "flexible_credits",
      planKey: "free",
      features: {
        review: true,
        customDomains: false,
        remoteControl: true,
        paidChatConnections: true,
      },
    })
    mocks.refetchBilling.mockResolvedValue({ data: free })
    mocks.connectProvider.mockResolvedValue({
      ok: { connection: { id: "test" } },
    })
    let chatApps: ReturnType<typeof useChatApps> | undefined
    render(() => {
      chatApps = useChatApps()
      return <p>ready</p>
    })
    flush()
    expect(chatApps!.requiresPaidPlan()).toBe(true)
    await chatApps!.handleConnect("telegram", {})
    expect(mocks.refetchBilling).toHaveBeenCalledOnce()
    expect(mocks.connectProvider).toHaveBeenCalledOnce()
    expect(mocks.requestSettings).not.toHaveBeenCalled()
  })
  const denied = () =>
    resourcesFixture({
      billingModel: "flexible_credits",
      features: { ...resourcesFixture().features, paidChatConnections: false },
    })
  const mountChatApps = () => {
    let chatApps!: ReturnType<typeof useChatApps>
    render(() => {
      chatApps = useChatApps()
      return <p>ready</p>
    })
    flush()
    return chatApps
  }
  it("rechecks a cached refusal and connects when the server now allows it", async () => {
    mocks.billing = denied()
    mocks.refetchBilling.mockResolvedValue({ data: resourcesFixture() })
    mocks.connectProvider.mockResolvedValue({
      ok: { connection: { id: "test" } },
    })
    await mountChatApps().handleConnect("telegram", {})
    expect(mocks.refetchBilling).toHaveBeenCalledOnce()
    expect(mocks.connectProvider).toHaveBeenCalledOnce()
  })
  it("does not take retained data from a failed recheck as an answer", async () => {
    mocks.billing = denied()
    mocks.refetchBilling.mockResolvedValue({
      data: resourcesFixture(),
      isError: true,
    })
    await mountChatApps().handleConnect("telegram", {})
    expect(mocks.connectProvider).not.toHaveBeenCalled()
  })
  it.each([
    ["a cached refusal", denied],
    ["no answer yet", () => undefined],
  ])(
    "never connects a different account after a switch mid-check, from %s",
    async (_, cached) => {
      mocks.billing = cached()
      let answer!: (value: { data: BillingResources }) => void
      mocks.refetchBilling.mockReturnValue(
        new Promise((resolve) => {
          answer = resolve
        })
      )
      const pending = mountChatApps().handleConnect("telegram", {})
      mocks.uid = "someone-else"
      answer({ data: resourcesFixture() })
      expect(await pending).toEqual({ kind: "error" })
      expect(mocks.connectProvider).not.toHaveBeenCalled()
    }
  )
  it("respects denied access without sending the user to checkout", async () => {
    mocks.refetchBilling.mockResolvedValue({ data: denied() })
    mocks.billing = resourcesFixture({
      billingModel: "flexible_credits",
      features: {
        review: false,
        customDomains: false,
        remoteControl: false,
        paidChatConnections: false,
      },
    })
    let chatApps: ReturnType<typeof useChatApps> | undefined
    render(() => {
      chatApps = useChatApps()
      return <p>ready</p>
    })
    flush()
    await chatApps!.handleConnect("telegram", {})
    expect(mocks.connectProvider).not.toHaveBeenCalled()
    expect(chatApps!.requiresPaidPlan()).toBe(true)
    expect(mocks.requestSettings).not.toHaveBeenCalled()
    expect(mocks.setSettingsSurfaceTab).not.toHaveBeenCalled()
  })

  it("reports failed list loads as a retryable error without throwing", async () => {
    let boundaryError: unknown = null
    let chatApps: ReturnType<typeof useChatApps> | undefined

    const Probe = () => {
      chatApps = useChatApps()
      return (
        <Show when={chatApps?.error()} fallback={<p>no error yet</p>}>
          <button type="button" onClick={() => chatApps?.retryLists()}>
            retry lists
          </button>
        </Show>
      )
    }

    render(() => (
      <Errored
        fallback={(error) => {
          boundaryError = error
          return <p>boundary caught</p>
        }}
      >
        <Probe />
      </Errored>
    ))
    flush()

    // The failed load is surfaced as hook state, never as a render throw.
    await waitFor(() => expect(screen.getByText("retry lists")).toBeTruthy())
    expect(boundaryError).toBeNull()
    expect(chatApps?.error()?.message).toBe("list failed")
    expect(chatApps?.loading()).toBe(false)

    // Retry re-runs both failed list fetches.
    fireEvent.click(screen.getByText("retry lists"))
    flush()
    await waitFor(() => expect(mocks.listConnectors).toHaveBeenCalledTimes(2))
    expect(mocks.listConnections).toHaveBeenCalledTimes(2)
  })

  it("keeps apps renderable after a failed load", async () => {
    let chatApps: ReturnType<typeof useChatApps> | undefined

    const Probe = () => {
      chatApps = useChatApps()
      return (
        <p>
          apps:{" "}
          {chatApps
            .apps()
            .map((app) => app.id)
            .join(",")}
        </p>
      )
    }

    render(() => (
      <Errored fallback={() => <p>boundary caught</p>}>
        <Probe />
      </Errored>
    ))
    flush()

    await waitFor(() => expect(chatApps?.loading()).toBe(false))
    // Only the Slack bot, which leads the list without a catalog entry now
    // that its rollout flag is retired; Discord's bot is still flagged off.
    expect(screen.getByText("apps: slack")).toBeTruthy()
  })
})

describe("useChatApps diagnostics refresh", () => {
  it("retains the live connection after a refresh error and permits recovery", async () => {
    vi.clearAllMocks()
    mocks.listConnectors.mockResolvedValue({
      ok: [
        {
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
        },
      ],
    })
    const connection = {
      id: "connection-1",
      provider: "telegram",
      status: "active",
      messageCount: 12,
      isCatchingUp: true,
    }
    mocks.listConnections
      .mockResolvedValueOnce({ ok: [connection] })
      .mockResolvedValueOnce({ err: new Error("refresh failed") })
      .mockResolvedValueOnce({
        ok: [{ ...connection, isCatchingUp: false, messageCount: 13 }],
      })

    let chatApps: ReturnType<typeof useChatApps> | undefined
    const telegram = (
      apps: ReturnType<ReturnType<typeof useChatApps>["apps"]>
    ) => apps.find((app) => app.id === "telegram")
    const Probe = () => {
      chatApps = useChatApps()
      return (
        <>
          <p>
            status:{" "}
            {telegram(chatApps.apps())?.connection?.status ?? "not connected"}
          </p>
          <p>
            messages: {telegram(chatApps.apps())?.connection?.messageCount ?? 0}
          </p>
          <p>error: {chatApps.error()?.message ?? "none"}</p>
        </>
      )
    }
    render(() => <Probe />)
    flush()

    await waitFor(() => expect(screen.getByText("status: active")).toBeTruthy())
    expect(screen.getByText("messages: 12")).toBeTruthy()
    chatApps?.refreshConnections()
    await waitFor(() => expect(mocks.listConnections).toHaveBeenCalledTimes(2))
    await waitFor(() =>
      expect(screen.getByText("error: refresh failed")).toBeTruthy()
    )

    expect(screen.getByText("status: active")).toBeTruthy()
    expect(screen.getByText("messages: 12")).toBeTruthy()

    chatApps?.refreshConnections()
    await waitFor(() => expect(mocks.listConnections).toHaveBeenCalledTimes(3))
    await waitFor(() => expect(screen.getByText("messages: 13")).toBeTruthy())
    expect(screen.getByText("status: active")).toBeTruthy()
    expect(screen.getByText("error: none")).toBeTruthy()
  })
})

describe("useChatApps connector thread refresh", () => {
  const connection = {
    id: "googlemessages-connection",
    provider: "googlemessages",
    name: "Google Messages",
    displayName: "Pixel",
    status: "active" as const,
    graphId: "",
    agentId: "",
    messageCount: 108,
    lastSyncedAt: "2026-09-01T22:00:00.000Z",
    lastError: "",
    logoKey: "googlemessages",
  }

  beforeEach(() => {
    vi.clearAllMocks()
    mocks.invalidateQueries.mockResolvedValue(undefined)
    mocks.listConnectors.mockResolvedValue({ ok: [] })
    mocks.listConnections.mockResolvedValue({ ok: [] })
  })

  it("invalidates attention immediately after disconnect, without requiring a socket event", async () => {
    mocks.billing = resourcesFixture({ status: "legacy" })
    mocks.disconnectConnection.mockResolvedValue({ ok: {} })
    let chatApps: ReturnType<typeof useChatApps> | undefined
    const Probe = () => {
      chatApps = useChatApps()
      return null
    }
    render(() => <Probe />)
    flush()
    chatApps?.handleDisconnect({
      ...connection,
      status: "error",
      needsReconnect: true,
      isCatchingUp: false,
      lastSyncedAt: new Date(connection.lastSyncedAt),
    })
    const confirmation = mocks.showConfirmationDialog.mock.calls[0][0] as {
      onConfirm: () => void
    }
    confirmation.onConfirm()
    await waitFor(() =>
      expect(mocks.disconnectConnection).toHaveBeenCalledWith(connection.id)
    )
    await waitFor(() =>
      expect(mocks.invalidateQueries).toHaveBeenCalledWith({
        queryKey: ["connector-attention"],
      })
    )
    expect(mocks.invalidateQueries).toHaveBeenCalledWith({
      queryKey: ["connector-connections"],
    })
  })

  it("lets a disconnect asked from a drawer replace that drawer", () => {
    mocks.billing = resourcesFixture({ status: "legacy" })
    let chatApps: ReturnType<typeof useChatApps> | undefined
    const Probe = () => {
      chatApps = useChatApps()
      return null
    }
    render(() => <Probe />)
    flush()
    const conn = {
      ...connection,
      status: "active" as const,
      needsReconnect: false,
      isCatchingUp: false,
      lastSyncedAt: new Date(connection.lastSyncedAt),
    }
    chatApps?.handleDisconnect(conn, { drawerPriority: true })
    chatApps?.handleDisconnect(conn)
    expect(mocks.showConfirmationDialog.mock.calls.at(-2)?.[0]).toMatchObject({
      drawerPriority: true,
    })
    expect(
      mocks.showConfirmationDialog.mock.calls.at(-1)?.[0].drawerPriority
    ).toBeUndefined()
  })

  it("refreshes chat sessions and composer capabilities after connecting", async () => {
    mocks.billing = resourcesFixture({ status: "legacy" })
    mocks.connectProvider.mockResolvedValue({ ok: { connection } })
    let chatApps: ReturnType<typeof useChatApps> | undefined

    const Probe = () => {
      chatApps = useChatApps()
      return <p>{chatApps.loading() ? "loading" : "ready"}</p>
    }

    render(() => <Probe />)
    flush()
    await waitFor(() => expect(screen.getByText("ready")).toBeTruthy())

    await chatApps?.handleConnect("googlemessages", {})

    expect(mocks.invalidateQueries).toHaveBeenCalledWith({
      queryKey: ["sessions"],
    })
    expect(mocks.invalidateQueries).toHaveBeenCalledWith({
      queryKey: ["connector-connections"],
    })
  })

  it("announces a granted chat app bonus and refreshes the offer", async () => {
    mocks.billing = resourcesFixture({ status: "legacy" })
    const success = vi.spyOn(toast, "success")
    let chatApps: ReturnType<typeof useChatApps> | undefined
    const Probe = () => {
      chatApps = useChatApps()
      return <p>{chatApps.loading() ? "loading" : "ready"}</p>
    }
    render(() => <Probe />)
    flush()
    await waitFor(() => expect(screen.getByText("ready")).toBeTruthy())
    const catalogLoads = mocks.listConnectors.mock.calls.length

    mocks.connectProvider.mockResolvedValue({
      ok: { connection, connectionBonus: 0 },
    })
    await chatApps?.handleConnect("googlemessages", {})
    expect(success.mock.calls.flat().join(" ")).not.toMatch(/free credits/)
    expect(mocks.listConnectors).toHaveBeenCalledTimes(catalogLoads)

    mocks.connectProvider.mockResolvedValue({
      ok: { connection, connectionBonus: 1_000_000_000 },
    })
    await chatApps?.handleConnect("googlemessages", {})
    expect(success).toHaveBeenCalledWith(
      expect.stringMatching(/\$1\.00 free credits for connecting/)
    )
    expect(mocks.listConnectors).toHaveBeenCalledTimes(catalogLoads + 1)
    success.mockRestore()
  })

  it("keeps catalog-backed apps while the bonus refresh is pending", async () => {
    mocks.billing = resourcesFixture({ status: "legacy" })
    const telegram = {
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
      connectionBonus: 1_000_000_000,
    }
    mocks.listConnectors.mockResolvedValue({ ok: [telegram] })
    let chatApps: ReturnType<typeof useChatApps> | undefined
    const Probe = () => {
      chatApps = useChatApps()
      return <p>{chatApps.loading() ? "loading" : "ready"}</p>
    }
    render(() => <Probe />)
    flush()
    await waitFor(() =>
      expect(chatApps?.apps().some((a) => a.id === "telegram")).toBe(true)
    )

    let finishRefresh: (value: unknown) => void = () => {}
    mocks.listConnectors.mockReturnValue(
      new Promise((resolve) => {
        finishRefresh = resolve
      })
    )
    mocks.connectProvider.mockResolvedValue({
      ok: {
        connection: { ...connection, provider: "telegram", name: "Telegram" },
        connectionBonus: 1_000_000_000,
      },
    })
    await chatApps?.handleConnect("telegram", {})

    // The refetch is in flight: the row and its catalog entry must stay.
    const row = chatApps?.apps().find((a) => a.id === "telegram")
    expect(row?.connector?.id).toBe("telegram")
    expect(chatApps?.loading()).toBe(false)
    expect(screen.getByText("ready")).toBeTruthy()

    finishRefresh({ ok: [{ ...telegram, connectionBonus: 0 }] })
    await waitFor(() =>
      expect(
        chatApps?.apps().find((a) => a.id === "telegram")?.connector
          ?.connectionBonus
      ).toBe(0)
    )
  })

  it("does not treat a refresh after a failed refresh as a first load", async () => {
    mocks.listConnectors.mockResolvedValue({
      ok: [
        {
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
          connectionBonus: 0,
        },
      ],
    })
    let chatApps: ReturnType<typeof useChatApps> | undefined
    const Probe = () => {
      chatApps = useChatApps()
      return <p>{chatApps.loading() ? "loading" : "ready"}</p>
    }
    render(() => <Probe />)
    flush()
    await waitFor(() =>
      expect(chatApps?.apps().some((a) => a.id === "telegram")).toBe(true)
    )

    mocks.listConnectors.mockResolvedValue({ err: new Error("catalog down") })
    chatApps?.retryLists()
    await waitFor(() => expect(chatApps?.error()).toBeTruthy())

    mocks.listConnectors.mockReturnValue(new Promise(() => {}))
    chatApps?.retryLists()
    await Promise.resolve()
    expect(chatApps?.loading()).toBe(false)
    expect(chatApps?.apps().some((a) => a.id === "telegram")).toBe(true)
  })

  it("avoids repeated sidebar invalidations on remount but refreshes on sync or account change", async () => {
    const mount = async (count: number) => {
      mocks.listConnections.mockResolvedValue({
        ok: [{ ...connection, messageCount: count }],
      })
      const view = render(() => {
        const chatApps = useChatApps()
        return <p>{chatApps.loading() ? "loading" : "ready"}</p>
      })
      await screen.findByText("ready")
      flush()
      view.unmount()
    }
    await mount(1)
    await mount(1)
    expect(mocks.invalidateQueries).toHaveBeenCalledTimes(1)
    await mount(2)
    expect(mocks.invalidateQueries).toHaveBeenCalledTimes(2)
    mocks.uid = "other"
    await mount(2)
    expect(mocks.invalidateQueries).toHaveBeenCalledTimes(3)
  })

  it("spares fresh live sidebar reads after sync but refreshes stale or hydrated lists", async () => {
    const now = Date.now()
    mocks.listConnections.mockResolvedValue({
      ok: [{ ...connection, lastSyncedAt: new Date(now - 5000) }],
    })
    function Probe() {
      const chat = useChatApps()
      return <p>{chat.loading() ? "loading" : "ready"}</p>
    }
    render(() => <Probe />)
    await screen.findByText("ready")
    const { predicate } = mocks.invalidateQueries.mock.calls[0]![0]
    const state = { dataUpdatedAt: now, dataUpdateCount: 1, status: "success" }
    expect(predicate({ state })).toBe(false)
    expect(predicate({ state: { ...state, dataUpdateCount: 0 } })).toBe(true)
    expect(predicate({ state: { ...state, dataUpdatedAt: now - 9000 } })).toBe(
      true
    )
    expect(predicate({ state: { ...state, isInvalidated: true } })).toBe(true)
  })

  it("refreshes sessions for an already-paired connection on Apps load", async () => {
    mocks.listConnections.mockResolvedValue({ ok: [connection] })

    const Probe = () => {
      const chatApps = useChatApps()
      return <p>{chatApps.loading() ? "loading" : "ready"}</p>
    }

    render(() => <Probe />)
    flush()
    await waitFor(() => expect(screen.getByText("ready")).toBeTruthy())
    await waitFor(() =>
      expect(mocks.invalidateQueries).toHaveBeenCalledWith({
        queryKey: ["sessions"],
      })
    )
  })
})

// DITTO-1965: a refused Telegram connect toasted the raw error text, so the
// person read "Couldn't connect telegram: HTTP 422: ..." with no reference
// and nothing to do. It now goes through notifyError, which picks the copy
// from the code and carries the ref.
describe("useChatApps connect failures", () => {
  beforeEach(() => {
    vi.clearAllMocks()
    mocks.billing = resourcesFixture({ status: "legacy" })
    mocks.listConnectors.mockResolvedValue({ ok: [] })
    mocks.listConnections.mockResolvedValue({ ok: [] })
  })
  it("reports a refused connect through notifyError, never the raw HTTP text", async () => {
    const refused = new DittoBackendError({
      status: 422,
      code: "telegram_phone_invalid",
      action: "fix_input",
      ref: "req-ditto-1965",
      message: "PHONE_NUMBER_INVALID",
    })
    expect(refused.message).toContain("HTTP 422")
    mocks.connectProvider.mockResolvedValue({ err: refused })
    const toastError = vi.spyOn(toast, "error")
    let chatApps: ReturnType<typeof useChatApps> | undefined
    render(() => {
      chatApps = useChatApps()
      return <p>ready</p>
    })
    flush()
    const step = await chatApps!.handleConnect("telegram", {
      phone: "+15145550147",
    })
    expect(step).toEqual({ kind: "error", error: refused })
    expect(mocks.notifyError).toHaveBeenCalledOnce()
    const [error, , options] = mocks.notifyError.mock.calls[0]
    expect(error).toBe(refused)
    expect(options.operation).toBe("Couldn't connect telegram")
    expect(options.operation).not.toMatch(/HTTP|PHONE_NUMBER/)
    for (const call of toastError.mock.calls) {
      expect(String(call[0])).not.toMatch(/HTTP 422/)
    }
  })

  it("files the failure under the entry point that started the connect", async () => {
    mocks.connectProvider.mockResolvedValue({
      err: new DittoBackendError({
        status: 422,
        code: "connector_failed",
        message: "x",
      }),
    })
    let chatApps: ReturnType<typeof useChatApps> | undefined
    render(() => {
      chatApps = useChatApps({ where: "Onboarding › Apps" })
      return <p>ready</p>
    })
    flush()
    await chatApps!.handleConnect("telegram", { phone: "+15145550147" })
    expect(mocks.notifyError.mock.calls[0][2].where).toBe("Onboarding › Apps")
  })

  // DITTO-2816: a refused Telegram disconnect toasted "Couldn't disconnect:
  // HTTP 500: chat connector error", and every retry stacked another one.
  it("reports a refused disconnect through notifyError with one stable id", async () => {
    const refused = new DittoBackendError({
      status: 409,
      code: "chat_connect_sync_busy",
      ref: "req-ditto-2816",
      message: "a sync is already running for this connection",
    })
    mocks.disconnectConnection.mockResolvedValue({ err: refused })
    const toastError = vi.spyOn(toast, "error")
    let chatApps: ReturnType<typeof useChatApps> | undefined
    render(() => {
      chatApps = useChatApps()
      return <p>ready</p>
    })
    flush()
    const conn = {
      id: "telegram-connection",
      provider: "telegram",
      name: "Telegram",
      displayName: "Peyton Spencer | Ditto",
      status: "active" as const,
      graphId: "",
      agentId: "",
      messageCount: 0,
      lastSyncedAt: new Date("2026-11-13T03:05:07.000Z"),
      lastError: "",
      logoKey: "telegram",
      needsReconnect: false,
      isCatchingUp: true,
    }
    for (let attempt = 0; attempt < 2; attempt++) {
      chatApps!.handleDisconnect(conn)
      const confirmation = mocks.showConfirmationDialog.mock.calls.at(-1)?.[0]
      confirmation.onConfirm()
    }
    await waitFor(() => expect(mocks.notifyError).toHaveBeenCalledTimes(2))
    const [error, , options] = mocks.notifyError.mock.calls[0]
    expect(error).toBe(refused)
    expect(options.operation).toMatch(/^Couldn't disconnect /)
    expect(options.operation).not.toMatch(/HTTP|sync is already running/)
    expect(options.where).toBe("Apps › Disconnect")
    expect(options.id).toBe("connector-disconnect:telegram-connection")
    expect(mocks.notifyError.mock.calls[1][2].id).toBe(options.id)
    for (const call of toastError.mock.calls) {
      expect(String(call[0])).not.toMatch(/HTTP|sync is already running/)
    }
    expect(mocks.invalidateQueries).not.toHaveBeenCalledWith({
      queryKey: ["connector-connections"],
    })
  })
})

describe("bundled desktop chat connector OAuth", () => {
  beforeEach(() => {
    vi.clearAllMocks()
    mocks.billing = resourcesFixture()
    mocks.listConnectors.mockResolvedValue({ ok: [] })
    mocks.listConnections.mockResolvedValue({ ok: [] })
  })

  it("rejects callbacks with missing or mismatched OAuth state before exchanging the code", async () => {
    const originalLocation = window.location
    const redirectUri = "https://assistant.heyditto.ai/slack/callback"
    const authorizeUrl =
      "https://slack.com/oauth/v2/authorize?" +
      new URLSearchParams({ redirect_uri: redirectUri, state: "expected-s1" })
    const authorize = vi.fn()
    const toastError = vi.spyOn(toast, "error")

    vi.stubGlobal("location", {
      ...originalLocation,
      origin: "ditto-desktop://app",
      protocol: "ditto-desktop:",
    })
    window.dittoDesktop = {
      platform: "electron",
      oauth: { authorize, cancel: vi.fn(async () => ({ ok: true })) },
      clearAuthSession: vi.fn(),
      openExternal: vi.fn(),
      persistWindowStateForSmoke: vi.fn(),
      onCommand: vi.fn(() => () => {}),
    }

    try {
      let chatApps: ReturnType<typeof useChatApps> | undefined
      render(() => {
        chatApps = useChatApps()
        return <p>ready</p>
      })
      flush()

      for (const callbackUrl of [
        `${redirectUri}?code=code-missing-state`,
        `${redirectUri}?code=code-wrong-state&state=wrong-s2`,
      ]) {
        mocks.connectProvider.mockReset()
        mocks.connectProvider.mockResolvedValueOnce({
          ok: {
            challenge: {
              kind: "oauth",
              prompt: authorizeUrl,
              state: "encrypted-challenge",
            },
          },
        })
        authorize.mockResolvedValueOnce({ ok: true, callbackUrl })

        const step = await chatApps!.handleConnect("slack", { redirectUri })
        expect(step).toEqual({ kind: "error" })
        expect(mocks.connectProvider).toHaveBeenCalledTimes(1)
      }

      // Matching state completes the exchange.
      mocks.connectProvider.mockReset()
      mocks.connectProvider
        .mockResolvedValueOnce({
          ok: {
            challenge: {
              kind: "oauth",
              prompt: authorizeUrl,
              state: "encrypted-challenge",
            },
          },
        })
        .mockResolvedValueOnce({
          ok: {
            connection: {
              id: "slack-1",
              provider: "slack",
              name: "Slack",
              displayName: "Slack",
            },
            connectionBonus: 0,
          },
        })
      authorize.mockResolvedValueOnce({
        ok: true,
        callbackUrl: `${redirectUri}?code=good-code&state=expected-s1`,
      })

      const okStep = await chatApps!.handleConnect("slack", { redirectUri })
      expect(okStep).toEqual({ kind: "done" })
      expect(mocks.connectProvider).toHaveBeenLastCalledWith(
        "slack",
        {
          code: "good-code",
          oauthState: "expected-s1",
          _state: "encrypted-challenge",
        },
        undefined
      )
      expect(toastError).toHaveBeenCalledTimes(2)
    } finally {
      delete window.dittoDesktop
      vi.unstubAllGlobals()
    }
  })

  it("fails visibly instead of falling back to web OAuth when bundled desktop has no OAuth bridge", async () => {
    const originalLocation = window.location
    const redirectUri = "https://assistant.heyditto.ai/slack/callback"
    const authorizeUrl =
      "https://slack.com/oauth/v2/authorize?" +
      new URLSearchParams({ redirect_uri: redirectUri, state: "expected-s1" })
    const toastError = vi.spyOn(toast, "error")
    const locationMock = {
      ...originalLocation,
      origin: "ditto-desktop://app",
      protocol: "ditto-desktop:",
      href: "ditto-desktop://app/",
    }
    vi.stubGlobal("location", locationMock)
    delete window.dittoDesktop
    mocks.connectProvider.mockResolvedValueOnce({
      ok: {
        challenge: {
          kind: "oauth",
          prompt: authorizeUrl,
          state: "encrypted-challenge",
        },
      },
    })

    try {
      let chatApps: ReturnType<typeof useChatApps> | undefined
      render(() => {
        chatApps = useChatApps()
        return <p>ready</p>
      })
      flush()

      const step = await chatApps!.handleConnect("slack", { redirectUri })
      expect(step).toEqual({ kind: "error" })
      expect(locationMock.href).toBe("ditto-desktop://app/")
      expect(toastError).toHaveBeenCalled()
    } finally {
      vi.unstubAllGlobals()
    }
  })
})
