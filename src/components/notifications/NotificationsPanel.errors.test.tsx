import { createSignal, flush } from "solid-js"
/// <reference lib="dom" />
import { fireEvent, render, screen, within } from "@solidjs/testing-library"
import { afterEach, describe, expect, it, vi } from "vitest"
import {
  type Notification,
  notificationList,
  resetNotificationsForTest,
  upsertNotification,
} from "@/components/notifications/notificationList"
import { setErrorActionHandlers } from "@/lib/errors"
import { NotificationList } from "./NotificationsPanel"

const mocks = vi.hoisted(() => ({
  copyTextToClipboard: vi.fn(async (_text: string) => true),
  requestErrorFeedback: vi.fn(async (_request: { prompt: string }) => ({
    status: "submitted" as const,
  })),
}))

vi.mock("@/lib/clipboard", () => ({
  copyTextToClipboard: mocks.copyTextToClipboard,
}))

vi.mock("@/lib/errors/errorFeedback", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/errors/errorFeedback")>()),
  requestErrorFeedback: mocks.requestErrorFeedback,
}))

vi.mock("@/hooks/useAgentTaskNavigation", () => ({
  requestAgentTask: vi.fn(),
}))

vi.mock("@/hooks/useHomeScreen", () => ({
  requestAgentTasks: vi.fn(),
  requestFileSuggestionReview: vi.fn(),
  requestThread: vi.fn(),
}))

vi.mock("@/hooks/useWorkspaceDirectory", () => ({
  useWorkspaceDirectory: () => ({
    activeWorkspace: () => undefined,
    isPending: () => false,
    workspaces: () => [],
    selectWorkspace: vi.fn(),
  }),
}))

const AT = Date.parse("2026-09-27T12:34:56Z")

function errorEntry(overrides: Partial<Notification> = {}): Notification {
  return {
    id: "srv:err-1",
    serverId: "err-1",
    kind: "error",
    serverKind: "error",
    severity: "critical",
    title: "Couldn't approve the action",
    body: "It's been logged. Try again, or send feedback so the team can look into it.",
    timestamp: AT,
    error: {
      ref: "d3k1q8a0p8m2",
      code: "approval_failed",
      where: "Workflows › approvals",
      status: 500,
      reportable: true,
      retryable: true,
    },
    ...overrides,
  }
}

