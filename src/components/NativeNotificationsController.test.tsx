import { flush } from "solid-js"
import { TranslationProvider } from "solid-translate"
import { resetActivityIslandPresentationForTests } from "@/lib/activityIslandDevice"
import { render, waitFor } from "@solidjs/testing-library"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { nativeNotificationPermission } from "@/lib/nativeNotificationPermission"
import { NotificationSchema } from "@/api/notifications"
import { handleIncomingNotification } from "@/hooks/useNotifications"
import NativeNotificationsController from "./NativeNotificationsController"
import {
  getNotification,
  isNotificationUnread,
  notificationPeekQueue,
  notificationsPopoverOpen,
  resetNotificationsForTest,
  runNotificationAction,
  setVisibleThread,
  unreadNotificationCount,
  upsertNotification,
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
  allow: vi.fn(),
  refreshInboxNotification: vi.fn(),
  uid: "qa",
  android: false,
  createChannels: vi.fn(),
  removeLegacyChannel: vi.fn(),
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
}))
vi.mock("@/lib/androidNotificationChannels", () => ({
  createAndroidNotificationChannels: mocks.createChannels,
  removeLegacyAndroidChannel: mocks.removeLegacyChannel,
}))
vi.mock("@/api/nativeNotifications", () => ({
  registerNativeNotificationDevice: mocks.registerDevice,
  registerLiveActivityToken: vi.fn(),
}))
vi.mock("@/lib/platform", () => ({
  getPlatformString: () => "ios",
  isNativePlatform: () => true,
  isNativeIOSPlatform: () => !mocks.android,
  isNativeAndroidPlatform: () => mocks.android,
}))
vi.mock("@/hooks/useAuth", () => ({
  useAuth: () => ({ user: () => ({ uid: mocks.uid }) }),
}))
vi.mock("@/hooks/useAccessibleKnowledgeGraphs", () => ({
  useAccessibleKnowledgeGraphs: () => ({ isPending: true }),
}))
vi.mock("@/lib/useDittoQuery", () => ({
  useDittoQuery: () => ({ isSuccess: false }),
}))
vi.mock("@/hooks/toolApprovalDecisions", () => ({
  allowToolApproval: mocks.allow,
  declineToolApproval: vi.fn(),
}))
vi.mock("@/hooks/useNotificationInbox", () => ({
  refreshNotificationInbox: vi.fn(),
  refreshInboxNotification: mocks.refreshInboxNotification,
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
  mocks.refreshInboxNotification.mockResolvedValue(undefined)
  mocks.uid = "qa"
  mocks.android = false
  mocks.createChannels.mockResolvedValue(undefined)
  mocks.removeLegacyChannel.mockResolvedValue(undefined)
  mocks.listeners.clear()
  resetActivityIslandPresentationForTests(true)
  resetNotificationsForTest()
  resetForegroundNotificationsForTest()
})

afterEach(() => resetNotificationsForTest())

function renderController() {
  render(() => (
    <TranslationProvider translations={{}}>
      <NativeNotificationsController />
    </TranslationProvider>
  ))
}

async function mount() {
  renderController()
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

describe("Android alert categories", () => {
  beforeEach(() => {
    mocks.android = true
    mocks.checkPermissions.mockResolvedValue({ receive: "granted" })
  })

  it("tells the server only once the channels exist, then drops the old one", async () => {
    let created!: () => void
    mocks.createChannels.mockReturnValue(
      new Promise<void>((resolve) => (created = resolve))
    )
    renderController()
    await waitFor(() => expect(mocks.createChannels).toHaveBeenCalled())
    expect(mocks.registerDevice).not.toHaveBeenCalled()
    created()
    await waitFor(() => expect(mocks.removeLegacyChannel).toHaveBeenCalled())
    expect(mocks.registerDevice.mock.lastCall?.[1]).toMatchObject({
      platform: "android",
      supportsCategories: true,
      mutedCategories: [],
    })
  })

  it("keeps the old channels when the new ones can't be made", async () => {
    mocks.createChannels.mockRejectedValue(new Error("unavailable"))
    await mount()
    await waitFor(() => expect(mocks.registerDevice).toHaveBeenCalled())
    expect(mocks.registerDevice.mock.lastCall?.[1].supportsCategories).toBe(
      false
    )
    expect(mocks.removeLegacyChannel).not.toHaveBeenCalled()
  })

  it("keeps the old channels when the server didn't hear of the new ones", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined)
    mocks.registerDevice.mockRejectedValue(new Error("offline"))
    await mount()
    await waitFor(() =>
      expect(warn).toHaveBeenCalledWith(
        "[notifications] Unable to register device token",
        expect.anything()
      )
    )
    expect(mocks.removeLegacyChannel).not.toHaveBeenCalled()
    warn.mockRestore()
  })
})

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
})

