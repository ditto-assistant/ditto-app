import { cleanup, render, screen } from "@solidjs/testing-library"
import { createSignal, flush } from "solid-js"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { ArtifactFloatingAssistant } from "./ArtifactsModal"
import {
  getV2NotificationIds,
  resetV2NotificationsForTest,
  runV2NotificationAction,
  setV2NotificationScope,
  v2NotificationPeek,
  v2Notifications,
  v2UnreadNotificationCount,
} from "@/components/v2/v2Notifications"
import { toast } from "@/lib/toast"

vi.unmock("@/lib/toast")

beforeEach(() => {
  vi.useFakeTimers()
  setV2NotificationScope("artifact-notification-owner")
  flush()
})
afterEach(() => {
  cleanup()
  resetV2NotificationsForTest()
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
    const entry = v2NotificationPeek()!
    expect(entry.body).toBe(view.state().message)
    expect(entry.feedback).toMatchObject({
      retention: "transient",
      duration: 5000,
    })
    expect(entry.feedback?.actions?.map((action) => action.label)).toEqual([
      "Show more",
      "Dismiss",
    ])
    expect(v2Notifications()).toEqual([])
    expect(v2UnreadNotificationCount()).toBe(0)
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
    expect(v2NotificationPeek()).toBeUndefined()
    expect(view.dismiss).not.toHaveBeenCalled()
    expect(view.open).not.toHaveBeenCalled()
    view.setState({ ...view.state() })
    flush()
    expect(v2NotificationPeek()).toBeUndefined()
    expect(
      screen.getByRole("button", { name: /Unread assistant reply/ })
    ).toBeInTheDocument()
  })

  it.each(["action", "cancel"])(
    "preserves the explicit %s callback",
    async (action) => {
      const view = await mount()
      await runV2NotificationAction(v2NotificationPeek()!.id, action)
      expect(view.dismiss).toHaveBeenCalledOnce()
      expect(view.open).toHaveBeenCalledTimes(action === "action" ? 1 : 0)
    }
  )

  it("removes old delivery and rejects its callbacks when the selected file changes", async () => {
    const publish = vi.spyOn(toast, "info")
    const view = await mount()
    const oldId = v2NotificationPeek()!.id
    const oldAction = publish.mock.calls[0][1]!.action!.onClick!
    view.setState({
      ...view.state(),
      scope: "user-1:graph-1:file-2",
      message: "Second file reply.",
    })
    flush()
    await Promise.resolve()
    flush()
    expect(getV2NotificationIds()).not.toContain(oldId)
    expect(v2NotificationPeek()?.body).toBe("Second file reply.")
    oldAction(new MouseEvent("click"))
    expect(view.dismiss).not.toHaveBeenCalled()
    expect(view.open).not.toHaveBeenCalled()
  })

  it.each(["account", "unmount"])(
    "removes stale notification callbacks on %s",
    async (change) => {
      const publish = vi.spyOn(toast, "info")
      const view = await mount()
      const id = v2NotificationPeek()!.id
      const oldAction = publish.mock.calls[0][1]!.action!.onClick!
      if (change === "account") {
        setV2NotificationScope("different-account")
        view.setState({ ...view.state() })
        flush()
        expect(v2NotificationPeek()).toBeUndefined()
      } else view.unmount()
      flush()
      expect(getV2NotificationIds()).not.toContain(id)
      oldAction(new MouseEvent("click"))
      expect(view.dismiss).not.toHaveBeenCalled()
      expect(view.open).not.toHaveBeenCalled()
    }
  )
})
