import { createSignal, flush } from "solid-js"
/// <reference lib="dom" />
import { fireEvent, render, screen, waitFor } from "@solidjs/testing-library"
import { afterEach, describe, expect, it, vi } from "vitest"
import {
  needsYouList,
  notificationList,
  notificationsPopoverOpen,
  resetNotificationsForTest,
  setNotificationScope,
  toggleNotificationsPopover,
  unreadNotificationCount,
  upsertNotification,
} from "@/components/notifications/notificationList"
import {
  cardSurfaceView,
  showCards,
  showChat,
} from "@/components/files/cardSurfaceState"
import { consumeWorkflowTarget } from "@/components/workflows/workflowNavigation"
import { genUICardNotification } from "./attentionCard"
import { publishChatAgentNames } from "./notificationSenders"
import { NotificationList } from "./NotificationsPanel"
import { clearMCPReconnect, pendingReconnect } from "@/lib/mcpReconnect"
import {
  deferSurfaceLeave,
  registerSurfaceLeaveGuard,
} from "@/lib/surfaceLeaveGuard"

const mocks = vi.hoisted(() => ({
  requestAgentTask: vi.fn(),
  requestAgentTasks: vi.fn(),
  requestFileSuggestionReview: vi.fn(),
  requestFriends: vi.fn(),
  requestThread: vi.fn(),
  requestSettings: vi.fn(),
  selectWorkspace: vi.fn(),
  setActiveGraphAlias: vi.fn(),
  toastInfo: vi.fn(),
  activeWorkspace: vi.fn(),
  workspaces: vi.fn(),
  workspacePending: (): boolean => false,
  workspaceError: null as Error | null,
}))

vi.mock("@/hooks/useAgentTaskNavigation", () => ({
  requestAgentTask: mocks.requestAgentTask,
}))

vi.mock("@/hooks/useHomeScreen", () => ({
  requestAgentTasks: mocks.requestAgentTasks,
  requestFileSuggestionReview: mocks.requestFileSuggestionReview,
  requestFriends: mocks.requestFriends,
  requestThread: mocks.requestThread,
  requestSettings: mocks.requestSettings,
}))

vi.mock("@/hooks/activeGraphParam", () => ({
  setActiveGraphAlias: mocks.setActiveGraphAlias,
}))

vi.mock("@/lib/toast", async (importActual) => {
  const actual = await importActual<typeof import("@/lib/toast")>()
  return {
    ...actual,
    toast: Object.assign(actual.toast, { info: mocks.toastInfo }),
  }
})