describe("V2 notification drawer: error entries", () => {
  afterEach(() => {
    resetNotificationsForTest()
    flush()
    setErrorActionHandlers({})
    flush()
    vi.clearAllMocks()
  })

  it("refreshes grouped workflow runs but keeps standalone runs at an exact time", () => {
    vi.useFakeTimers({ toFake: ["Date", "setInterval", "clearInterval"] })
    try {
      vi.setSystemTime(AT)
      const run: Notification = {
        id: "local:run",
        kind: "agent_job",
        serverKind: "workflow_run_finished",
        title: "Digest",
        body: "Run finished",
        timestamp: AT,
      }
      upsertNotification(run)
      const view = render(() => <NotificationList />)
      flush()
      const standalone = screen.getByRole("time").textContent
      expect(standalone).not.toBe("now")
      expect(vi.getTimerCount()).toBe(0)
      upsertNotification({
        ...run,
        id: "local:group",
        groupKey: "workflow:digest",
      })
      flush()
      const times = () =>
        screen.getAllByRole("time").map((el) => el.textContent)
      expect(times()).toContain("now")
      vi.advanceTimersByTime(61_000)
      flush()
      expect(times()).toContain("1m")
      expect(times()).toContain(standalone)
      view.unmount()
      expect(vi.getTimerCount()).toBe(0)
    } finally {
      vi.useRealTimers()
    }
  })

  it("refreshes relative times while open and catches up when reopened", () => {
    vi.useFakeTimers({ toFake: ["Date", "setInterval", "clearInterval"] })
    try {
      vi.setSystemTime(AT)
      const [active, setActive] = createSignal(true)
      const view = render(() => <NotificationList active={active()} />)
      flush()
      expect(vi.getTimerCount()).toBe(0)
      upsertNotification(errorEntry({ id: "local:a", serverId: undefined }))
      upsertNotification(errorEntry({ id: "local:b", serverId: undefined }))
      flush()
      const times = () => screen.getAllByRole("time")
      expect(times()).toHaveLength(2)
      expect(times()[0]).toHaveTextContent("now")
      vi.advanceTimersByTime(61_000)
      flush()
      expect(times()[0]).toHaveTextContent("1m")
      expect(times()[1]).toHaveTextContent("1m")
      expect(times()[0]).toHaveAttribute("datetime", new Date(AT).toISOString())
      expect(vi.getTimerCount()).toBe(1)
      setActive(false)
      flush()
      expect(vi.getTimerCount()).toBe(0)
      vi.advanceTimersByTime(120_000)
      setActive(true)
      flush()
      expect(times()[0]).toHaveTextContent("3m")
      view.unmount()
      expect(vi.getTimerCount()).toBe(0)
    } finally {
      vi.useRealTimers()
    }
  })

  it("opens in place to what went wrong, when, where and the reference", async () => {
    upsertNotification(errorEntry())
    render(() => <NotificationList onDismiss={vi.fn()} />)

    const row = screen.getByRole("button", {
      name: /^Couldn't approve the action/,
    })
    expect(row).toHaveAttribute("aria-expanded", "false")
    await fireEvent.click(row)
    expect(row).toHaveAttribute("aria-expanded", "true")

    const detail = document.getElementById(
      row.getAttribute("aria-controls") ?? ""
    )
    expect(detail).not.toBeNull()
    const panel = within(detail as HTMLElement)
    expect(panel.getByText("Workflows › approvals")).toBeInTheDocument()
    expect(panel.getByText("d3k1q8a0p8m2")).toBeInTheDocument()
    expect(panel.getByText("approval_failed")).toBeInTheDocument()
    expect(row.querySelector("time")?.getAttribute("datetime")).toBe(
      new Date(AT).toISOString()
    )

    // Tapping again closes it.
    await fireEvent.click(row)
    expect(row).toHaveAttribute("aria-expanded", "false")
  })

  it("offers Send feedback when nothing the user can do fixes it", async () => {
    upsertNotification(errorEntry())
    render(() => <NotificationList onDismiss={vi.fn()} />)

    await fireEvent.click(
      screen.getByRole("button", { name: /^Couldn't approve the action/ })
    )
    await fireEvent.click(screen.getByRole("button", { name: "Send feedback" }))

    expect(mocks.requestErrorFeedback).toHaveBeenCalledTimes(1)
    const prompt = mocks.requestErrorFeedback.mock.calls[0]?.[0].prompt ?? ""
    expect(prompt).toContain("Reference: d3k1q8a0p8m2")
    expect(prompt).toContain("Where: Workflows › approvals")
    // The report says when it happened, not when it was reported.
    expect(prompt).toContain(`When: ${new Date(AT).toISOString()}`)
  })

  it("offers the fix first when the user can make it", async () => {
    const openSettings = vi.fn()
    setErrorActionHandlers({ update_settings: openSettings })
    flush()
    upsertNotification(
      errorEntry({
        severity: "warning",
        title: "Your saved API key needs attention",
        body: "Re-enter the key in Settings to continue.",
        error: {
          ref: "r2",
          code: "provider_key_undecryptable",
          action: "update_settings",
          reportable: false,
          retryable: false,
        },
      })
    )
    render(() => <NotificationList onDismiss={vi.fn()} />)

    await fireEvent.click(
      screen.getByRole("button", {
        name: /^Your saved API key needs attention/,
      })
    )
    await fireEvent.click(screen.getByRole("button", { name: "Open settings" }))

    expect(openSettings).toHaveBeenCalledTimes(1)
    // The handler gets the error, so it can open the setting for that code.
    expect(openSettings).toHaveBeenCalledWith(
      expect.objectContaining({ code: "provider_key_undecryptable" })
    )
    expect(screen.queryByRole("button", { name: "Send feedback" })).toBeNull()
  })

  it("copies the reference and facts, never anything else", async () => {
    upsertNotification(errorEntry())
    render(() => <NotificationList onDismiss={vi.fn()} />)

    await fireEvent.click(
      screen.getByRole("button", { name: /^Couldn't approve the action/ })
    )
    await fireEvent.click(screen.getByRole("button", { name: "Copy details" }))

    expect(mocks.copyTextToClipboard).toHaveBeenCalledTimes(1)
    const copied = mocks.copyTextToClipboard.mock.calls[0]?.[0] ?? ""
    expect(copied.split("\n")[0]).toBe("Reference: d3k1q8a0p8m2")
    expect(copied).toContain("Code: approval_failed")
    expect(copied).toContain(`When: ${new Date(AT).toISOString()}`)
  })

  it("dismisses a durable error through the inbox and a local one in place", async () => {
    const onDismiss = vi.fn()
    upsertNotification(errorEntry())
    upsertNotification(
      errorEntry({
        id: "err:local:You're offline",
        serverId: undefined,
        title: "You're offline",
        timestamp: AT - 1,
      })
    )
    render(() => <NotificationList onDismiss={onDismiss} />)

    await fireEvent.click(
      screen.getByRole("button", {
        name: "Dismiss: Couldn't approve the action",
      })
    )
    expect(onDismiss).toHaveBeenCalledTimes(1)

    await fireEvent.click(
      screen.getByRole("button", { name: "Dismiss: You're offline" })
    )
    expect(onDismiss).toHaveBeenCalledTimes(1)
    expect(notificationList().map((entry) => entry.id)).toEqual(["srv:err-1"])
  })
})
