import { cleanup, render, screen } from "@solidjs/testing-library"
import { createSignal, flush } from "solid-js"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { ArtifactFloatingAssistant } from "./ArtifactsModal"
import {
  getNotificationIds,
  notificationList,
  notificationPeek,
  resetNotificationsForTest,
  runNotificationAction,
  setNotificationScope,
  unreadNotificationCount,
} from "@/components/notifications/notificationList"
import { toast } from "@/lib/toast"

vi.unmock("@/lib/toast")

beforeEach(() => {
  vi.useFakeTimers()
  setNotificationScope("artifact-notification-owner")
  flush()
})
afterEach(() => {
  cleanup()
  resetNotificationsForTest()
  vi.useRealTimers()
  vi.restoreAllMocks()
})

const mount = async () => {
  const [state, setState] = createSignal({
    scope: "user-1:graph-1:file-1",
    unread: true,
    message: "I updated the introduction and kept your examples.",
  })
  const dismiss = vi.fn()
  const open = vi.fn()
  const view = render(() => (
    <ArtifactFloatingAssistant
      open={false}
      disabled={false}
      isBusy={false}
      writeScopeKey={state().scope}
      pending={null}
      streamingParts={[]}
      streamingArgs={() => new Map()}
      isApplying={false}
      hasUnread={state().unread}
      lastAssistantMessage={state().message}
      onOpenChange={vi.fn()}
      onOpenHistory={open}
      onDismissUnread={dismiss}
      onApply={async () => {}}
      onDiscard={vi.fn()}
      onClearSelectedText={vi.fn()}
      captureSubmissionContext={() => null}
      submissionContextStillActive={() => false}
      onSubmit={async () => {}}
    />
  ))
  flush()
  await Promise.resolve()
  flush()
  return { ...view, state, setState, dismiss, open }
}

describe("artifact assistant reply drawer", () => {
  it("delivers the exact reply through one transient drawer without opening the editor", async () => {
    const view = await mount()
    const entry = notificationPeek()!
    expect(entry.body).toBe(view.state().message)
    expect(entry.feedback).toMatchObject({
      retention: "transient",
      duration: 5000,
    })
    expect(entry.feedback?.actions?.map((action) => action.label)).toEqual([
      "Show more",
      "Dismiss",
    ])
    expect(notificationList()).toEqual([])
    expect(unreadNotificationCount()).toBe(0)
    expect(screen.queryByText(view.state().message)).toBeNull()
    expect(screen.queryByRole("textbox")).toBeNull()
    expect(
      screen.getByRole("button", {
        name: "Edit this file. Unread assistant reply.",
      })
    ).toBeInTheDocument()
  })

  it("retracts on expiry without marking the reply read or republishing unchanged props", async () => {
    const view = await mount()
    vi.advanceTimersByTime(5000)
    flush()
    expect(notificationPeek()).toBeUndefined()
    expect(view.dismiss).not.toHaveBeenCalled()
    expect(view.open).not.toHaveBeenCalled()
    view.setState({ ...view.state() })
    flush()
    expect(notificationPeek()).toBeUndefined()
    expect(
      screen.getByRole("button", { name: /Unread assistant reply/ })
    ).toBeInTheDocument()
  })

  it.each(["action", "cancel"])(
    "preserves the explicit %s callback",
    async (action) => {
      const view = await mount()
      await runNotificationAction(notificationPeek()!.id, action)
      expect(view.dismiss).toHaveBeenCalledOnce()
      expect(view.open).toHaveBeenCalledTimes(action === "action" ? 1 : 0)
    }
  )

  it("removes old delivery and rejects its callbacks when the selected file changes", async () => {
    const publish = vi.spyOn(toast, "info")
    const view = await mount()
    const oldId = notificationPeek()!.id
    const oldAction = publish.mock.calls[0][1]!.action!.onClick!
    view.setState({
      ...view.state(),
      scope: "user-1:graph-1:file-2",
      message: "Second file reply.",
    })
    flush()
    await Promise.resolve()
    flush()
    expect(getNotificationIds()).not.toContain(oldId)
    expect(notificationPeek()?.body).toBe("Second file reply.")
    oldAction(new MouseEvent("click"))
    expect(view.dismiss).not.toHaveBeenCalled()
    expect(view.open).not.toHaveBeenCalled()
  })

  it.each(["account", "unmount"])(
    "removes stale notification callbacks on %s",
    async (change) => {
      const publish = vi.spyOn(toast, "info")
      const view = await mount()
      const id = notificationPeek()!.id
      const oldAction = publish.mock.calls[0][1]!.action!.onClick!
      if (change === "account") {
        setNotificationScope("different-account")
        view.setState({ ...view.state() })
        flush()
        expect(notificationPeek()).toBeUndefined()
      } else view.unmount()
      flush()
      expect(getNotificationIds()).not.toContain(id)
      oldAction(new MouseEvent("click"))
      expect(view.dismiss).not.toHaveBeenCalled()
      expect(view.open).not.toHaveBeenCalled()
    }
  )
})
