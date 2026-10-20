/// <reference lib="dom" />
import { fireEvent, render, screen, waitFor } from "@solidjs/testing-library"
import { ErrorBoundary, Show } from "solid-js"
import { beforeEach, describe, expect, it, vi } from "vitest"
import { useChatApps } from "./useChatApps"
import type { BillingResources } from "@/api/billingResources"
import { resourcesFixture } from "./resourceBilling.test.fixtures"
import { toast } from "@/lib/toast"

const mocks = vi.hoisted(() => ({
  billing: undefined as BillingResources | undefined,
  billingError: false,
  actorID: "me",
  connectProvider: vi.fn(),
  refetchBilling: vi.fn(),
  invalidateQueries: vi.fn(),
  listConnectors: vi.fn(),
  listConnections: vi.fn(),
  requestSettings: vi.fn(),
  setSettingsSurfaceTab: vi.fn(),
}))
vi.mock("@/hooks/useAuth", () => ({
  useAuth: () => ({ user: () => ({ uid: mocks.actorID }) }),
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
  disconnectConnection: vi.fn(),
  syncConnection: vi.fn(),
}))

vi.mock("@tanstack/solid-query", () => ({
  useQueryClient: () => ({ invalidateQueries: mocks.invalidateQueries }),
}))

vi.mock("@/hooks/useConfirmationDialog", () => ({
  useConfirmationDialog: () => ({ showConfirmationDialog: vi.fn() }),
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
}))

