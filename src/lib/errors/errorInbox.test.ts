import { flush as flushSolid } from "solid-js"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { toast } from "@/lib/toast"
import {
  dismissNotificationPeek,
  notificationList,
  notificationPeek,
  removeClearableNotifications,
  resetNotificationsForTest,
  runNotificationAction,
  setNotificationScope,
  unreadNotificationCount,
} from "@/components/notifications/notificationList"
import type { InboxRow } from "@/api/notifications"
import { DittoHTTPError } from "@/types/errors"
import {
  errorReportFor,
  fileErrorNotification,
  resetErrorInboxForTest,
  setErrorInboxSink,
  userFacingErrorFromEntry,
} from "./errorInbox"
import { notifyError } from "./notifyError"
import { toUserFacingError, type UserFacingError } from "./userFacingError"

const mocks = vi.hoisted(() => ({
  reportErrorNotification: vi.fn(),
}))

vi.mock("@/api/notifications", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/api/notifications")>()),
  reportErrorNotification: mocks.reportErrorNotification,
}))

// Everything the app must never show — or file — as an error entry.
const SENTINEL =
  'pq: relation "billing_ledger" does not exist; POST "https://openrouter.ai/api/v1": 503 {"org":"org_9f2x"}'

const serverError = (): UserFacingError =>
  toUserFacingError(
    new DittoHTTPError(500, `HTTP 500: ${SENTINEL}`, {
      bodyText: SENTINEL,
      referenceId: "d3k1q8a0p8m2",
    }),
    undefined,
    { operation: "Couldn't approve the action" }
  )

const clientError = (): UserFacingError =>
  toUserFacingError(new TypeError(`Failed to fetch ${SENTINEL}`))

function serverRow(overrides: Partial<InboxRow> = {}): InboxRow {
  return {
    id: "row-1",
    type: "error",
    actorUid: "",
    title: "Couldn't approve the action",
    body: "It's been logged.",
    resourceType: "error_ref",
    resourceId: "d3k1q8a0p8m2",
    agentId: "",
    kgId: "",
    readAt: "",
    createdAt: "2026-09-27T12:00:00Z",
    read: false,
    metadata: {
      kind: "error",
      severity: "critical",
      ref: "d3k1q8a0p8m2",
      where: "Workflows › approvals",
      reportable: "true",
      retryable: "true",
    },
    ...overrides,
  }
}

const flush = () => new Promise((resolve) => setTimeout(resolve, 0))

function installSink() {
  const refresh = vi.fn()
  setErrorInboxSink({
    toEntry: (row) => ({
      id: `srv:${row.id}`,
      serverId: row.id,
      kind: "error",
      serverKind: "error",
      title: row.title,
      body: row.body,
      timestamp: Date.parse(row.createdAt),
      error: { ref: row.resourceId, reportable: true, retryable: true },
    }),
    refresh,
  })
  return refresh
}

beforeEach(() => {
  vi.spyOn(console, "warn").mockImplementation(() => {})
})

afterEach(() => {
  resetErrorInboxForTest()
  resetNotificationsForTest()
  flushSolid()
  vi.clearAllMocks()
  vi.restoreAllMocks()
})

describe("errorReportFor", () => {
  it("sends only the toast's client-safe fields for a backend error", () => {
    const report = errorReportFor(serverError(), "Workflows › approvals")
    expect(report).toMatchObject({
      ref: "d3k1q8a0p8m2",
      title: "Couldn't approve the action",
      where: "Workflows › approvals",
      status: 500,
      reportable: true,
    })
    // The server already holds everything under the ref; nothing technical
    // leaves the app for it.
    expect(report.detail).toBeUndefined()
    expect(JSON.stringify(report)).not.toContain("billing_ledger")
    expect(JSON.stringify(report)).not.toContain("org_9f2x")
  })

  it("sends the technical detail only for an error with no reference", () => {
    const report = errorReportFor(clientError(), "Chats › rename")
    expect(report.ref).toBeUndefined()
    // Server-only: recorded under the ref the server mints for this report.
    expect(report.detail).toContain("Failed to fetch")
    expect(report.title).not.toContain("billing_ledger")
    expect(report.message).not.toContain("billing_ledger")
  })
})

