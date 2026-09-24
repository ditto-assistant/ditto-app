import { render, waitFor } from "@solidjs/testing-library"
import { beforeEach, describe, expect, it, vi } from "vitest"
import {
  handleIncomingNotification,
  openFileNotification,
} from "@/hooks/useNotifications"
import NativeNotificationsController from "./NativeNotificationsController"
import {
  resetV2NotificationsForTest,
  setV2VisibleThread,
  v2UnreadNotificationCount,
} from "./v2/v2Notifications"
import {
  activityIslandNotifications,
  resetActivityIslandNotificationsForTests,
} from "@/lib/activityIslandNotifications"
import {
  presentForegroundNotification,
  resetForegroundNotificationsForTest,
} from "@/lib/foregroundNotifications"

const mocks = vi.hoisted(() => ({
  listeners: new Map<string, (event: any) => void>(),
  addListener: vi.fn(async (name: string, callback: (event: any) => void) => {
    mocks.listeners.set(name, callback)
    return { remove: vi.fn() }
  }),
  listNotifications: vi.fn(),
  markNotificationRead: vi.fn(async () => ({})),
}))
vi.mock("@/api/notifications", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/api/notifications")>()),
  listNotifications: mocks.listNotifications,
  markNotificationRead: mocks.markNotificationRead,
}))
vi.mock("@capacitor/app", () => ({
  App: {
    addListener: mocks.addListener,
    getState: async () => ({ isActive: true }),
    getLaunchUrl: async () => undefined,
  },
}))
vi.mock("@capacitor-firebase/messaging", () => ({
  FirebaseMessaging: {
    addListener: mocks.addListener,
    checkPermissions: async () => ({ receive: "prompt" }),
  },
  Importance: {},
  Visibility: {},
}))
vi.mock("@/lib/platform", () => ({
  isNativePlatform: () => true,
  isNativeIOSPlatform: () => true,
  isNativeAndroidPlatform: () => false,
}))
vi.mock("@/hooks/useAuth", () => ({
  useAuth: () => ({ user: () => ({ uid: "qa" }) }),
}))
vi.mock("@/hooks/useAccessibleKnowledgeGraphs", () => ({
  useAccessibleKnowledgeGraphs: () => ({ isPending: true }),
}))
vi.mock("@/lib/useDittoQuery", () => ({
  useDittoQuery: () => ({ isSuccess: false }),
}))
vi.mock("@/hooks/useNotificationInbox", () => ({
  refreshNotificationInbox: vi.fn(),
}))
vi.mock("@/hooks/useNotifications", () => ({
  handleIncomingNotification: vi.fn(),
  openFileNotification: vi.fn(),
}))
vi.mock("@/lib/dittoLiveActivity", () => ({
  UNAVAILABLE_LIVE_ACTIVITY_CAPABILITIES: {},
  getDittoLiveActivityCapabilities: async () => ({}),
  listenForDittoLiveActivityTokens: async () => undefined,
  endAllDittoLiveActivities: vi.fn(),
}))

beforeEach(() => {
  vi.clearAllMocks()
  mocks.listeners.clear()
  mocks.listNotifications.mockResolvedValue({ items: [] })
  resetV2NotificationsForTest()
  resetForegroundNotificationsForTest()
  resetActivityIslandNotificationsForTests()
})

function receiveRedacted(id: string, kind: string) {
  mocks.listeners.get("notificationReceived")!({
    notification: {
      id,
      title:
        kind === "file_shared"
          ? "A file was shared with you"
          : "Your task finished",
      body: "Open Ditto to see it.",
      data: {
        schemaVersion: "2",
        notificationId: id,
        type: kind,
        kind,
        actorUid: "ada",
        artifactId: "artifact-1",
        kgId: "main",
      },
    },
  })
}

async function mount() {
  render(() => <NativeNotificationsController />)
  await waitFor(() =>
    expect(mocks.listeners.has("notificationReceived")).toBe(true)
  )
}

function receive(
  id: string,
  sessionId = "main",
  graphId = "graph-a",
  kind = "turn_completed"
) {
  mocks.listeners.get("notificationReceived")!({
    notification: {
      id,
      title: "Ditto replied",
      body: "Ready",
      data: {
        notification_id: id,
        kind,
        type: kind,
        agent_id: sessionId,
        kg_id: graphId,
      },
    },
  })
}