vi.mock("@/hooks/useWorkspaceDirectory", () => ({
  workspaceLabel: (workspace: { name?: string; alias: string }) =>
    workspace.name ?? workspace.alias,
  useWorkspaceDirectory: () => ({
    activeWorkspace: mocks.activeWorkspace,
    error: () => mocks.workspaceError,
    isPending: () => mocks.workspacePending(),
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
  name: "Project memory",
  canWrite: true,
}

describe("V2 notification navigation", () => {
  afterEach(() => {
    clearMCPReconnect()
    consumeWorkflowTarget()
    showChat()
    vi.unstubAllGlobals()
    resetNotificationsForTest()
    flush()
    mocks.workspacePending = () => false
    mocks.workspaceError = null
    vi.clearAllMocks()
  })

  it("reveals the waiting workflow run after the editor accepts navigation", async () => {
    showCards()
    upsertNotification({
      id: "srv:approval",
      serverKind: "workflow_needs_you",
      kind: "workflow",
      actionable: true,
      title: "Review weekly report",
      body: "Waiting for your approval",
      timestamp: Date.now(),
      href: "/ai/workflows?r=weekly&run=run-1",
    })
    flush()
    render(() => <NotificationList needsOnly />)
    const button = screen.getByRole("button", { name: /Review weekly report/ })
    const unregister = registerSurfaceLeaveGuard({
      shouldBlock: () => true,
      beforeLeave: async () => false,
    })
    try {
      await fireEvent.click(button)
      flush()
      expect(cardSurfaceView()).toBe("cards")
      expect(mocks.requestSettings).not.toHaveBeenCalled()
      expect(consumeWorkflowTarget()).toBeNull()
    } finally {
      unregister()
    }
    await fireEvent.click(button)
    flush()
    expect(cardSurfaceView()).toBe("chat")
    expect(mocks.requestSettings).toHaveBeenCalledWith("workflows")
    expect(consumeWorkflowTarget()).toEqual({
      recipeId: "weekly",
      runId: "run-1",
    })
    expect(needsYouList()).toHaveLength(1)
  })

  it("closes the drawer for a resolved question that still has a thread", () => {
    const thread = { graphId: "", sessionId: "author" }
    upsertNotification({
      id: "srv:resolved",
      kind: "workflow",
      serverKind: "workflow_needs_you",
      title: "Weekly brief",
      body: "",
      timestamp: Date.now(),
      actionable: false,
      workflowQuestion: { recipeId: "weekly", runId: "run", stepRunId: "step" },
      thread,
    })
    mocks.activeWorkspace.mockReturnValue(mainWorkspace)
    mocks.workspaces.mockReturnValue([mainWorkspace])
    toggleNotificationsPopover(true)
    flush()
    render(() => <NotificationList compact />)
    fireEvent.click(screen.getByRole("button", { name: /Workflow run/ }))
    flush()
    expect(mocks.requestThread).toHaveBeenCalledWith(thread)
    expect(notificationsPopoverOpen()).toBe(false)
  })

  it("opens a question card in its own chat and says who is asking", () => {
    const thread = { graphId: "", sessionId: "setup-chat" }
    publishChatAgentNames(new Map([["setup-chat", "Trip planner"]]))
    mocks.activeWorkspace.mockReturnValue(mainWorkspace)
    mocks.workspaces.mockReturnValue([mainWorkspace])
    setNotificationScope("simulator")
    upsertNotification(
      genUICardNotification({
        id: "genui:ui-1",
        title: "Shape your new agent",
        status: "Needs you",
        uiId: "ui-1",
        chat: { ...thread, pairId: "pair-1" },
        fresh: false,
      })
    )
    toggleNotificationsPopover(true)
    flush()
    render(() => <NotificationList compact />)
    fireEvent.click(
      screen.getByRole("button", {
        name: /Shape your new agent\s*From Trip planner/,
      })
    )
    flush()
    expect(mocks.requestThread).toHaveBeenCalledWith({
      ...thread,
      message: { uid: "simulator", pairId: "pair-1", cardUI: "ui-1" },
    })
    expect(notificationsPopoverOpen()).toBe(false)
    publishChatAgentNames(new Map())
  })

  it("opens a live friend request in the app and leaves history intact", () => {
    showCards()
    upsertNotification({
      id: "srv:friend",
      kind: "friend",
      serverKind: "friend_request",
      title: "Friend request",
      body: "",
      actionable: true,
      href: "/settings/friends",
      timestamp: Date.now(),
    })
    upsertNotification({
      id: "srv:old-friend",
      kind: "friend",
      serverKind: "friend_request",
      title: "Previous friend request",
      body: "",
      href: "/settings/friends",
      timestamp: 1,
    })
    flush()
    render(() => <NotificationList needsOnly />)
    expect(screen.queryByText("Previous friend request")).toBeNull()
    fireEvent.click(screen.getByRole("button", { name: /Friend request/ }))
    flush()
    expect(mocks.requestFriends).toHaveBeenCalledOnce()
    expect(cardSurfaceView()).toBe("chat")
    expect(needsYouList().map((entry) => entry.id)).toEqual(["srv:friend"])
    expect(notificationList()).toHaveLength(2)
  })

  it("opens a pending personal task using the task list's Main scope", () => {
    showCards()
    upsertNotification({
      id: "srv:review",
      kind: "agent_job",
      serverKind: "agent_job_awaiting_approval",
      title: "Review plan",
      body: "",
      timestamp: Date.now(),
      actionable: true,
      taskTarget: {
        userId: "simulator",
        jobId: "plan",
        kgID: mainWorkspace.kgID,
      },
    })
    mocks.activeWorkspace.mockReturnValue(sharedWorkspace)
    mocks.workspaces.mockReturnValue([mainWorkspace, sharedWorkspace])
    flush()
    render(() => <NotificationList needsOnly />)
    fireEvent.click(screen.getByRole("button", { name: /Review plan/ }))
    flush()
    expect(cardSurfaceView()).toBe("chat")
    expect(mocks.selectWorkspace).toHaveBeenCalledWith(mainWorkspace)
    expect(mocks.requestAgentTask).toHaveBeenCalledWith({
      userId: "simulator",
      jobId: "plan",
      kgID: "",
    })
  })

  it("opens the reconnect popup in the notification click and selects MCP settings", () => {
    const popup = { close: vi.fn() }
    const open = vi.fn(() => popup)
    vi.stubGlobal("open", open)
    upsertNotification({
      id: "srv:mcp-expired",
      kind: "mcp",
      title: "Reconnect SN118 Backroom",
      body: "Sign in again to restore its tools.",
      timestamp: Date.now(),
      href: "/connections/mcp?reconnect=srv-1",
    })
    render(() => <NotificationList />)

    fireEvent.click(screen.getByRole("button", { name: /Reconnect SN118/ }))

    expect(open).toHaveBeenCalledWith(
      "about:blank",
      "_blank",
      "width=600,height=720"
    )
    expect(mocks.requestSettings).toHaveBeenCalledWith("mcp")
    flush()
    expect(pendingReconnect()?.serverId).toBe("srv-1")
    expect(pendingReconnect()?.popup).toBe(popup)
  })

  it("keeps a reconnect notice unread when the person stays in their editor", async () => {
    const closed = Promise.withResolvers<void>()
    const popup = { close: vi.fn(() => closed.resolve()) }
    vi.stubGlobal(
      "open",
      vi.fn(() => popup)
    )
    upsertNotification({
      id: "srv:mcp-expired",
      kind: "mcp",
      title: "Reconnect SN118 Backroom",
      body: "Sign in again to restore its tools.",
      timestamp: Date.now(),
      href: "/connections/mcp?reconnect=srv-1",
    })
    flush()
    let leave = false
    const unregister = registerSurfaceLeaveGuard({
      shouldBlock: () => true,
      beforeLeave: async () => leave,
    })
    mocks.requestSettings.mockImplementation(() => {
      deferSurfaceLeave(() => {})
    })
    try {
      render(() => <NotificationList />)
      const row = () => screen.getByRole("button", { name: /Reconnect SN118/ })
      fireEvent.click(row())
      await closed.promise
      flush()
      expect(unreadNotificationCount()).toBe(1)

      leave = true
      fireEvent.click(row())
      await vi.waitFor(() => {
        flush()
        expect(unreadNotificationCount()).toBe(0)
      })
      expect(popup.close).toHaveBeenCalledOnce()
    } finally {
      unregister()
      mocks.requestSettings.mockReset()
    }
  })

  it("opens the exact task in-app instead of relying on browser history", async () => {
    const taskTarget = {
      jobId: "sim-job-001",
      userId: "sim-user-001",
      kgID: "",
    }
    upsertNotification({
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
    render(() => <NotificationList />)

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
    upsertNotification({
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
    render(() => <NotificationList />)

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
    upsertNotification({
      id: "srv:pending-shared-task",
      kind: "agent_job",
      title: "Pending shared workspace task",
      body: "Your task finished.",
      timestamp: Date.now(),
      taskTarget,
      href: "/agents?job=shared-job",
    })
    mocks.workspacePending = () => true
    mocks.activeWorkspace.mockReturnValue(undefined)
    mocks.workspaces.mockReturnValue([])
    render(() => <NotificationList />)

    await fireEvent.click(
      screen.getByRole("button", { name: /Pending shared workspace task/ })
    )

    expect(mocks.requestAgentTasks).not.toHaveBeenCalled()
    expect(mocks.requestAgentTask).not.toHaveBeenCalled()
    expect(mocks.selectWorkspace).not.toHaveBeenCalled()
  })

  function queueWorkspaceTask() {
    const [pending, setPending] = createSignal(true)
    const [needsOnly, setNeedsOnly] = createSignal(false)
    mocks.workspacePending = pending
    mocks.activeWorkspace.mockReturnValue(mainWorkspace)
    mocks.workspaces.mockReturnValue([mainWorkspace, sharedWorkspace])
    const taskTarget = {
      jobId: "queued",
      userId: "sim-user-001",
      kgID: "graph-b",
    }
    upsertNotification({
      id: "srv:queued",
      serverId: "queued",
      groupKey: "task-updates",
      kind: "agent_job",
      title: "Queued task",
      body: "Task finished.",
      timestamp: Date.now(),
      taskTarget,
    })
    render(() => <NotificationList needsOnly={needsOnly()} />)
    fireEvent.click(screen.getByText("Queued task"))
    flush()
    expect(mocks.requestAgentTask).not.toHaveBeenCalled()
    return {
      setNeedsOnly,
      taskTarget,
      settle: () => {
        setPending(false)
        flush()
      },
    }
  }

  it.each(["same flush", "away and back"])(
    "cancels a queued task when switching notification tabs (%s)",
    (mode) => {
      const { setNeedsOnly, settle } = queueWorkspaceTask()
      setNeedsOnly(true)
      if (mode === "away and back") {
        flush()
        setNeedsOnly(false)
        flush()
      }
      settle()
      expect(mocks.requestAgentTask).not.toHaveBeenCalled()
      expect(mocks.selectWorkspace).not.toHaveBeenCalled()
    }
  )

  it("keeps a newer error open instead of navigating to a queued task", () => {
    upsertNotification({
      id: "local:error",
      kind: "error",
      title: "Update failed",
      body: "Try again",
      timestamp: Date.now(),
      error: {
        ref: "fixture",
        code: "failed",
        where: "Tasks",
        status: 500,
        reportable: false,
        retryable: false,
      },
    })
    const { settle } = queueWorkspaceTask()
    const error = screen.getByRole("button", {
      name: /Update failed/,
      expanded: false,
    })
    fireEvent.click(error)
    flush()
    expect(error).toHaveAttribute("aria-expanded", "true")
    settle()
    expect(mocks.requestAgentTask).not.toHaveBeenCalled()
    expect(mocks.selectWorkspace).not.toHaveBeenCalled()
  })

  it.each(["regroup", "switch accounts"])(
    "does not replay a queued task after notifications %s",
    (action) => {
      const { settle, taskTarget } = queueWorkspaceTask()
      const switched = action === "switch accounts"
      if (switched) setNotificationScope("other")
      upsertNotification({
        id: switched ? "srv:queued" : "srv:newer",
        serverId: switched ? "queued" : "newer",
        groupKey: "task-updates",
        kind: "agent_job",
        title: "New task",
        body: "",
        timestamp: Date.now() + 1000,
        taskTarget: { ...taskTarget, jobId: "other" },
      })
      settle()
      expect(screen.queryByText("Queued task")).toBeNull()
      expect(mocks.requestAgentTask).not.toHaveBeenCalled()
      expect(mocks.selectWorkspace).not.toHaveBeenCalled()
    }
  )

  it("retries a queued task once if its row is still selected", () => {
    const { settle, taskTarget } = queueWorkspaceTask()
    settle()
    expect(mocks.selectWorkspace).toHaveBeenCalledWith(sharedWorkspace)
    expect(mocks.requestAgentTask).toHaveBeenCalledTimes(1)
    expect(mocks.requestAgentTask).toHaveBeenCalledWith(taskTarget)
  })

  it("opens file suggestions in their graph without applying them", async () => {
    const target = { kgID: "graph-b" }
    upsertNotification({
      id: "srv:file-suggestions",
      kind: "memory",
      serverKind: "folder_merge_suggested",
      title: "File organization suggestions ready",
      body: "Ditto found a way to tidy your files.",
      timestamp: Date.now(),
      fileSuggestionTarget: target,
      href: "/files",
    })
    mocks.activeWorkspace.mockReturnValue(mainWorkspace)
    mocks.workspaces.mockReturnValue([mainWorkspace, sharedWorkspace])
    render(() => <NotificationList />)

    await fireEvent.click(
      screen.getByRole("button", {
        name: /File organization suggestions ready/,
      })
    )

    expect(mocks.selectWorkspace).not.toHaveBeenCalled()
    await waitFor(() =>
      expect(mocks.requestFileSuggestionReview).toHaveBeenCalledWith({
        ...target,
        workspaceName: "Project memory",
        canWrite: true,
        accessState: "available",
      })
    )
    expect(mocks.requestAgentTask).not.toHaveBeenCalled()
  })

  it("waits to classify file access while the workspace directory resolves", async () => {
    const target = { kgID: "graph-b" }
    upsertNotification({
      id: "srv:file-suggestions-pending-directory",
      kind: "memory",
      serverKind: "folder_merge_suggested",
      title: "Review files without a directory snapshot",
      body: "Ditto found a way to tidy your files.",
      timestamp: Date.now(),
      fileSuggestionTarget: target,
    })
    mocks.workspacePending = () => true
    mocks.activeWorkspace.mockReturnValue(undefined)
    mocks.workspaces.mockReturnValue([])
    render(() => <NotificationList />)

    await fireEvent.click(
      screen.getByRole("button", {
        name: /Review files without a directory snapshot/,
      })
    )

    expect(mocks.requestFileSuggestionReview).not.toHaveBeenCalled()
    expect(mocks.requestAgentTasks).not.toHaveBeenCalled()
  })

  it("opens review in a recoverable state when the directory request fails", async () => {
    const target = { kgID: "graph-b" }
    upsertNotification({
      id: "srv:file-suggestions-directory-error",
      kind: "memory",
      serverKind: "folder_merge_suggested",
      title: "Review files after a directory error",
      body: "Ditto found a way to tidy your files.",
      timestamp: Date.now(),
      fileSuggestionTarget: target,
    })
    mocks.workspaceError = new Error("offline")
    mocks.activeWorkspace.mockReturnValue(undefined)
    mocks.workspaces.mockReturnValue([])
    render(() => <NotificationList />)

    await fireEvent.click(
      screen.getByRole("button", {
        name: /Review files after a directory error/,
      })
    )

    expect(mocks.requestFileSuggestionReview).toHaveBeenCalledWith({
      ...target,
      workspaceName: "this memory",
      canWrite: false,
      accessState: "unknown",
    })
  })

  it("switches to a reply's space before opening its conversation", async () => {
    const thread = { graphId: "graph-b", sessionId: "agent-7" }
    upsertNotification({
      id: "srv:reply-in-shared",
      kind: "agent_job",
      serverKind: "turn_completed",
      title: "Ditto replied",
      body: "this space is for omni aura",
      timestamp: Date.now(),
      thread,
    })
    mocks.activeWorkspace.mockReturnValue(mainWorkspace)
    mocks.workspaces.mockReturnValue([mainWorkspace, sharedWorkspace])
    render(() => <NotificationList />)

    await fireEvent.click(screen.getByRole("button", { name: /omni aura/ }))

    expect(mocks.selectWorkspace).toHaveBeenCalledWith(sharedWorkspace)
    expect(mocks.requestThread).toHaveBeenCalledWith(thread)
    expect(mocks.selectWorkspace.mock.invocationCallOrder[0]).toBeLessThan(
      mocks.requestThread.mock.invocationCallOrder[0]
    )
  })

  it("switches back to Personal Space for a reply on Main", async () => {
    const thread = { graphId: "", sessionId: "main" }
    upsertNotification({
      id: "srv:reply-in-main",
      kind: "agent_job",
      serverKind: "turn_completed",
      title: "Ditto replied",
      body: "personal reply",
      timestamp: Date.now(),
      thread,
    })
    mocks.activeWorkspace.mockReturnValue(sharedWorkspace)
    mocks.workspaces.mockReturnValue([mainWorkspace, sharedWorkspace])
    render(() => <NotificationList />)

    await fireEvent.click(
      screen.getByRole("button", { name: /personal reply/ })
    )

    expect(mocks.selectWorkspace).toHaveBeenCalledWith(mainWorkspace)
    expect(mocks.requestThread).toHaveBeenCalledWith(thread)
  })

  it("opens a Main reply stored under the owner's canonical graph id", async () => {
    upsertNotification({
      id: "srv:reply-canonical-main",
      kind: "agent_job",
      serverKind: "turn_completed",
      title: "Ditto replied",
      body: "canonical main reply",
      timestamp: Date.now(),
      thread: { graphId: "user_memories_simulator", sessionId: "main" },
    })
    mocks.activeWorkspace.mockReturnValue(sharedWorkspace)
    mocks.workspaces.mockReturnValue([mainWorkspace, sharedWorkspace])
    render(() => <NotificationList />)

    await fireEvent.click(
      screen.getByRole("button", { name: /canonical main reply/ })
    )

    expect(mocks.selectWorkspace).toHaveBeenCalledWith(mainWorkspace)
    expect(mocks.requestThread).toHaveBeenCalledWith({
      graphId: "",
      sessionId: "main",
    })
  })

  it("opens a canonical-id Main reply when the directory has no Main entry", async () => {
    setNotificationScope("simulator")
    upsertNotification({
      id: "srv:reply-canonical-main-no-directory",
      kind: "agent_job",
      serverKind: "turn_completed",
      title: "Ditto replied",
      body: "canonical main without directory",
      timestamp: Date.now(),
      thread: { graphId: "user_memories_simulator", sessionId: "main" },
    })
    mocks.workspaceError = new Error("offline")
    mocks.activeWorkspace.mockReturnValue(undefined)
    mocks.workspaces.mockReturnValue([])
    render(() => <NotificationList />)

    await fireEvent.click(
      screen.getByRole("button", { name: /canonical main without directory/ })
    )

    expect(mocks.toastInfo).not.toHaveBeenCalled()
    expect(mocks.setActiveGraphAlias).toHaveBeenCalledWith("main")
    expect(mocks.requestThread).toHaveBeenCalledWith({
      graphId: "",
      sessionId: "main",
    })
  })

  it("opens a reply in the current space without switching", async () => {
    const thread = { graphId: "graph-b", sessionId: "agent-7" }
    upsertNotification({
      id: "srv:reply-here",
      kind: "agent_job",
      serverKind: "turn_completed",
      title: "Ditto replied",
      body: "same space reply",
      timestamp: Date.now(),
      thread,
    })
    mocks.activeWorkspace.mockReturnValue(sharedWorkspace)
    mocks.workspaces.mockReturnValue([mainWorkspace, sharedWorkspace])
    render(() => <NotificationList />)

    await fireEvent.click(
      screen.getByRole("button", { name: /same space reply/ })
    )

    expect(mocks.selectWorkspace).not.toHaveBeenCalled()
    expect(mocks.requestThread).toHaveBeenCalledWith(thread)
  })

  it("waits for the workspace directory before routing a reply", async () => {
    const thread = { graphId: "graph-b", sessionId: "agent-7" }
    upsertNotification({
      id: "srv:reply-pending-directory",
      kind: "agent_job",
      serverKind: "turn_completed",
      title: "Ditto replied",
      body: "reply while loading",
      timestamp: Date.now(),
      thread,
    })
    mocks.workspacePending = () => true
    mocks.activeWorkspace.mockReturnValue(undefined)
    mocks.workspaces.mockReturnValue([])
    render(() => <NotificationList />)

    await fireEvent.click(
      screen.getByRole("button", { name: /reply while loading/ })
    )

    expect(mocks.selectWorkspace).not.toHaveBeenCalled()
    expect(mocks.requestThread).not.toHaveBeenCalled()
  })

  it("does not park a reply whose space is no longer available", async () => {
    upsertNotification({
      id: "srv:reply-revoked",
      kind: "agent_job",
      serverKind: "turn_completed",
      title: "Ditto replied",
      body: "revoked space reply",
      timestamp: Date.now(),
      thread: { graphId: "graph-gone", sessionId: "agent-7" },
    })
    mocks.activeWorkspace.mockReturnValue(mainWorkspace)
    mocks.workspaces.mockReturnValue([mainWorkspace, sharedWorkspace])
    render(() => <NotificationList />)

    await fireEvent.click(
      screen.getByRole("button", { name: /revoked space reply/ })
    )

    expect(mocks.selectWorkspace).not.toHaveBeenCalled()
    expect(mocks.requestThread).not.toHaveBeenCalled()
    expect(mocks.toastInfo).toHaveBeenCalledOnce()
  })

  it("does not park another space's reply when the directory failed to load", async () => {
    upsertNotification({
      id: "srv:reply-shared-directory-error",
      kind: "agent_job",
      serverKind: "turn_completed",
      title: "Ditto replied",
      body: "shared reply after directory error",
      timestamp: Date.now(),
      thread: { graphId: "graph-b", sessionId: "agent-7" },
    })
    mocks.workspaceError = new Error("offline")
    mocks.activeWorkspace.mockReturnValue(undefined)
    mocks.workspaces.mockReturnValue([])
    render(() => <NotificationList />)

    await fireEvent.click(
      screen.getByRole("button", { name: /shared reply after directory error/ })
    )

    expect(mocks.requestThread).not.toHaveBeenCalled()
    expect(mocks.setActiveGraphAlias).not.toHaveBeenCalled()
    expect(mocks.toastInfo).toHaveBeenCalledOnce()
  })

  it("still opens a Main reply when the workspace directory failed to load", async () => {
    const thread = { graphId: "", sessionId: "main" }
    upsertNotification({
      id: "srv:reply-directory-error",
      kind: "agent_job",
      serverKind: "turn_completed",
      title: "Ditto replied",
      body: "main reply during directory outage",
      timestamp: Date.now(),
      thread,
    })
    mocks.workspaceError = new Error("offline")
    mocks.activeWorkspace.mockReturnValue(undefined)
    mocks.workspaces.mockReturnValue([])
    render(() => <NotificationList />)

    await fireEvent.click(
      screen.getByRole("button", { name: /main reply during directory outage/ })
    )

    expect(mocks.selectWorkspace).not.toHaveBeenCalled()
    expect(mocks.setActiveGraphAlias).toHaveBeenCalledWith("main")
    expect(mocks.requestThread).toHaveBeenCalledWith(thread)
  })

  it.each([
    ["javascript:void(0)", null],
    ["data:text/html,x", null],
    ["blob:http://localhost/1", null],
    ["https://example.com/a", null],
    ["//example.com/a", null],
    ["/.//example.com/a", null],
    ["http://[", null],
    ["/files?id=1#a", "/files?id=1#a"],
    [`${window.location.origin}/files`, "/files"],
  ])("a click on a row linking to %s opens %s", async (href, opened) => {
    const assign = vi.fn()
    const { origin, protocol, host } = window.location
    vi.stubGlobal("location", {
      href: window.location.href,
      origin,
      protocol,
      host,
      assign,
    })
    upsertNotification({
      id: "srv:linked",
      kind: "system",
      title: "Linked alert",
      body: "Open it",
      timestamp: Date.now(),
      href,
    })
    render(() => <NotificationList />)

    await fireEvent.click(screen.getByRole("button", { name: /Linked alert/ }))

    expect(assign.mock.calls).toEqual(opened ? [[opened]] : [])
  })

  it("opens the task list when a live event has no authoritative graph", async () => {
    upsertNotification({
      id: "job:unscoped",
      kind: "agent_job",
      title: "Unscoped live task",
      body: "Task completed",
      timestamp: Date.now(),
      href: "/agents",
    })
    mocks.activeWorkspace.mockReturnValue(mainWorkspace)
    mocks.workspaces.mockReturnValue([mainWorkspace, sharedWorkspace])
    render(() => <NotificationList />)

    await fireEvent.click(
      screen.getByRole("button", { name: /Unscoped live task/ })
    )

    expect(mocks.requestAgentTasks).toHaveBeenCalledOnce()
    expect(mocks.requestAgentTask).not.toHaveBeenCalled()
  })
})