describe("fileErrorNotification", () => {
  it("puts the error in the drawer at once, unread, with its facts", () => {
    fileErrorNotification(serverError(), { where: "Workflows › approvals" })
    flushSolid()

    const [entry] = notificationList()
    expect(entry).toMatchObject({
      kind: "error",
      title: "Couldn't approve the action",
      severity: "critical",
      error: {
        ref: "d3k1q8a0p8m2",
        where: "Workflows › approvals",
        status: 500,
        reportable: true,
      },
    })
    expect(unreadNotificationCount()).toBe(1)
    const shown = JSON.stringify(entry)
    expect(shown).not.toContain("billing_ledger")
    expect(shown).not.toContain("openrouter")
  })

  it("stays session-only while the durable inbox is off", async () => {
    fileErrorNotification(serverError())
    await flush()
    expect(mocks.reportErrorNotification).not.toHaveBeenCalled()
    expect(notificationList()).toHaveLength(1)
  })

  it("replaces the local entry with the server's row when filed", async () => {
    const refresh = installSink()
    mocks.reportErrorNotification.mockResolvedValue({
      notification: serverRow(),
      ref: "d3k1q8a0p8m2",
      recorded: false,
    })

    fileErrorNotification(serverError(), { where: "Workflows › approvals" })
    await flush()

    expect(mocks.reportErrorNotification).toHaveBeenCalledTimes(1)
    expect(notificationList().map((entry) => entry.id)).toEqual(["srv:row-1"])
    expect(refresh).toHaveBeenCalled()
  })

  it("keeps retry on the durable row without reopening an expired preview", async () => {
    installSink()
    let settle!: (response: unknown) => void
    mocks.reportErrorNotification.mockReturnValue(
      new Promise((resolve) => {
        settle = resolve
      })
    )
    const retry = vi.fn()
    fileErrorNotification(serverError(), {
      actions: [{ id: "retry", label: "Retry", role: "primary" }],
      runtime: { actions: { retry } },
    })
    dismissNotificationPeek()
    settle({ notification: serverRow(), ref: "ref", recorded: true })
    await flush()
    expect(notificationPeek()).toBeUndefined()
    await runNotificationAction("srv:row-1", "retry")
    expect(retry).toHaveBeenCalledOnce()
  })

  it("ignores an old account's delayed persistence response", async () => {
    setNotificationScope("alice")
    installSink()
    let settle!: (response: unknown) => void
    mocks.reportErrorNotification.mockReturnValue(
      new Promise((resolve) => {
        settle = resolve
      })
    )
    fileErrorNotification(serverError())
    setNotificationScope("bob")
    settle({ notification: serverRow(), ref: "ref", recorded: true })
    await flush()
    expect(notificationList()).toHaveLength(0)
    localStorage.clear()
  })

  it("drops the local entry when the server did not store it (muted)", async () => {
    installSink()
    mocks.reportErrorNotification.mockResolvedValue({
      ref: "d3k1q8a0p8m2",
      recorded: false,
    })

    fileErrorNotification(serverError())
    await flush()

    expect(notificationList()).toHaveLength(0)
  })

  it("keeps the local entry and never toasts when filing fails", async () => {
    installSink()
    mocks.reportErrorNotification.mockRejectedValue(new Error("offline"))

    fileErrorNotification(clientError())
    await flush()

    expect(notificationList()).toHaveLength(1)
    // Reporting a failed report would loop: a filing failure is logged only.
    expect(toast.error).not.toHaveBeenCalled()
  })

  it("files the same failure once, however often it is raised", async () => {
    installSink()
    mocks.reportErrorNotification.mockResolvedValue({
      notification: serverRow(),
      ref: "d3k1q8a0p8m2",
      recorded: false,
    })

    fileErrorNotification(serverError())
    fileErrorNotification(serverError())
    fileErrorNotification(clientError(), { where: "Chats" })
    fileErrorNotification(clientError(), { where: "Chats" })
    await flush()

    expect(mocks.reportErrorNotification).toHaveBeenCalledTimes(2)
  })

  it("keeps two failures with the same copy and no reference apart by occurrence", () => {
    const error = clientError()
    fileErrorNotification(error, { where: "Chat", occurrence: "msg-1:first" })
    fileErrorNotification(error, { where: "Chat", occurrence: "msg-1:first" })
    flushSolid()
    expect(notificationList()).toHaveLength(1)
    fileErrorNotification(error, { where: "Chat", occurrence: "msg-1:second" })
    flushSolid()
    expect(notificationList()).toHaveLength(2)
  })

  it("keeps transient errors out of the unread drawer and server inbox (DITTO-3586)", async () => {
    installSink()
    fileErrorNotification(serverError(), {
      where: "Chat connection",
      retention: "transient",
    })
    flushSolid()
    await flush()

    expect(notificationPeek()?.title).toBe("Couldn't approve the action")
    expect(notificationList()).toHaveLength(0)
    expect(unreadNotificationCount()).toBe(0)
    expect(mocks.reportErrorNotification).not.toHaveBeenCalled()

    dismissNotificationPeek()
    flushSolid()
    expect(notificationPeek()).toBeUndefined()
    expect(notificationList()).toHaveLength(0)
  })

  it("allows a durable filing to proceed after a transient filing for the same reference", async () => {
    installSink()
    mocks.reportErrorNotification.mockResolvedValue({
      notification: serverRow(),
      ref: "d3k1q8a0p8m2",
      recorded: false,
    })

    fileErrorNotification(serverError(), {
      where: "Chat connection",
      retention: "transient",
    })
    flushSolid()
    expect(notificationList()).toHaveLength(0)
    expect(mocks.reportErrorNotification).not.toHaveBeenCalled()

    fileErrorNotification(serverError(), {
      where: "Workflows › approvals",
      retention: "history",
    })
    flushSolid()
    await flush()

    expect(mocks.reportErrorNotification).toHaveBeenCalledTimes(1)
    expect(notificationList().map((entry) => entry.id)).toEqual(["srv:row-1"])
  })

  it("prevents a later transient filing from downgrading an existing durable entry", async () => {
    installSink()
    mocks.reportErrorNotification.mockResolvedValue({
      notification: serverRow(),
      ref: "d3k1q8a0p8m2",
      recorded: false,
    })

    fileErrorNotification(serverError(), {
      where: "Workflows › approvals",
      retention: "history",
    })
    flushSolid()
    await flush()
    expect(notificationList().map((entry) => entry.id)).toEqual(["srv:row-1"])

    fileErrorNotification(serverError(), {
      where: "Chat connection",
      retention: "transient",
    })
    flushSolid()
    await flush()

    expect(mocks.reportErrorNotification).toHaveBeenCalledTimes(1)
    expect(notificationList().map((entry) => entry.id)).toEqual(["srv:row-1"])
  })

  it("does not duplicate a promoted server row or explicit-id durable entry after the coalesce window", async () => {
    vi.useFakeTimers()
    try {
      installSink()
      mocks.reportErrorNotification.mockResolvedValue({
        notification: serverRow(),
        ref: "d3k1q8a0p8m2",
        recorded: false,
      })

      // 1. Durable entry promoted to server id ("srv:row-1")
      fileErrorNotification(serverError(), {
        id: "explicit-history-id",
        where: "Workflows › approvals",
        retention: "history",
      })
      flushSolid()
      await vi.advanceTimersByTimeAsync(0)
      dismissNotificationPeek()
      flushSolid()
      expect(notificationList().map((entry) => entry.id)).toEqual(["srv:row-1"])

      // Advance past COALESCE_MS (30s) and raise the same ref transiently.
      vi.advanceTimersByTime(31_000)
      fileErrorNotification(serverError(), {
        where: "Chat connection",
        retention: "transient",
      })
      flushSolid()

      expect(notificationPeek()).toBeUndefined()
      expect(notificationList().map((entry) => entry.id)).toEqual(["srv:row-1"])

      // 2. Local durable entry with explicit context.id (before/without server promotion)
      resetErrorInboxForTest()
      resetNotificationsForTest()
      flushSolid()

      fileErrorNotification(serverError(), {
        id: "explicit-local-id",
        where: "Workflows › approvals",
        retention: "history",
      })
      flushSolid()
      dismissNotificationPeek()
      flushSolid()
      expect(notificationList().map((entry) => entry.id)).toEqual([
        "err:explicit-local-id",
      ])

      vi.advanceTimersByTime(31_000)
      fileErrorNotification(serverError(), {
        where: "Chat connection",
        retention: "transient",
      })
      flushSolid()

      expect(notificationPeek()).toBeUndefined()
      expect(notificationList().map((entry) => entry.id)).toEqual([
        "err:explicit-local-id",
      ])
    } finally {
      vi.useRealTimers()
    }
  })
})

