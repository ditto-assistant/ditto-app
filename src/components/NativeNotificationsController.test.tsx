import { flush } from "solid-js"
import { TranslationProvider } from "solid-translate"
import { resetActivityIslandPresentationForTests } from "@/lib/activityIslandDevice"
import { render, waitFor } from "@solidjs/testing-library"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { nativeNotificationPermission } from "@/lib/nativeNotificationPermission"
import NativeNotificationsController from "./NativeNotificationsController"
import {
  getNotification,
  isNotificationUnread,
  notificationPeekQueue,
  notificationsPopoverOpen,
  resetNotificationsForTest,
  setVisibleThread,
  unreadNotificationCount,
} from "./notifications/notificationList"
import {
  presentForegroundNotification,
  resetForegroundNotificationsForTest,
} from "@/lib/foregroundNotifications"

const mocks = vi.hoisted(() => ({
  checkPermissions: vi.fn(),
  getToken: vi.fn(),
  registerDevice: vi.fn(),
  listeners: new Map<string, (event: any) => void>(),
  markRead: vi.fn(),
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
vi.mock("@/api/notifications", async (importActual) => ({
  ...(await importActual<typeof import("@/api/notifications")>()),
  markNotificationRead: mocks.markRead,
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
  mocks.markRead.mockResolvedValue(undefined)
  mocks.listeners.clear()
  resetActivityIslandPresentationForTests(true)
  resetNotificationsForTest()
  resetForegroundNotificationsForTest()
})

afterEach(() => resetNotificationsForTest())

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

describe("tapped notifications", () => {
  it("still refreshes the inbox when marking the tapped alert read fails", async () => {
    const { refreshNotificationInbox } =
      await import("@/hooks/useNotificationInbox")
    const unhandled = vi.fn()
    process.on("unhandledRejection", unhandled)
    try {
      // Offline taps fail the read request; that must not surface as an
      // unhandled rejection.
      mocks.markRead.mockRejectedValueOnce(new Error("offline"))
      await mount()
      await waitFor(() =>
        expect(mocks.listeners.has("notificationActionPerformed")).toBe(true)
      )
      mocks.listeners.get("notificationActionPerformed")!({
        notification: {
          id: "n-9",
          title: "Ada",
          body: "Shared",
          data: { notification_id: "n-9", kind: "notification" },
        },
      })
      await waitFor(() => expect(refreshNotificationInbox).toHaveBeenCalled())
      expect(mocks.markRead).toHaveBeenCalledWith("n-9")
      await new Promise((resolve) => setTimeout(resolve, 0))
      expect(unhandled).not.toHaveBeenCalled()
    } finally {
      process.off("unhandledRejection", unhandled)
    }
  })

  it("opens the notifications list for a held tool call instead of following its console href", async () => {
    const assign = vi.fn()
    vi.stubGlobal("location", { ...window.location, assign })
    try {
      await mount()
      await waitFor(() =>
        expect(mocks.listeners.has("notificationActionPerformed")).toBe(true)
      )
      expect(notificationsPopoverOpen()).toBe(false)
      mocks.listeners.get("notificationActionPerformed")!({
        notification: {
          id: "n-approval",
          title: "Approval needed: Create document",
          body: "It has not run.",
          data: {
            notificationId: "n-approval",
            kind: "tool_approval_requested",
            type: "tool_approval_requested",
            severity: "warning",
            href: "/approvals?id=a5aade86-f875-4d6e-8bf2-eefb789b6b1d",
            resourceType: "tool_approval",
            resourceId: "a5aade86-f875-4d6e-8bf2-eefb789b6b1d",
          },
        },
      })
      await waitFor(() => expect(notificationsPopoverOpen()).toBe(true))
      expect(assign).not.toHaveBeenCalled()
      expect(mocks.markRead).toHaveBeenCalledWith("n-approval")
    } finally {
      vi.unstubAllGlobals()
    }
  })
})

describe("native foreground completion delivery", () => {
  it("suppresses the visible thread through the real FCM callback and deduplicates a later socket delivery", async () => {
    await mount()
    setVisibleThread("graph-a", "main")
    receive("active")
    flush()
    expect(notificationPeekQueue()).toEqual([])
    expect(isNotificationUnread("srv:active")).toBe(false)
    expect(unreadNotificationCount()).toBe(0)
    setVisibleThread("", "")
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
      setVisibleThread("graph-a", "main")
      if (scenario === "settings") setVisibleThread("", "")
      receive(
        scenario,
        scenario === "other-thread" ? "other" : "main",
        scenario === "other-graph" ? "graph-b" : "graph-a",
        scenario === "task" ? "agent_job_completed" : "turn_completed"
      )
      flush()
      expect(notificationPeekQueue()).toEqual([`srv:${scenario}`])
      expect(getNotification(`srv:${scenario}`)).toMatchObject({
        severity: "info",
        feedback: { status: "info", retention: "history" },
      })
      expect(isNotificationUnread(`srv:${scenario}`)).toBe(true)
      expect(unreadNotificationCount()).toBe(1)
    }
  )

  it("does not mark background completion read, and allows foreground redelivery", async () => {
    await mount()
    setVisibleThread("graph-a", "main")
    mocks.listeners.get("appStateChange")!({ isActive: false })
    receive("background")
    flush()
    expect(notificationPeekQueue()).toEqual([])
    expect(isNotificationUnread("srv:background")).toBe(true)
    expect(unreadNotificationCount()).toBe(1)
    setVisibleThread("", "")
    mocks.listeners.get("appStateChange")!({ isActive: true })
    receive("background")
    flush()
    expect(notificationPeekQueue()).toEqual(["srv:background"])
    expect(getNotification("srv:background")).toMatchObject({
      severity: "info",
      feedback: { status: "info", retention: "history" },
    })
    expect(isNotificationUnread("srv:background")).toBe(true)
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
