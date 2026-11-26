import { beforeEach, describe, expect, it, vi } from "vitest"
import {
  type ChatSocketEvent,
  ChatSocketEventSchema,
  threadTopic,
  userTopic,
} from "@/api/chatSocket"
import type { TranslateFn } from "@/i18n"

const toastErrorMock = vi.fn()
const fileErrorNotificationMock = vi.fn()
const requestSettingsMock = vi.fn()
const openProviderKeysMock = vi.fn()
const toggleNotificationsPopoverMock = vi.fn()

vi.mock("@/lib/toast", () => ({
  toast: {
    error: (...args: unknown[]) => toastErrorMock(...args),
  },
}))

vi.mock("@/lib/errors", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/errors")>()
  return {
    ...actual,
    fileErrorNotification: (...args: unknown[]) =>
      fileErrorNotificationMock(...args),
  }
})

vi.mock("@/hooks/useHomeScreen", () => ({
  requestSettings: (...args: unknown[]) => requestSettingsMock(...args),
}))

vi.mock("@/lib/providerKeys", () => ({
  openProviderKeys: (...args: unknown[]) => openProviderKeysMock(...args),
}))

vi.mock(
  "@/components/notifications/notificationList",
  async (importOriginal) => {
    const actual =
      await importOriginal<
        typeof import("@/components/notifications/notificationList")
      >()
    return {
      ...actual,
      toggleNotificationsPopover: (...args: unknown[]) =>
        toggleNotificationsPopoverMock(...args),
    }
  }
)

import { surfaceFailedMessageEvent } from "./ChatSocketContext"

const uid = "self-uid"
const t: TranslateFn = (key) => key

function failedFrame(overrides: Record<string, unknown> = {}): ChatSocketEvent {
  return ChatSocketEventSchema.parse({
    type: "message",
    topic: userTopic(uid),
    id: "msg-1",
    messageID: "msg-1",
    status: "failed",
    authorUID: uid,
    code: "wallet_funds_exhausted",
    failedAt: new Date().toISOString(),
    ...overrides,
  })
}

function progressFrame(
  status: "queued" | "running",
  overrides: Record<string, unknown> = {}
): ChatSocketEvent {
  return ChatSocketEventSchema.parse({
    type: "message",
    topic: threadTopic(uid, "thread-1"),
    id: "msg-1",
    messageID: "msg-1",
    status,
    authorUID: uid,
    ...overrides,
  })
}

describe("surfaceFailedMessageEvent", () => {
  beforeEach(() => {
    toastErrorMock.mockReset()
    fileErrorNotificationMock.mockReset()
    requestSettingsMock.mockReset()
    openProviderKeysMock.mockReset()
    toggleNotificationsPopoverMock.mockReset()
  })

  it("attaches Add credits and Connect API key actions for out-of-credits failures", () => {
    const seen = new Set<string>()
    surfaceFailedMessageEvent(failedFrame(), uid, seen, t)

    expect(toastErrorMock).toHaveBeenCalledTimes(1)
    const [title, options] = toastErrorMock.mock.calls[0] as [
      string,
      {
        description?: string
        action?: { label: string; onClick: () => void }
        cancel?: { label: string; onClick: () => void }
      },
    ]
    expect(title).toBe("Message not sent")
    expect(options.action?.label).toBe("Add credits")
    expect(options.cancel?.label).toBe("Connect API key")

    options.action?.onClick()
    expect(toggleNotificationsPopoverMock).toHaveBeenCalledWith(false)
    expect(requestSettingsMock).toHaveBeenCalledWith("usage")

    options.cancel?.onClick()
    expect(openProviderKeysMock).toHaveBeenCalledTimes(1)

    expect(fileErrorNotificationMock).toHaveBeenCalledTimes(1)
    const [, notifOpts] = fileErrorNotificationMock.mock.calls[0] as [
      unknown,
      { actions?: Array<{ id: string; label: string; role: string }> },
    ]
    expect(notifOpts.actions?.map((a) => a.id)).toEqual([
      "add_credits",
      "connect_api_key",
    ])
  })

  it("does not let a thread-topic progress frame re-arm a duplicate failure toast", () => {
    const seen = new Set<string>()

    surfaceFailedMessageEvent(failedFrame(), uid, seen, t)
    surfaceFailedMessageEvent(progressFrame("queued"), uid, seen, t)
    surfaceFailedMessageEvent(progressFrame("running"), uid, seen, t)
    surfaceFailedMessageEvent(failedFrame(), uid, seen, t)

    expect(toastErrorMock).toHaveBeenCalledTimes(1)
    expect(fileErrorNotificationMock).toHaveBeenCalledTimes(1)
  })

  it("does not let another author's progress frame re-arm the toast", () => {
    const seen = new Set<string>()

    surfaceFailedMessageEvent(failedFrame(), uid, seen, t)
    surfaceFailedMessageEvent(
      progressFrame("queued", { topic: userTopic(uid), authorUID: "other" }),
      uid,
      seen,
      t
    )
    surfaceFailedMessageEvent(failedFrame(), uid, seen, t)

    expect(toastErrorMock).toHaveBeenCalledTimes(1)
  })

  it("re-arms the failure toast when the author retries on their user topic", () => {
    const seen = new Set<string>()

    surfaceFailedMessageEvent(failedFrame(), uid, seen, t)
    surfaceFailedMessageEvent(
      progressFrame("queued", { topic: userTopic(uid), authorUID: uid }),
      uid,
      seen,
      t
    )
    surfaceFailedMessageEvent(failedFrame(), uid, seen, t)

    expect(toastErrorMock).toHaveBeenCalledTimes(2)
    expect(fileErrorNotificationMock).toHaveBeenCalledTimes(2)
  })
})
