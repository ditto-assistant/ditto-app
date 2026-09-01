/// <reference lib="dom" />
import { fireEvent, render, screen, waitFor } from "@solidjs/testing-library"
import { ErrorBoundary, Show } from "solid-js"
import { beforeEach, describe, expect, it, vi } from "vitest"
import { useChatApps } from "./useChatApps"

const mocks = vi.hoisted(() => ({
  listConnectors: vi.fn(),
  listConnections: vi.fn(),
}))

vi.mock("@/api/connectors", () => ({
  listConnectors: mocks.listConnectors,
  listConnections: mocks.listConnections,
  connectProvider: vi.fn(),
  disconnectConnection: vi.fn(),
  syncConnection: vi.fn(),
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
    const err = { err: new Error("list failed") }
    mocks.listConnectors.mockResolvedValue(err)
    mocks.listConnections.mockResolvedValue(err)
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
  it("retains the live connection while a dialog-scoped refetch is pending", async () => {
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
    let resolveRefresh!: (value: unknown) => void
    mocks.listConnections
      .mockResolvedValueOnce({ ok: [connection] })
      .mockImplementationOnce(
        () => new Promise((resolve) => (resolveRefresh = resolve))
      )

    let chatApps: ReturnType<typeof useChatApps> | undefined
    const Probe = () => {
      chatApps = useChatApps()
      return (
        <p>
          status: {chatApps.apps()[0]?.connection?.status ?? "not connected"}
        </p>
      )
    }
    render(() => <Probe />)

    await waitFor(() => expect(screen.getByText("status: active")).toBeTruthy())
    chatApps?.refreshConnections()
    await waitFor(() => expect(mocks.listConnections).toHaveBeenCalledTimes(2))

    expect(screen.getByText("status: active")).toBeTruthy()

    resolveRefresh({
      ok: [{ ...connection, isCatchingUp: false }],
    })
    await waitFor(() => expect(chatApps?.loading()).toBe(false))
    expect(screen.getByText("status: active")).toBeTruthy()
  })
})
