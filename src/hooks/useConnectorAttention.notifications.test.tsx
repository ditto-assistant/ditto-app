import { flush } from "solid-js"
import { cleanup, render, waitFor } from "@solidjs/testing-library"
import { QueryClient, QueryClientProvider } from "@tanstack/solid-query"
import { createEffect, createSignal } from "solid-js"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import type { Connection } from "@/api/connectors"
import { ChatSocketEventSchema, userTopic } from "@/api/chatSocket"
import { applyConnectorRealtimeEvent } from "@/contexts/ChatSocketContext"
import {
  markNotificationSeen,
  notificationList,
  resetNotificationsForTest,
  setNotificationScope,
  unreadNotificationCount,
} from "@/components/notifications/notificationList"
import {
  createQueryInvalidationQueue,
  invalidateConnectorQuery,
} from "@/lib/chatSocketBridge"
import { useConnectorAttention } from "./useConnectorAttention"

const mocks = vi.hoisted(() => ({
  list: vi.fn(),
  durableInbox: true,
  user: () => ({ uid: "owner" }) as { uid: string } | undefined,
  github: () => ({
    isSuccess: false,
    isPlaceholderData: false,
    data: { reauthorizationRequired: false },
  }),
}))
vi.mock("@/api/connectors", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/api/connectors")>()),
  listConnections: mocks.list,
}))
vi.mock("@/hooks/useAuth", () => ({
  useAuth: () => ({ user: () => mocks.user() }),
}))
vi.mock("@/hooks/useFeatures", () => ({
  useFeature: (flag: string) => () =>
    flag === "notifications" ? mocks.durableInbox : true,
}))
vi.mock("@/hooks/useGitHub", () => ({
  useGitHubStatus: () => ({
    get isSuccess() {
      return mocks.github().isSuccess
    },
    get isPlaceholderData() {
      return mocks.github().isPlaceholderData
    },
    get data() {
      return mocks.github().data
    },
  }),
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

beforeEach(() => {
  mocks.durableInbox = true
  mocks.user = () => ({ uid: "owner" })
  mocks.github = () => ({
    isSuccess: false,
    isPlaceholderData: false,
    data: { reauthorizationRequired: false },
  })
  localStorage.clear()
})

afterEach(() => {
  cleanup()
  client.clear()
  resetNotificationsForTest()
  mocks.list.mockReset()
})

function mount() {
  const Shell = () => {
    createEffect(
      () => mocks.user()?.uid ?? "",
      (uid) => {
        setNotificationScope(uid)
        flush()
      }
    )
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
  it("keeps GitHub attention unread when switching back to a previously seen account", async () => {
    const [user, setUser] = createSignal<{ uid: string } | undefined>({
      uid: "owner",
    })
    mocks.user = user
    mocks.github = () => ({
      isSuccess: true,
      isPlaceholderData: false,
      data: { reauthorizationRequired: true },
    })
    mocks.list.mockResolvedValue({ ok: [] })
    mount()
    await waitFor(() =>
      expect(notificationList()[0]?.title).toBe("GitHub needs attention")
    )
    markNotificationSeen(notificationList()[0].id)
    setUser({ uid: "other-owner" })
    flush()
    await waitFor(() => expect(unreadNotificationCount()).toBe(1))
    markNotificationSeen(notificationList()[0].id)
    setUser({ uid: "owner" })
    flush()
    await waitFor(() => expect(unreadNotificationCount()).toBe(1))
    setUser(undefined)
    flush()
    await waitFor(() => expect(notificationList()).toHaveLength(0))
  })

  it("re-raises broken connections unread after switching accounts, including returning to a seen account", async () => {
    const [user, setUser] = createSignal<{ uid: string } | undefined>({
      uid: "owner",
    })
    mocks.user = user
    mocks.list.mockResolvedValue({ ok: [broken] })
    mount()
    await waitFor(() => expect(unreadNotificationCount()).toBe(1))
    markNotificationSeen(notificationList()[0].id)
    flush()
    expect(unreadNotificationCount()).toBe(0)
    setUser({ uid: "other-owner" })
    flush()
    await waitFor(() =>
      expect(
        client.getQueryState(["connector-attention", "other-owner"])?.status
      ).toBe("success")
    )
    await waitFor(() => expect(unreadNotificationCount()).toBe(1))
    markNotificationSeen(notificationList()[0].id)
    setUser({ uid: "owner" })
    flush()
    await waitFor(() => expect(unreadNotificationCount()).toBe(1))
    setUser(undefined)
    flush()
    await waitFor(() => expect(notificationList()).toHaveLength(0))
  })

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
      expect(notificationList()[0]?.title).toBe("Reconnect Telegram")
    )
  })

  it("shows persisted reconnect state on launch and clears after recovery", async () => {
    mocks.list.mockResolvedValue({ ok: [broken] })
    mount()
    await waitFor(() => expect(notificationList()).toHaveLength(1))
    expect(notificationList()[0]).toMatchObject({
      title: "Reconnect Telegram",
      href: "/settings/apps",
      severity: "warning",
      body: "Reconnect Telegram to resume updates. Your imported history is kept.",
    })
    refreshFromSocket()
    await waitFor(() => expect(mocks.list).toHaveBeenCalledTimes(2))
    expect(notificationList()).toHaveLength(1)
    markNotificationSeen(notificationList()[0].id)
    flush()
    expect(unreadNotificationCount()).toBe(0)
    mocks.list.mockResolvedValue({
      ok: [{ ...broken, status: "active", needsReconnect: false }],
    })
    refreshFromSocket()
    await waitFor(() => expect(notificationList()).toHaveLength(0))
    mocks.list.mockResolvedValue({ ok: [broken] })
    refreshFromSocket()
    await waitFor(() => expect(unreadNotificationCount()).toBe(1))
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
      expect(notificationList()[0]?.title).toBe("Reconnect Telegram")
    )
    mocks.list.mockResolvedValue({ err: new Error("offline") })
    refreshFromSocket()
    await waitFor(() => expect(mocks.list).toHaveBeenCalledTimes(3))
    expect(notificationList()).toHaveLength(1)
  })

  it("does not ask users to reconnect for a transient sync error", async () => {
    mocks.list.mockResolvedValue({ ok: [{ ...broken, needsReconnect: false }] })
    mount()
    await waitFor(() => expect(notificationList()).toHaveLength(1))
    expect(notificationList()[0].title).toBe("My account needs attention")
    expect(notificationList()[0].body).not.toContain("Reconnect")
  })
})

