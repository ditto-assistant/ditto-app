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
    revision: 2,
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
    revision: 1,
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
        retention?: string
        action?: { label: string; onClick: () => void }
        cancel?: { label: string; onClick: () => void }
      },
    ]
    expect(title).toBe("Message not sent")
    expect(options.retention).toBe("transient")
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

  it("doesn't call Ditto's report on a workflow run an unsent message", () => {
    const retryTurn = vi.fn(async () => undefined)
    for (const code of ["wallet_funds_exhausted", "generation_failed"]) {
      toastErrorMock.mockReset()
      fileErrorNotificationMock.mockReset()
      surfaceFailedMessageEvent(
        failedFrame({
          code,
          retryable: true,
          clientMessageID: "workflow-run:0a1b:failed",
        }),
        uid,
        new Set<string>(),
        t,
        retryTurn
      )
      const [title, options] = toastErrorMock.mock.calls[0] as [
        string,
        { description?: string },
      ]
      expect(title).toBe("Ditto couldn't respond to a workflow")
      expect(options.description).not.toMatch(/message|try again/i)
      const [notice, context] = fileErrorNotificationMock.mock.calls[0] as [
        { message: string },
        { actions?: Array<{ id: string }> },
      ]
      expect(notice.message).toBe(options.description)
      expect(context.actions?.map((a) => a.id) ?? []).not.toContain("retry")
    }
  })

  it("dedupes duplicate deliveries and ignores replayed user-topic or thread-topic progress frames", () => {
    const seen = new Set<string>()
    const attemptOne = failedFrame({
      failedAt: new Date().toISOString(),
      revision: 2,
    })

    surfaceFailedMessageEvent(attemptOne, uid, seen, t)
    surfaceFailedMessageEvent(progressFrame("queued"), uid, seen, t)
    surfaceFailedMessageEvent(
      progressFrame("queued", { topic: userTopic(uid) }),
      uid,
      seen,
      t
    )
    surfaceFailedMessageEvent(
      progressFrame("running", { topic: userTopic(uid) }),
      uid,
      seen,
      t
    )
    surfaceFailedMessageEvent(
      { ...attemptOne, topic: threadTopic(uid, "thread-1") },
      uid,
      seen,
      t
    )
    surfaceFailedMessageEvent(attemptOne, uid, seen, t)

    expect(toastErrorMock).toHaveBeenCalledTimes(1)
    expect(fileErrorNotificationMock).toHaveBeenCalledTimes(1)
  })

  it("surfaces a new toast when a retried attempt fails again with a new failedAt/revision", () => {
    const seen = new Set<string>()
    const firstFailedAt = new Date(Date.now() - 2_000).toISOString()
    const retryFailedAt = new Date().toISOString()

    surfaceFailedMessageEvent(
      failedFrame({ failedAt: firstFailedAt, revision: 2 }),
      uid,
      seen,
      t
    )
    surfaceFailedMessageEvent(
      failedFrame({ failedAt: retryFailedAt, revision: 4 }),
      uid,
      seen,
      t
    )

    expect(toastErrorMock).toHaveBeenCalledTimes(2)
    expect(fileErrorNotificationMock).toHaveBeenCalledTimes(2)
  })

  it("offers key management when the person's API key hit its spending limit", () => {
    surfaceFailedMessageEvent(
      failedFrame({ code: "provider_key_limit_reached" }),
      uid,
      new Set<string>(),
      t
    )
    const [, options] = toastErrorMock.mock.calls[0] as [
      string,
      { description?: string; action?: { label: string } },
    ]
    expect(options.description).toContain("Raise the limit")
    expect(options.action?.label).toBe("Manage API keys")
  })

  it("shows provider-specific guidance on toast and drawer for provider_insufficient_credits", () => {
    const seen = new Set<string>()
    surfaceFailedMessageEvent(
      failedFrame({ code: "provider_insufficient_credits" }),
      uid,
      seen,
      t
    )

    const expected =
      "Your selected AI provider is out of credits. Add provider credits, switch models, or remove your API key to use Ditto billing. Your message is saved."
    expect(toastErrorMock).toHaveBeenCalledTimes(1)
    const [title, options] = toastErrorMock.mock.calls[0] as [
      string,
      {
        description?: string
        action?: { label: string; onClick: () => void }
      },
    ]
    expect(title).toBe("Message not sent")
    expect(options.description).toBe(expected)
    expect(options.action?.label).toBe("Manage API keys")

    expect(fileErrorNotificationMock).toHaveBeenCalledTimes(1)
    const [filedError, notifOpts] = fileErrorNotificationMock.mock.calls[0] as [
      { message?: string },
      { actions?: Array<{ id: string }> },
    ]
    expect(filedError.message).toBe(expected)
    expect(notifOpts.actions?.map((a) => a.id)).toEqual(["manage_keys"])
  })

  it("files one notice with Try again and Send feedback for a retryable failure", () => {
    const retry = vi.fn(async () => undefined)
    const event = failedFrame({ code: "generation_failed", retryable: true })
    surfaceFailedMessageEvent(event, uid, new Set<string>(), t, retry)

    expect(toastErrorMock).not.toHaveBeenCalled()
    expect(fileErrorNotificationMock).toHaveBeenCalledTimes(1)
    const [notice, filed] = fileErrorNotificationMock.mock.calls[0] as [
      { title: string; message: string },
      {
        actions: Array<{ id: string; label: string }>
        runtime: { actions: Record<string, () => void> }
      },
    ]
    expect(notice.title).toBe("Ditto couldn't respond")
    expect(notice.message).toContain("may be temporary")
    expect(filed.actions.map((a) => a.label)).toEqual([
      "Try again",
      "Send feedback",
    ])
    filed.runtime.actions.retry()
    expect(retry).toHaveBeenCalledWith(event)
  })

  it("keeps a plan failure's own fix even when the turn is retryable", () => {
    surfaceFailedMessageEvent(
      failedFrame({ code: "wallet_funds_exhausted", retryable: true }),
      uid,
      new Set<string>(),
      t,
      vi.fn(async () => undefined)
    )
    const [, options] = toastErrorMock.mock.calls[0] as [
      string,
      { action?: { label: string } },
    ]
    expect(options.action?.label).toBe("Add credits")
  })

  it("offers no retry for a failure the server says cannot be retried", () => {
    surfaceFailedMessageEvent(
      failedFrame({ code: "generation_failed", retryable: false }),
      uid,
      new Set<string>(),
      t,
      vi.fn(async () => undefined)
    )
    const [, options] = toastErrorMock.mock.calls[0] as [
      string,
      { action?: unknown },
    ]
    expect(options.action).toBeUndefined()
  })
})
