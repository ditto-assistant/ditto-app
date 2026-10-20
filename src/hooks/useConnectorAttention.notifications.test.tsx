import { cleanup, render, waitFor } from "@solidjs/testing-library"
import { QueryClient, QueryClientProvider } from "@tanstack/solid-query"
import { afterEach, describe, expect, it, vi } from "vitest"
import type { Connection } from "@/api/connectors"
import { ChatSocketEventSchema, userTopic } from "@/api/chatSocket"
import { applyConnectorRealtimeEvent } from "@/contexts/ChatSocketContext"
import {
  markV2NotificationSeen,
  resetV2NotificationsForTest,
  v2Notifications,
  v2UnreadNotificationCount,
} from "@/components/v2/v2Notifications"
import {
  createQueryInvalidationQueue,
  invalidateConnectorQuery,
} from "@/lib/chatSocketBridge"
import { useConnectorAttention } from "./useConnectorAttention"

const mocks = vi.hoisted(() => ({ list: vi.fn() }))
vi.mock("@/api/connectors", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/api/connectors")>()),
  listConnections: mocks.list,
}))
vi.mock("@/hooks/useAuth", () => ({
  useAuth: () => ({ user: () => ({ uid: "owner" }) }),
}))
vi.mock("@/hooks/useFeatures", () => ({ useFeature: () => () => true }))
vi.mock("@/hooks/useGitHub", () => ({
  useGitHubStatus: () => ({ isSuccess: false }),
}))
vi.mock("@/i18n", () => ({
  msg: (message: string) => message,
  useT:
    () =>
    (message: string, values: Record<string, string> = {}) =>
      message.replace(/\{\{(\w+)\}\}/g, (_, key) => values[key] ?? ""),
}))

const client = new QueryClient({
  defaultOptions: { queries: { retry: false } },
})
const invalidations = createQueryInvalidationQueue((key) =>
  invalidateConnectorQuery(client, key)
)
const broken = {
  id: "connection-1",
  provider: "telegram",
  displayName: "My account",
  status: "error",
  needsReconnect: true,
} as Connection

afterEach(() => {
  cleanup()
  client.clear()
  resetV2NotificationsForTest()
  mocks.list.mockReset()
})

function mount() {
  const Shell = () => {
    useConnectorAttention()
    return null
  }
  render(() => (
    <QueryClientProvider client={client}>
      <Shell />
    </QueryClientProvider>
  ))
}

function refreshFromSocket() {
  applyConnectorRealtimeEvent(
    ChatSocketEventSchema.parse({
      type: "connector.connection.updated",
      topic: userTopic("owner"),
      data: { provider: "telegram", connectionID: broken.id },
    }),
    "owner",
    client,
    invalidations
  )
}

describe("Telegram reconnect notification", () => {
  it("recovers an event that arrives during the initial read", async () => {
    let resolve!: (value: { ok: Connection[] }) => void
    mocks.list.mockImplementationOnce(
      () =>
        new Promise((done) => {
          resolve = done
        })
    )
    mocks.list.mockResolvedValue({ ok: [broken] })
    mount()
    await waitFor(() => expect(mocks.list).toHaveBeenCalledOnce())
    refreshFromSocket()
    // The first response was captured before revocation.
    resolve({ ok: [] })
    await waitFor(() =>
      expect(v2Notifications()[0]?.title).toBe("Reconnect Telegram")
    )
  })

  it("shows persisted reconnect state on launch and clears after recovery", async () => {
    mocks.list.mockResolvedValue({ ok: [broken] })
    mount()
    await waitFor(() => expect(v2Notifications()).toHaveLength(1))
    expect(v2Notifications()[0]).toMatchObject({
      title: "Reconnect Telegram",
      href: "/settings/apps",
      severity: "warning",
      body: "Reconnect Telegram to resume updates. Your imported history is kept.",
    })
    refreshFromSocket()
    await waitFor(() => expect(mocks.list).toHaveBeenCalledTimes(2))
    expect(v2Notifications()).toHaveLength(1)
    markV2NotificationSeen(v2Notifications()[0].id)
    expect(v2UnreadNotificationCount()).toBe(0)
    mocks.list.mockResolvedValue({
      ok: [{ ...broken, status: "active", needsReconnect: false }],
    })
    refreshFromSocket()
    await waitFor(() => expect(v2Notifications()).toHaveLength(0))
    mocks.list.mockResolvedValue({ ok: [broken] })
    refreshFromSocket()
    await waitFor(() => expect(v2UnreadNotificationCount()).toBe(1))
  })

  it("refreshes immediately on revocation and preserves the notice on failed polls", async () => {
    mocks.list.mockResolvedValue({ ok: [] })
    mount()
    await waitFor(() =>
      expect(
        client.getQueryState(["connector-attention", "owner"])?.fetchStatus
      ).toBe("idle")
    )
    mocks.list.mockResolvedValue({ ok: [broken] })
    refreshFromSocket()
    await waitFor(() =>
      expect(v2Notifications()[0]?.title).toBe("Reconnect Telegram")
    )
    mocks.list.mockResolvedValue({ err: new Error("offline") })
    refreshFromSocket()
    await waitFor(() => expect(mocks.list).toHaveBeenCalledTimes(3))
    expect(v2Notifications()).toHaveLength(1)
  })

  it("does not ask users to reconnect for a transient sync error", async () => {
    mocks.list.mockResolvedValue({ ok: [{ ...broken, needsReconnect: false }] })
    mount()
    await waitFor(() => expect(v2Notifications()).toHaveLength(1))
    expect(v2Notifications()[0].title).toBe("My account needs attention")
    expect(v2Notifications()[0].body).not.toContain("Reconnect")
  })
})