describe("native foreground completion delivery", () => {
  it("suppresses the visible thread through the real FCM callback and deduplicates a later socket delivery", async () => {
    await mount()
    setV2VisibleThread("graph-a", "main")
    receive("active")
    expect(activityIslandNotifications()).toHaveLength(0)
    expect(v2UnreadNotificationCount()).toBe(0)
    setV2VisibleThread("", "")
    expect(
      presentForegroundNotification({
        id: "active",
        kind: "turn_completed",
        title: "Ditto replied",
        body: "Ready",
        graphId: "graph-a",
        sessionId: "main",
      })
    ).toBe(false)
  })

  it.each(["other-thread", "other-graph", "settings", "task"])(
    "keeps %s notifications",
    async (scenario) => {
      await mount()
      setV2VisibleThread("graph-a", "main")
      if (scenario === "settings") setV2VisibleThread("", "")
      receive(
        scenario,
        scenario === "other-thread" ? "other" : "main",
        scenario === "other-graph" ? "graph-b" : "graph-a",
        scenario === "task" ? "agent_job_completed" : "turn_completed"
      )
      expect(activityIslandNotifications()).toHaveLength(1)
      expect(v2UnreadNotificationCount()).toBe(1)
    }
  )

  it("does not mark background completion read, and allows foreground redelivery", async () => {
    await mount()
    setV2VisibleThread("graph-a", "main")
    mocks.listeners.get("appStateChange")!({ isActive: false })
    receive("background")
    expect(v2UnreadNotificationCount()).toBe(1)
    expect(activityIslandNotifications()).toHaveLength(0)
    setV2VisibleThread("", "")
    mocks.listeners.get("appStateChange")!({ isActive: true })
    receive("background")
    expect(activityIslandNotifications()).toHaveLength(1)
  })
})

describe("redacted native push delivery", () => {
  it("waits for authenticated inbox content before showing a file sharer", async () => {
    mocks.listNotifications.mockResolvedValue({
      items: [
        {
          id: "share-1",
          type: "file_shared",
          actorUid: "ada",
          title: "Project notes",
          body: "Ada shared Project notes",
          resourceType: "agent_artifact",
          resourceId: "artifact-1",
          agentId: "agent-1",
          kgId: "main",
          metadata: { actorName: "Ada" },
        },
      ],
    })
    await mount()

    receiveRedacted("share-1", "file_shared")
    expect(handleIncomingNotification).not.toHaveBeenCalled()
    await waitFor(() =>
      expect(handleIncomingNotification).toHaveBeenCalledWith(
        expect.objectContaining({
          actorName: "Ada",
          title: "Project notes",
          artifactId: "artifact-1",
        })
      )
    )
  })

  it("uses inbox text for a redacted foreground task alert", async () => {
    mocks.listNotifications.mockResolvedValue({
      items: [
        {
          id: "task-1",
          type: "agent_job_completed",
          title: "Research suppliers finished",
          body: "The report is ready.",
          metadata: {},
        },
      ],
    })
    await mount()

    receiveRedacted("task-1", "agent_job_completed")
    await waitFor(() =>
      expect(activityIslandNotifications()[0]).toMatchObject({
        title: "Research suppliers finished",
        body: "The report is ready.",
      })
    )
  })

  it("keeps the generic push copy when inbox recovery fails", async () => {
    mocks.listNotifications.mockRejectedValue(new Error("offline"))
    await mount()

    receiveRedacted("share-2", "file_shared")
    await waitFor(() =>
      expect(activityIslandNotifications()[0]).toMatchObject({
        title: "A file was shared with you",
        body: "Open Ditto to see it.",
      })
    )
    expect(handleIncomingNotification).not.toHaveBeenCalled()
  })

  it("shows safe generic copy if the inbox request stalls", async () => {
    await mount()
    mocks.listNotifications.mockReturnValue(new Promise(() => {}))
    vi.useFakeTimers()
    try {
      receiveRedacted("task-stalled", "agent_job_completed")
      await vi.advanceTimersByTimeAsync(3_000)
      expect(activityIslandNotifications()[0]).toMatchObject({
        title: "Your task finished",
        body: "Open Ditto to see it.",
      })
    } finally {
      vi.useRealTimers()
    }
  })

  it("opens a redacted file notification without caching generic text as content", async () => {
    await mount()

    mocks.listeners.get("notificationActionPerformed")!({
      notification: {
        id: "share-3",
        title: "A file was shared with you",
        body: "Open Ditto to see it.",
        data: {
          schemaVersion: "2",
          notificationId: "share-3",
          type: "file_shared",
          artifactId: "artifact-3",
          actorName: "Should not be used",
          title: "Should not be used",
          body: "Should not be used",
        },
      },
    })

    expect(openFileNotification).toHaveBeenCalledWith(
      expect.objectContaining({
        actorName: "",
        title: "",
        body: "",
        artifactId: "artifact-3",
      })
    )
    expect(v2UnreadNotificationCount()).toBe(0)
  })
})