describe("the buttons of a phone notification", () => {
  const press = async (actionId: string) => {
    await mount()
    await waitFor(() =>
      expect(mocks.listeners.has("notificationActionPerformed")).toBe(true)
    )
    mocks.listeners.get("notificationActionPerformed")!({
      actionId,
      notification: {
        id: "n-1",
        data: {
          category: "COMPUTER_APPROVAL",
          approvalId: "approval-1",
          allowGrantMinutes: 15,
        },
      },
    })
  }
  const notRun = {
    notRun: "Nothing was run.",
    closed: false,
    toolChanged: true,
  }

  it.each([
    ["APPROVE_ACTION", undefined, notRun],
    ["APPROVE_15M_ACTION", 15, false],
  ])(
    "leaves the notice of what came of it uncovered (%s)",
    async (action, minutes, answer) => {
      mocks.allow.mockResolvedValue(answer)
      await press(action)
      await waitFor(() => expect(mocks.allow).toHaveBeenCalled())
      await Promise.resolve()
      flush()
      expect(notificationsPopoverOpen()).toBe(false)
      expect(mocks.allow).toHaveBeenCalledWith(
        "approval-1",
        {
          shownMark: undefined,
          fromNotification: true,
          grantDurationMinutes: minutes,
        },
        expect.any(Function)
      )
    }
  )
})

