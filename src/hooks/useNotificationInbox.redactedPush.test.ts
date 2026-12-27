import { QueryObserver } from "@tanstack/solid-query"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import type { InboxRow } from "@/api/notifications"
import { queryClient } from "@/lib/queryClient"
import {
  notificationInboxKey,
  refreshInboxNotification,
} from "@/hooks/useNotificationInbox"

// A redacted device push (#2928) carries the inbox row's id and nothing a
// person wrote. `refreshInboxNotification` is where its sender and text come
// from: it refetches the mounted inbox and reads that one row back.

const mocks = vi.hoisted(() => ({
  uid: "qa",
  listNotifications: vi.fn(),
}))

vi.mock("@/lib/firebase", async (importOriginal) => ({
  ...(await importOriginal<object>()),
  getActiveAuth: () => ({ currentUser: { uid: mocks.uid } }),
}))

vi.mock("@/api/notifications", async (importOriginal) => ({
  ...(await importOriginal<object>()),
  listNotifications: mocks.listNotifications,
}))

vi.mock("@/hooks/useChatAgentDirectory", () => ({
  refreshAgentDirectoryHeads: vi.fn(async () => undefined),
}))

const shareRow: InboxRow = {
  id: "n-share",
  type: "file_shared",
  actorUid: "ada-uid",
  title: "Project notes",
  body: "",
  resourceType: "agent_artifact",
  resourceId: "artifact-1",
  agentId: "agent-1",
  kgId: "",
  readAt: "",
  createdAt: "2026-12-15T10:00:00Z",
  read: false,
  metadata: { actorName: "Ada" },
}

let unsubscribe: (() => void) | undefined

/** Mount the inbox the way the shell does, served by `serve` on each fetch. */
function mountInbox(serve: () => Promise<{ items: InboxRow[] }>, uid = "qa") {
  const observer = new QueryObserver(queryClient, {
    queryKey: [...notificationInboxKey, uid],
    queryFn: serve,
    staleTime: 0,
    retry: false,
  })
  unsubscribe = observer.subscribe(() => {})
}

beforeEach(() => {
  mocks.uid = "qa"
  mocks.listNotifications.mockReset().mockResolvedValue({ items: [] })
})

afterEach(() => {
  unsubscribe?.()
  unsubscribe = undefined
  queryClient.clear()
})

describe("refreshInboxNotification", () => {
  it("returns the row a push names once the refetch has it", async () => {
    // The push can beat the row into the cached page: the first fetch ran
    // before the notification was written.
    const serve = vi
      .fn()
      .mockResolvedValueOnce({ items: [] })
      .mockResolvedValue({ items: [shareRow] })
    mountInbox(serve)
    // The shell's inbox has long loaded by the time a push lands.
    await vi.waitFor(() =>
      expect(queryClient.getQueryData([...notificationInboxKey, "qa"])).toEqual(
        { items: [] }
      )
    )

    const notification = await refreshInboxNotification("n-share", "qa")

    expect(serve).toHaveBeenCalledTimes(2)
    expect(notification).toMatchObject({
      notificationId: "n-share",
      type: "file_shared",
      actorName: "Ada",
      title: "Project notes",
      artifactId: "artifact-1",
    })
  })

  it("fetches the page itself when nothing has mounted the inbox yet", async () => {
    // Cold start: the push listener runs before the inbox subscribes, so
    // invalidating refetches nothing.
    mocks.listNotifications.mockResolvedValue({ items: [shareRow] })

    await expect(
      refreshInboxNotification("n-share", "qa")
    ).resolves.toMatchObject({ notificationId: "n-share", actorName: "Ada" })
    expect(mocks.listNotifications).toHaveBeenCalledTimes(1)
  })

  it("never fetches under the key of an account that is no longer signed in", async () => {
    mocks.uid = "other-account"
    mocks.listNotifications.mockResolvedValue({ items: [shareRow] })

    await expect(
      refreshInboxNotification("n-share", "qa")
    ).resolves.toBeUndefined()
    expect(mocks.listNotifications).not.toHaveBeenCalled()
  })

  it("returns undefined when the newest page does not hold the row", async () => {
    mountInbox(async () => ({ items: [shareRow] }))

    await expect(
      refreshInboxNotification("n-other", "qa")
    ).resolves.toBeUndefined()
  })

  it("reads only the receiving account's page", async () => {
    // Switching accounts keeps the other account's page in the cache; its
    // private rows must never answer a push for this one.
    mountInbox(async () => ({ items: [shareRow] }), "other-account")
    queryClient.setQueryData([...notificationInboxKey, "qa"], { items: [] })

    await expect(
      refreshInboxNotification("n-share", "qa")
    ).resolves.toBeUndefined()
  })

  it("returns undefined instead of throwing when the refetch fails", async () => {
    mountInbox(async () => {
      throw new Error("offline")
    })

    await expect(
      refreshInboxNotification("n-share", "qa")
    ).resolves.toBeUndefined()
  })
})
