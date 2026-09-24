import { TranslationProvider } from "solid-translate"
import { resetActivityIslandPresentationForTests } from "@/lib/activityIslandDevice"
import { render, waitFor } from "@solidjs/testing-library"
import { beforeEach, describe, expect, it, vi } from "vitest"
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
  getPlatformString: () => "ios",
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
  mocks.listeners.clear()
  resetActivityIslandPresentationForTests(true)
  resetV2NotificationsForTest()
  resetForegroundNotificationsForTest()
  resetActivityIslandNotificationsForTests()
})

async function mount() {
  render(() => (
    <TranslationProvider translations={{}}>
      <NativeNotificationsController />
    </TranslationProvider>
  ))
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