describe("native foreground completion delivery", () => {
  it("opens a linkless foreground workflow notification through the tap router", async () => {
    await mount()
    receive("workflow", "main", "", "workflow_run_finished")
    flush()
    await runNotificationAction("srv:workflow", "open")
    expect(mocks.markRead).toHaveBeenCalledWith("workflow")
  })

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

// A redacted push says "A file was shared with you" / "Open Ditto to see it."
// and carries identifiers only. Its text must come from the inbox.
describe("redacted foreground pushes (#2928)", () => {
  function receiveRedacted(id: string, type: string, extra = {}) {
    mocks.listeners.get("notificationReceived")!({
      notification: {
        id: `fcm-${id}`,
        title: "A file was shared with you",
        body: "Open Ditto to see it.",
        data: { notificationId: id, type, schemaVersion: "2", ...extra },
      },
    })
  }

  it("hands a share to the in-app flow with its sender from the inbox row", async () => {
    const row = NotificationSchema.parse({
      notificationId: "n-share",
      type: "file_shared",
      actorName: "Ada",
      title: "Project notes",
      artifactId: "artifact-1",
    })
    mocks.refreshInboxNotification.mockResolvedValue(row)
    await mount()

    receiveRedacted("n-share", "file_shared", { artifactId: "artifact-1" })

    await waitFor(() =>
      expect(handleIncomingNotification).toHaveBeenCalledWith(row)
    )
    expect(mocks.refreshInboxNotification).toHaveBeenCalledWith("n-share", "qa")
    expect(handleIncomingNotification).toHaveBeenCalledTimes(1)
  })

  it("resolves an encrypted Space's push, link included, from the inbox row", async () => {
    mocks.refreshInboxNotification.mockResolvedValue(
      NotificationSchema.parse({
        notificationId: "n-sealed",
        type: "workflow_needs_you",
        kind: "workflow_needs_you",
        title: "Approve the supplier email",
        body: "Outreach is waiting for you.",
        href: "/workflows/recipe/runs/run",
      })
    )
    await mount()

    receiveRedacted("n-sealed", "workflow_needs_you", {
      schemaVersion: "1",
      kind: "workflow_needs_you",
      actorName: "Ditto",
      title: "",
      body: "",
      href: "",
    })

    await waitFor(() =>
      expect(getNotification("srv:n-sealed")).toMatchObject({
        title: "Approve the supplier email",
        body: "Outreach is waiting for you.",
        feedback: { actions: [{ id: "open", label: "Open", role: "primary" }] },
      })
    )
  })

  it("never seeds the share flow from the generic copy when the row is missing", async () => {
    await mount()

    receiveRedacted("n-missing", "file_shared")

    await waitFor(() =>
      expect(notificationPeekQueue()).toEqual(["srv:n-missing"])
    )
    expect(handleIncomingNotification).not.toHaveBeenCalled()
    // The generic copy is still true, so it is what the toast says. The entry
    // names its inbox row, so the server can still reconcile and read it.
    expect(getNotification("srv:n-missing")).toMatchObject({
      title: "A file was shared with you",
      serverId: "n-missing",
    })
  })

  it("lets the socket's share replace the generic toast when the row is missing", async () => {
    await mount()

    receiveRedacted("n-late", "file_shared")
    await waitFor(() => expect(notificationPeekQueue()).toEqual(["srv:n-late"]))

    // The same share then arrives over the WebSocket, through the real flow.
    const { handleIncomingNotification: realHandle } = await vi.importActual<
      typeof import("@/hooks/useNotifications")
    >("@/hooks/useNotifications")
    realHandle(
      NotificationSchema.parse({
        notificationId: "n-late",
        type: "file_shared",
        actorName: "Ada",
        title: "Project notes",
        artifactId: "artifact-1",
      })
    )
    flush()

    expect(notificationPeekQueue()).toEqual(["srv:n-late"])
    expect(getNotification("srv:n-late")).toMatchObject({
      title: "Ada shared a file",
      body: "Project notes",
      feedback: { actions: [{ id: "open", label: "View", role: "primary" }] },
    })
  })

  it("shows the inbox row's text instead of the generic copy", async () => {
    mocks.refreshInboxNotification.mockResolvedValue(
      NotificationSchema.parse({
        notificationId: "n-done",
        type: "agent_job_completed",
        kind: "agent_job_completed",
        title: "Research suppliers finished",
        body: "Three quotes are ready.",
      })
    )
    await mount()

    receiveRedacted("n-done", "agent_job_completed", {
      kind: "agent_job_completed",
    })

    await waitFor(() =>
      expect(getNotification("srv:n-done")).toMatchObject({
        title: "Research suppliers finished",
        body: "Three quotes are ready.",
      })
    )
  })

  it("presents nothing when the account changed while the row loaded", async () => {
    let finish!: (row: unknown) => void
    mocks.refreshInboxNotification.mockReturnValue(
      new Promise((resolve) => (finish = resolve))
    )
    await mount()

    receiveRedacted("n-share", "file_shared")
    mocks.uid = "other-account"
    finish(
      NotificationSchema.parse({
        notificationId: "n-share",
        type: "file_shared",
        actorName: "Ada",
      })
    )
    await Promise.resolve()
    await Promise.resolve()

    expect(handleIncomingNotification).not.toHaveBeenCalled()
    expect(notificationPeekQueue()).toEqual([])
  })

  it("keeps the inbox's decision fields on the presented entry", async () => {
    // The refresh hydrates the authoritative row before the toast; the push
    // must not replace it with a projection that drops Allow / Don't run.
    mocks.refreshInboxNotification.mockImplementation(async () => {
      upsertNotification({
        ...getNotification("srv:n-approval"),
        id: "srv:n-approval",
        serverId: "n-approval",
        kind: "tool_approval",
        title: "Allow send_email?",
        body: "Ditto wants to send an email.",
        timestamp: Date.now(),
        approvalId: "approval-1",
        actionable: true,
      } as Parameters<typeof upsertNotification>[0])
      return NotificationSchema.parse({
        notificationId: "n-approval",
        type: "tool_approval_requested",
        kind: "tool_approval_requested",
        title: "Allow send_email?",
        body: "Ditto wants to send an email.",
        resourceType: "tool_approval",
        resourceId: "approval-1",
        actionable: true,
      })
    })
    await mount()

    receiveRedacted("n-approval", "tool_approval_requested", {
      kind: "tool_approval_requested",
    })

    await waitFor(() =>
      expect(notificationPeekQueue()).toEqual(["srv:n-approval"])
    )
    expect(getNotification("srv:n-approval")).toMatchObject({
      approvalId: "approval-1",
      actionable: true,
      title: "Allow send_email?",
    })
  })
})
