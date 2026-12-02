vi.unmock("@/lib/toast")
import { flush } from "solid-js"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import type { SendPresentation } from "@/api/sendPresentation"
import {
  notificationList,
  notificationPeek,
  resetNotificationsForTest,
  setNotificationScope,
} from "@/components/notifications/notificationList"
import { toastNotificationId } from "@/lib/toast"
import {
  emailRecipientSummary,
  emitGmailSentReceipt,
  resetGmailSentReceiptsForTest,
} from "./gmailSentReceipt"

const t = ((text: string, vars?: Record<string, string | number>) => {
  if (!vars) return text
  return text.replace(/\{\{(\w+)\}\}/g, (_, key: string) =>
    key in vars ? String(vars[key]) : `{{${key}}}`
  )
}) as Parameters<typeof emailRecipientSummary>[1]

const gmailPresentation = (
  overrides: Partial<SendPresentation> = {}
): SendPresentation => ({
  kind: "email_send",
  provider: "gmail",
  sender: "founder@gmail.com",
  to: ["sam@example.com"],
  subject: "Plans",
  body: "See you Thursday.",
  bodyFormat: "text",
  hasSubject: true,
  editable: false,
  editableFields: [],
  ...overrides,
})

beforeEach(() => {
  localStorage.clear()
  resetNotificationsForTest()
  resetGmailSentReceiptsForTest()
  setNotificationScope("user-1")
  flush()
})

afterEach(() => {
  resetGmailSentReceiptsForTest()
  resetNotificationsForTest()
  flush()
  localStorage.clear()
})

describe("emailRecipientSummary", () => {
  it("summarizes recipients across To, Cc, and Bcc with deduplication", () => {
    expect(emailRecipientSummary(undefined, t)).toBeUndefined()
    expect(
      emailRecipientSummary({ to: [], cc: [], bcc: [] }, t)
    ).toBeUndefined()
    expect(emailRecipientSummary({ to: ["sam@example.com"] }, t)).toBe(
      "sam@example.com"
    )
    expect(
      emailRecipientSummary(
        {
          to: ["sam@example.com"],
          cc: ["SAM@example.com", "ana@example.com"],
          bcc: ["bo@example.com"],
        },
        t
      )
    ).toBe("sam@example.com +2")
  })
})

describe("emitGmailSentReceipt", () => {
  it("publishes a system notification and history entry for a Gmail reply", () => {
    const emitted = emitGmailSentReceipt({
      scope: "user-1",
      source: "composio",
      id: "prop-1",
      presentation: gmailPresentation({ isReply: true }),
      t,
    })
    flush()

    expect(emitted).toBe(true)
    const expectedId = toastNotificationId("gmail-sent:composio:prop-1")
    expect(notificationPeek()).toMatchObject({
      id: expectedId,
      kind: "system",
      title: "Gmail reply sent",
      body: "To sam@example.com · from founder@gmail.com",
      feedback: {
        status: "success",
        retention: "history",
      },
    })
    expect(notificationList()).toHaveLength(1)
    expect(notificationList()[0]?.id).toBe(expectedId)
  })

  it("uses Gmail email sent copy for non-reply emails and deduplicates repeats", () => {
    expect(
      emitGmailSentReceipt({
        scope: "user-1",
        source: "tool",
        id: "approval-1",
        presentation: gmailPresentation({
          isReply: false,
          to: ["sam@example.com", "ana@example.com"],
        }),
        t,
      })
    ).toBe(true)
    expect(
      emitGmailSentReceipt({
        scope: "user-1",
        source: "tool",
        id: "approval-1",
        presentation: gmailPresentation({ isReply: false }),
        t,
      })
    ).toBe(false)
    flush()

    expect(notificationList()).toHaveLength(1)
    expect(notificationList()[0]).toMatchObject({
      kind: "system",
      title: "Gmail email sent",
      body: "To sam@example.com +1 · from founder@gmail.com",
    })
  })

  it("resets deduplication when the notification account scope changes", () => {
    expect(
      emitGmailSentReceipt({
        scope: "user-1",
        source: "tool",
        id: "approval-1",
        presentation: gmailPresentation({ isReply: true }),
        t,
      })
    ).toBe(true)
    setNotificationScope("user-2")
    flush()
    expect(notificationList()).toHaveLength(0)

    expect(
      emitGmailSentReceipt({
        scope: "user-2",
        source: "tool",
        id: "approval-1",
        presentation: gmailPresentation({ isReply: true }),
        t,
      })
    ).toBe(true)
    flush()
    expect(notificationList()).toHaveLength(1)
  })

  it("ignores Outlook, non-email presentations, and missing ids", () => {
    expect(
      emitGmailSentReceipt({
        scope: "user-1",
        source: "composio",
        id: "prop-outlook",
        presentation: gmailPresentation({ provider: "outlook", isReply: true }),
        t,
      })
    ).toBe(false)
    expect(
      emitGmailSentReceipt({
        scope: "user-1",
        source: "tool",
        id: "approval-chat",
        presentation: {
          kind: "connected_send",
          provider: "slack",
          recipient: "#launch",
          text: "Hi",
          editable: false,
        },
        t,
      })
    ).toBe(false)
    expect(
      emitGmailSentReceipt({
        scope: "user-1",
        source: "tool",
        id: "",
        presentation: gmailPresentation({ isReply: true }),
        t,
      })
    ).toBe(false)
    flush()
    expect(notificationPeek()).toBeUndefined()
    expect(notificationList()).toHaveLength(0)
  })
})
