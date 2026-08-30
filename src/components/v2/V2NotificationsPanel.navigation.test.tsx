/// <reference lib="dom" />
import { fireEvent, render, screen, waitFor } from "@solidjs/testing-library"
import { afterEach, describe, expect, it, vi } from "vitest"
import {
  resetV2NotificationsForTest,
  upsertV2Notification,
} from "@/components/v2/v2Notifications"
import { showV2Cards, showV2Chat } from "@/components/v2/v2CardSurfaceState"
import {
  V2NotificationList,
  V2NotificationsSurface,
} from "./V2NotificationsPanel"

const mocks = vi.hoisted(() => ({
  requestAgentTask: vi.fn(),
  requestAgentTasks: vi.fn(),
  selectWorkspace: vi.fn(),
  activeWorkspace: vi.fn(),
  workspaces: vi.fn(),
  workspacePending: false,
}))

vi.mock("@/hooks/useAgentTaskNavigation", () => ({
  requestAgentTask: mocks.requestAgentTask,
}))

vi.mock("@/hooks/useHomeScreen", () => ({
  requestAgentTasks: mocks.requestAgentTasks,
}))

vi.mock("@/hooks/useWorkspaceDirectory", () => ({
  useWorkspaceDirectory: () => ({
    activeWorkspace: mocks.activeWorkspace,
    isPending: () => mocks.workspacePending,
    workspaces: mocks.workspaces,
    selectWorkspace: mocks.selectWorkspace,
  }),
}))

const mainWorkspace = {
  alias: "main",
  // Main is addressed as an empty graph param by task APIs even though the
  // workspace directory carries its resolved backend kg id.
  kgID: "user_memories_simulator",
  isMain: true,
}

const sharedWorkspace = {
  alias: "shared",
  kgID: "graph-b",
  isMain: false,
}

describe("V2 notification navigation", () => {
  afterEach(() => {
    resetV2NotificationsForTest()
    showV2Chat()
    mocks.workspacePending = false
    vi.clearAllMocks()
  })

  it("focuses the named full-inbox destination when it opens", async () => {
    showV2Cards()
    render(() => <V2NotificationsSurface onDone={vi.fn()} />)

    const surface = screen.getByRole("region", { name: "Notifications" })
    expect(surface).toHaveAttribute("tabindex", "-1")
    await waitFor(() => expect(document.activeElement).toBe(surface))
    expect(screen.getByRole("button", { name: "Done" })).toBeInTheDocument()
  })

  it("opens the exact task in-app instead of relying on browser history", async () => {
    const taskTarget = {
      jobId: "sim-job-001",
      userId: "sim-user-001",
      kgID: "",
    }
    upsertV2Notification({
      id: "srv:sim-notif-1",
      kind: "agent_job",
      title: "Refactor the parser",
      body: "Your task finished.",
      timestamp: Date.now(),
      taskTarget,
      href: "/agents?job=sim-job-001",
    })
    mocks.activeWorkspace.mockReturnValue(mainWorkspace)
    mocks.workspaces.mockReturnValue([mainWorkspace, sharedWorkspace])
    render(() => <V2NotificationList />)

    await fireEvent.click(
      screen.getByRole("button", { name: /Refactor the parser/ })
    )

    expect(mocks.requestAgentTask).toHaveBeenCalledWith(taskTarget)
    expect(mocks.selectWorkspace).not.toHaveBeenCalled()
  })

  it("switches to a task's workspace before requesting its detail", async () => {
    const taskTarget = {
      jobId: "shared-job",
      userId: "sim-user-001",
      kgID: "graph-b",
    }
    upsertV2Notification({
      id: "srv:shared-task",
      kind: "agent_job",
      title: "Shared workspace task",
      body: "Your task finished.",
      timestamp: Date.now(),
      taskTarget,
      href: "/agents?job=shared-job",
    })
    mocks.activeWorkspace.mockReturnValue(mainWorkspace)
    mocks.workspaces.mockReturnValue([mainWorkspace, sharedWorkspace])
    render(() => <V2NotificationList />)

    await fireEvent.click(
      screen.getByRole("button", { name: /Shared workspace task/ })
    )

    expect(mocks.selectWorkspace).toHaveBeenCalledWith(sharedWorkspace)
    expect(mocks.requestAgentTask).toHaveBeenCalledWith(taskTarget)
  })

  it("does not misroute a scoped task while workspaces are loading", async () => {
    const taskTarget = {
      jobId: "shared-job",
      userId: "sim-user-001",
      kgID: "graph-b",
    }
    upsertV2Notification({
      id: "srv:pending-shared-task",
      kind: "agent_job",
      title: "Pending shared workspace task",
      body: "Your task finished.",
      timestamp: Date.now(),
      taskTarget,
      href: "/agents?job=shared-job",
    })
    mocks.workspacePending = true
    mocks.activeWorkspace.mockReturnValue(undefined)
    mocks.workspaces.mockReturnValue([])
    render(() => <V2NotificationList />)

    await fireEvent.click(
      screen.getByRole("button", { name: /Pending shared workspace task/ })
    )

    expect(mocks.requestAgentTasks).not.toHaveBeenCalled()
    expect(mocks.requestAgentTask).not.toHaveBeenCalled()
    expect(mocks.selectWorkspace).not.toHaveBeenCalled()
  })

  it("opens the task list when a live event has no authoritative graph", async () => {
    upsertV2Notification({
      id: "job:unscoped",
      kind: "agent_job",
      title: "Unscoped live task",
      body: "Task completed",
      timestamp: Date.now(),
      href: "/agents",
    })
    mocks.activeWorkspace.mockReturnValue(mainWorkspace)
    mocks.workspaces.mockReturnValue([mainWorkspace, sharedWorkspace])
    render(() => <V2NotificationList />)

    await fireEvent.click(
      screen.getByRole("button", { name: /Unscoped live task/ })
    )

    expect(mocks.requestAgentTasks).toHaveBeenCalledOnce()
    expect(mocks.requestAgentTask).not.toHaveBeenCalled()
  })
})