describe("WhatsApp reconnect notification ownership", () => {
  it("does not duplicate the preference-gated durable alert", async () => {
    mocks.list.mockResolvedValue({ ok: [{ ...broken, provider: "whatsapp" }] })
    mount()
    await waitFor(() => expect(mocks.list).toHaveBeenCalled())
    await waitFor(() =>
      expect(
        client.getQueryData(["connector-attention", "owner"])
      ).toBeDefined()
    )
    expect(
      notificationList().filter((n) =>
        n.id.includes("connector-attention:whatsapp")
      )
    ).toHaveLength(0)
  })
  it("keeps a public-label fallback when the durable inbox is off", async () => {
    mocks.durableInbox = false
    mocks.list.mockResolvedValue({
      ok: [
        { ...broken, provider: "whatsapp", displayName: "private phone label" },
      ],
    })
    mount()
    await waitFor(() =>
      expect(
        notificationList().some((n) => n.title === "Reconnect WhatsApp")
      ).toBe(true)
    )
    expect(JSON.stringify(notificationList())).not.toContain(
      "private phone label"
    )
    mocks.list.mockResolvedValue({
      ok: [
        {
          ...broken,
          provider: "whatsapp",
          status: "active",
          needsReconnect: false,
        },
      ],
    })
    refreshFromSocket()
    await waitFor(() =>
      expect(
        notificationList().some((n) => n.title === "Reconnect WhatsApp")
      ).toBe(false)
    )
  })
})