describe("notifyError", () => {
  it("presents and files one error in the drawer", () => {
    notifyError(
      new DittoHTTPError(500, `HTTP 500: ${SENTINEL}`, {
        referenceId: "abc123",
      }),
      (key) => key,
      { operation: "Couldn't rename the chat", where: "Chats › rename" }
    )
    flushSolid()

    expect(notificationList()).toHaveLength(1)
    expect(notificationPeek()?.title).toBe("Couldn't rename the chat")
    const [entry] = notificationList()
    expect(entry?.title).toBe("Couldn't rename the chat")
    expect(entry?.error?.ref).toBe("abc123")
    expect(entry?.error?.where).toBe("Chats › rename")
  })

  it("shows transient error toasts without persisting unread notifications (DITTO-3586)", async () => {
    installSink()
    notifyError(
      new DittoHTTPError(404, "stream_not_found", {
        referenceId: "ref-chat-404",
      }),
      (key) => key,
      {
        operation: "Couldn't open that chat",
        where: "Chat",
        id: "chat-unreadable-missing",
        transient: true,
      }
    )
    flushSolid()
    await flush()

    expect(notificationPeek()?.title).toBe("Couldn't open that chat")
    expect(notificationList()).toHaveLength(0)
    expect(unreadNotificationCount()).toBe(0)
    expect(mocks.reportErrorNotification).not.toHaveBeenCalled()
  })
})

