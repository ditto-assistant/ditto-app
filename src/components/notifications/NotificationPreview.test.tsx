import { flush } from "solid-js"
/// <reference lib="dom" />
import { render, screen } from "@solidjs/testing-library"
import { afterEach, describe, expect, it, vi } from "vitest"
import {
  resetNotificationsForTest,
  upsertNotification,
} from "@/components/notifications/notificationList"
import { NotificationPreview } from "./NotificationPreview"
import { NotificationList } from "./NotificationsPanel"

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

afterEach(() => {
  resetNotificationsForTest()
  flush()
})

describe("NotificationPreview", () => {
  it("leaves the paperclip out of a share row's name but keeps it visible", () => {
    upsertNotification({
      id: "srv:share-1",
      serverId: "share-1",
      serverKind: "file_shared",
      kind: "share",
      title: "report.html",
      body: '📎 Sam Example shared "report.html" with you.',
      timestamp: Date.now(),
    })

    render(() => <NotificationList />)

    const row = screen.getByRole("button", {
      name: /Sam Example shared "report\.html" with you\./,
    })
    expect(row).not.toHaveAccessibleName(/📎/u)
    expect(row).toHaveTextContent(
      '📎 Sam Example shared "report.html" with you.'
    )
  })

  it("still speaks emoji that carry meaning", () => {
    const { container } = render(() => (
      <NotificationPreview text="⚠️ Build failed" />
    ))
    expect(container.querySelector("[aria-hidden]")).toBeNull()
    expect(container).toHaveTextContent("⚠️ Build failed")
  })

  it("renders rich content unchanged", () => {
    render(() => <NotificationPreview text={<b>Saved</b>} />)
    expect(screen.getByText("Saved").tagName).toBe("B")
  })
})
