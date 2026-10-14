import { TranslationProvider } from "solid-translate"
import { resetActivityIslandPresentationForTests } from "@/lib/activityIslandDevice"
import { render, waitFor } from "@solidjs/testing-library"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { nativeNotificationPermission } from "@/lib/nativeNotificationPermission"
import NativeNotificationsController from "./NativeNotificationsController"
import {
  getV2Notification,
  isV2NotificationUnread,
  resetV2NotificationsForTest,
  setV2VisibleThread,
  v2NotificationPeekQueue,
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
  checkPermissions: vi.fn(),
  getToken: vi.fn(),
  registerDevice: vi.fn(),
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
    checkPermissions: mocks.checkPermissions,
    getToken: mocks.getToken,
  },
  Importance: {},
  Visibility: {},
}))
vi.mock("@/api/nativeNotifications", () => ({
  registerNativeNotificationDevice: mocks.registerDevice,
  registerLiveActivityToken: vi.fn(),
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
  vi.clearAllMocks()
  mocks.checkPermissions.mockResolvedValue({ receive: "prompt" })
  mocks.getToken.mockResolvedValue({ token: "same-token" })
  mocks.registerDevice.mockResolvedValue(undefined)
  mocks.listeners.clear()
  resetActivityIslandPresentationForTests(true)
  resetV2NotificationsForTest()
  resetForegroundNotificationsForTest()
  resetActivityIslandNotificationsForTests()
})

afterEach(() => resetV2NotificationsForTest())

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
    expect(v2NotificationPeekQueue()).toEqual([])
    expect(isV2NotificationUnread("srv:active")).toBe(false)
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
      expect(v2NotificationPeekQueue()).toEqual([`srv:${scenario}`])
      expect(getV2Notification(`srv:${scenario}`)).toMatchObject({
        severity: "info",
        feedback: { status: "info", retention: "history" },
      })
      expect(isV2NotificationUnread(`srv:${scenario}`)).toBe(true)
      expect(activityIslandNotifications()).toEqual([])
      expect(v2UnreadNotificationCount()).toBe(1)
    }
  )

  it("does not mark background completion read, and allows foreground redelivery", async () => {
    await mount()
    setV2VisibleThread("graph-a", "main")
    mocks.listeners.get("appStateChange")!({ isActive: false })
    receive("background")
    expect(v2NotificationPeekQueue()).toEqual([])
    expect(isV2NotificationUnread("srv:background")).toBe(true)
    expect(v2UnreadNotificationCount()).toBe(1)
    expect(activityIslandNotifications()).toHaveLength(0)
    setV2VisibleThread("", "")
    mocks.listeners.get("appStateChange")!({ isActive: true })
    receive("background")
    expect(v2NotificationPeekQueue()).toEqual(["srv:background"])
    expect(getV2Notification("srv:background")).toMatchObject({
      severity: "info",
      feedback: { status: "info", retention: "history" },
    })
    expect(isV2NotificationUnread("srv:background")).toBe(true)
    expect(activityIslandNotifications()).toEqual([])
  })
})

describe("native permission changes in device settings", () => {
  it("re-checks revoked permission on foreground and registers again after re-enabling", async () => {
    mocks.checkPermissions.mockResolvedValue({ receive: "granted" })
    await mount()
    await waitFor(() => expect(mocks.registerDevice).toHaveBeenCalledTimes(1))

    mocks.listeners.get("appStateChange")!({ isActive: false })
    mocks.checkPermissions.mockResolvedValue({ receive: "denied" })
    mocks.listeners.get("appStateChange")!({ isActive: true })
    await waitFor(() => expect(nativeNotificationPermission()).toBe("denied"))
    // FCM may still deliver a token while system notifications are disabled.
    mocks.listeners.get("tokenReceived")!({ token: "revoked-token" })
    expect(mocks.registerDevice).toHaveBeenCalledTimes(1)

    mocks.listeners.get("appStateChange")!({ isActive: false })
    mocks.checkPermissions.mockResolvedValue({ receive: "granted" })
    mocks.listeners.get("appStateChange")!({ isActive: true })
    await waitFor(() => expect(nativeNotificationPermission()).toBe("granted"))
    await waitFor(() => expect(mocks.registerDevice).toHaveBeenCalledTimes(2))
    expect(mocks.registerDevice.mock.calls[1][1].token).toBe("same-token")
  })

  it("ignores a token lookup that finishes after permission is revoked", async () => {
    let resolveToken!: (value: { token: string }) => void
    mocks.getToken.mockReturnValue(
      new Promise((resolve) => {
        resolveToken = resolve
      })
    )
    mocks.checkPermissions.mockResolvedValue({ receive: "granted" })
    await mount()
    await waitFor(() => expect(mocks.getToken).toHaveBeenCalled())
    mocks.checkPermissions.mockResolvedValue({ receive: "denied" })
    mocks.listeners.get("appStateChange")!({ isActive: true })
    await waitFor(() => expect(nativeNotificationPermission()).toBe("denied"))
    resolveToken({ token: "late-token" })
    await Promise.resolve()
    expect(mocks.registerDevice).not.toHaveBeenCalled()
  })
})