describe("a failure that happens again (DITTO-5051)", () => {
  const failSave = (options: Parameters<typeof notifyError>[2] = {}) => {
    notifyError(new TypeError("Failed to fetch"), (key) => key, {
      operation: "Couldn't update the to-do",
      where: "todos",
      ...options,
    })
    flushSolid()
  }
  const dismiss = () => {
    dismissNotificationPeek()
    flushSolid()
    expect(notificationPeek()).toBeUndefined()
  }

  it("shows every failed press and keeps one drawer entry", () => {
    vi.useFakeTimers()
    try {
      failSave()
      for (const wait of [1_000, 10_000, 31_000, 1_000]) {
        dismiss()
        vi.advanceTimersByTime(wait)
        failSave()
        expect(notificationPeek()?.title).toBe("Couldn't update the to-do")
        expect(notificationList()).toHaveLength(1)
      }
    } finally {
      vi.useRealTimers()
    }
  })

  it("shows the server's row again without filing it twice", async () => {
    installSink()
    mocks.reportErrorNotification.mockResolvedValue({
      notification: serverRow(),
      ref: "d3k1q8a0p8m2",
      recorded: true,
    })
    failSave()
    await flush()
    dismiss()

    failSave()
    await flush()

    expect(notificationPeek()?.id).toBe("srv:row-1")
    expect(notificationList()).toHaveLength(1)
    expect(mocks.reportErrorNotification).toHaveBeenCalledTimes(1)
  })

  it("retries the newest attempt, not the first one", async () => {
    const first = vi.fn()
    const second = vi.fn()
    failSave({ onRetry: first })
    dismiss()
    failSave({ onRetry: second })

    await runNotificationAction(notificationPeek()!.id, "primary")

    expect(second).toHaveBeenCalledOnce()
    expect(first).not.toHaveBeenCalled()
  })

  it("shows a transient notice again after it ended", () => {
    failSave({ transient: true })
    dismiss()
    failSave({ transient: true })
    expect(notificationPeek()?.title).toBe("Couldn't update the to-do")
    expect(notificationList()).toHaveLength(0)
  })

  it("shows a failure again after its entry was cleared", () => {
    failSave()
    dismiss()
    removeClearableNotifications()
    flushSolid()
    failSave()
    expect(notificationPeek()?.title).toBe("Couldn't update the to-do")
    expect(notificationList()).toHaveLength(1)
  })

  it("does not repeat a notice for a failure nobody pressed for", () => {
    vi.useFakeTimers()
    try {
      failSave({ background: true })
      for (const wait of [1_000, 10_000, 31_000]) {
        dismiss()
        vi.advanceTimersByTime(wait)
        failSave({ background: true })
        expect(notificationPeek()).toBeUndefined()
        expect(notificationList()).toHaveLength(1)
        failSave()
      }
    } finally {
      vi.useRealTimers()
    }
  })
})

describe("userFacingErrorFromEntry", () => {
  it("rebuilds the entry's error without any technical text", () => {
    const ue = userFacingErrorFromEntry({
      id: "srv:row-1",
      kind: "error",
      title: "Your saved API key needs attention",
      body: "Re-enter the key in Settings to continue.",
      timestamp: 0,
      error: {
        ref: "r1",
        code: "provider_key_undecryptable",
        action: "update_settings",
        reportable: false,
        retryable: false,
      },
    })
    expect(ue).toMatchObject({
      action: "update_settings",
      code: "provider_key_undecryptable",
      referenceId: "r1",
      reportable: false,
      technical: "",
    })
  })
})