vi.mock("@/lib/connectorOAuth", () => ({
  savePendingConnectorOAuth: vi.fn(),
}))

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
    mocks.actorID = "me"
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
    const paid = resourcesFixture({
      billingModel: "flexible_credits",
      planKey: "payg",
      features: {
        review: true,
        customDomains: false,
        remoteControl: true,
        paidChatConnections: true,
      },
    })
    mocks.refetchBilling.mockResolvedValue({ data: paid })
    mocks.connectProvider.mockResolvedValue({
      ok: { connection: { id: "test" } },
    })
    let chatApps: ReturnType<typeof useChatApps> | undefined
    render(() => {
      chatApps = useChatApps()
      return <p>ready</p>
    })
    expect(chatApps!.requiresPaidPlan()).toBe(true)
    await chatApps!.handleConnect("telegram", {})
    expect(mocks.refetchBilling).toHaveBeenCalledOnce()
    expect(mocks.connectProvider).toHaveBeenCalledOnce()
    expect(mocks.requestSettings).not.toHaveBeenCalled()
  })
  it.each([false, true])(
    "keeps paid-plan recovery in the caller's flow, Settings=%s",
    async (inSettings) => {
      mocks.billing = resourcesFixture({
        billingModel: "flexible_credits",
        planKey: "free",
        features: {
          review: false,
          customDomains: false,
          remoteControl: false,
          paidChatConnections: false,
        },
      })
      mocks.refetchBilling.mockResolvedValue({ data: mocks.billing })
      let chatApps: ReturnType<typeof useChatApps> | undefined
      const Probe = () => {
        chatApps = useChatApps({ openBillingOnPaidPlanRequired: inSettings })
        return <p>ready</p>
      }
      render(() => <Probe />)
      await chatApps!.handleConnect("telegram", {})
      expect(mocks.connectProvider).not.toHaveBeenCalled()
      expect(chatApps!.requiresPaidPlan()).toBe(true)
      expect(mocks.requestSettings).toHaveBeenCalledTimes(inSettings ? 1 : 0)
      if (inSettings) {
        expect(mocks.setSettingsSurfaceTab).toHaveBeenCalledWith("usage")
        expect(
          mocks.setSettingsSurfaceTab.mock.invocationCallOrder[0]
        ).toBeLessThan(mocks.requestSettings.mock.invocationCallOrder[0]!)
      }
    }
  )

  it("rechecks a cached Free denial and connects after verified Pro access", async () => {
    mocks.billing = resourcesFixture({
      planKey: "free",
      billingModel: "flexible_credits",
      features: { ...resourcesFixture().features, paidChatConnections: false },
    })
    const pro = resourcesFixture({
      billingModel: "flexible_credits",
      planKey: "pro",
      paidSeats: 4,
    })
    mocks.refetchBilling.mockResolvedValue({ data: pro })
    mocks.connectProvider.mockResolvedValue({
      ok: { connection: { id: "paid-connection" } },
    })
    let chat!: ReturnType<typeof useChatApps>
    render(() => {
      chat = useChatApps()
      return <p>ready</p>
    })
    await chat.handleConnect("slack", {})
    expect(mocks.refetchBilling).toHaveBeenCalledOnce()
    expect(mocks.connectProvider).toHaveBeenCalledOnce()
    expect(mocks.requestSettings).not.toHaveBeenCalled()
  })
  it("does not trust retained data when the fresh entitlement check fails", async () => {
    mocks.billing = resourcesFixture({
      planKey: "free",
      billingModel: "flexible_credits",
      features: { ...resourcesFixture().features, paidChatConnections: false },
    })
    mocks.refetchBilling.mockResolvedValue({
      data: resourcesFixture(),
      isError: true,
    })
    let chat!: ReturnType<typeof useChatApps>
    render(() => {
      chat = useChatApps()
      return <p>ready</p>
    })
    await chat.handleConnect("slack", {})
    expect(mocks.connectProvider).not.toHaveBeenCalled()
  })
  it("ignores an entitlement response for an account that was switched away from", async () => {
    mocks.billing = resourcesFixture({
      planKey: "free",
      billingModel: "flexible_credits",
      features: { ...resourcesFixture().features, paidChatConnections: false },
    })
    let done!: (data: { data: BillingResources }) => void
    mocks.refetchBilling.mockReturnValue(
      new Promise((resolve) => {
        done = resolve
      })
    )
    let chat!: ReturnType<typeof useChatApps>
    render(() => {
      chat = useChatApps()
      return <p>ready</p>
    })
    const pending = chat.handleConnect("slack", {})
    mocks.actorID = "other"
    done({ data: resourcesFixture() })
    await pending
    expect(mocks.connectProvider).not.toHaveBeenCalled()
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
      <ErrorBoundary
        fallback={(error) => {
          boundaryError = error
          return <p>boundary caught</p>
        }}
      >
        <Probe />
      </ErrorBoundary>
    ))

    // The failed load is surfaced as hook state, never as a render throw.
    await waitFor(() => expect(screen.getByText("retry lists")).toBeTruthy())
    expect(boundaryError).toBeNull()
    expect(chatApps?.error()?.message).toBe("list failed")
    expect(chatApps?.loading()).toBe(false)

    // Retry re-runs both failed list fetches.
    fireEvent.click(screen.getByText("retry lists"))
    await waitFor(() => expect(mocks.listConnectors).toHaveBeenCalledTimes(2))
    expect(mocks.listConnections).toHaveBeenCalledTimes(2)
  })

  it("keeps apps renderable (empty) after a failed load", async () => {
    let chatApps: ReturnType<typeof useChatApps> | undefined

    const Probe = () => {
      chatApps = useChatApps()
      return <p>apps: {chatApps.apps().length}</p>
    }

    render(() => (
      <ErrorBoundary fallback={() => <p>boundary caught</p>}>
        <Probe />
      </ErrorBoundary>
    ))

    await waitFor(() => expect(chatApps?.loading()).toBe(false))
    expect(screen.getByText("apps: 0")).toBeTruthy()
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
    const Probe = () => {
      chatApps = useChatApps()
      return (
        <>
          <p>
            status: {chatApps.apps()[0]?.connection?.status ?? "not connected"}
          </p>
          <p>messages: {chatApps.apps()[0]?.connection?.messageCount ?? 0}</p>
          <p>error: {chatApps.error()?.message ?? "none"}</p>
        </>
      )
    }
    render(() => <Probe />)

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

  it("invalidates chat sessions when a connector finishes connecting", async () => {
    mocks.billing = resourcesFixture({ status: "legacy" })
    mocks.connectProvider.mockResolvedValue({ ok: { connection } })
    let chatApps: ReturnType<typeof useChatApps> | undefined

    const Probe = () => {
      chatApps = useChatApps()
      return <p>{chatApps.loading() ? "loading" : "ready"}</p>
    }

    render(() => <Probe />)
    await waitFor(() => expect(screen.getByText("ready")).toBeTruthy())

    await chatApps?.handleConnect("googlemessages", {})

    expect(mocks.invalidateQueries).toHaveBeenCalledWith({
      queryKey: ["sessions"],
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
      expect.stringMatching(/1B free credits for connecting/)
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

  it("refreshes sessions for an already-paired connection on Apps load", async () => {
    mocks.listConnections.mockResolvedValue({ ok: [connection] })

    const Probe = () => {
      const chatApps = useChatApps()
      return <p>{chatApps.loading() ? "loading" : "ready"}</p>
    }

    render(() => <Probe />)
    await waitFor(() => expect(screen.getByText("ready")).toBeTruthy())
    await waitFor(() =>
      expect(mocks.invalidateQueries).toHaveBeenCalledWith({
        queryKey: ["sessions"],
      })
    )
  })
})
