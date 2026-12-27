import {
  cleanup,
  fireEvent,
  render,
  renderHook,
  screen,
  waitFor,
} from "@solidjs/testing-library"
import { createSignal, flush } from "solid-js"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { type ChatAgent, ChatAgentSchema } from "@/api/chatAgents"
import type { Session } from "@/api/sessions"
import {
  clearStudentPrivateThreadCache,
  ensureStudentPrivateThread,
} from "@/lib/studentPrivateThread"
import { useStudentSpaceThreadRedirect } from "@/hooks/useStudentSpaceThreadRedirect"
import { ShellNavigationContext } from "./ShellNavigationContext"
import StudioSidebar from "./StudioSidebar"
import StudioRail from "./StudioRail"

const mocks = vi.hoisted(() => ({
  isStudent: true,
  uid: "student-user-1",
  kgID: "app_test-course_owner",
  surface: "chat",
  activeThreadId: null as string | null,
  agents: [] as ChatAgent[],
  sessions: [] as Session[],
  readSessions: undefined as (() => Session[]) | undefined,
  threadsPending: false,
  openAgentContextMenu: vi.fn(),
  openFiles: vi.fn(),
  openPrimary: vi.fn(),
  openThread: vi.fn(),
  openMainAgent: vi.fn(),
  focusMainInput: vi.fn(),
  focusOnSwitch: false,
  openNewChat: vi.fn(),
  openSettings: vi.fn(),
  openSidebar: vi.fn(),
  openQuickSearch: vi.fn(),
  registerThreadMetadata: vi.fn(),
  createChatAgentThread: vi.fn(),
  invalidateQueries: vi.fn(),
  notifyError: vi.fn(),
}))

vi.mock("@/lib/errors", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/errors")>()
  return {
    ...actual,
    notifyError: mocks.notifyError,
  }
})

vi.mock("@/api/chatAgents", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/api/chatAgents")>()
  return {
    ...actual,
    createChatAgentThread: mocks.createChatAgentThread,
  }
})

vi.mock("@/hooks/useActiveGraph", () => ({
  useActiveGraphKgID: () => () => mocks.kgID,
  useActiveGraphState: () => () => ({
    alias: "test-org/test-course",
    kgID: mocks.kgID,
    status: "resolved" as const,
    label: "Test Course",
    canWrite: !mocks.isStudent,
    canChat: true,
    canAdminister: !mocks.isStudent,
    role: mocks.isStudent ? ("student" as const) : ("owner" as const),
    isStudent: mocks.isStudent,
    ready: true,
  }),
}))

vi.mock("@/hooks/useAuth", () => ({
  useAuth: () => ({
    user: () => ({ uid: mocks.uid }),
    accountSessions: () => [],
    activeAccountID: () => mocks.uid,
    switchAccount: vi.fn(),
    addAccount: vi.fn(),
    signOut: vi.fn(),
    signOutAll: vi.fn(),
  }),
}))

vi.mock("@/hooks/useHomeScreen", () => ({
  agentTasksView: () => "tasks",
  mainSurface: () => mocks.surface,
  settingsSurfaceTab: () => "account",
  settingsReturnSurface: () => "chat",
  returnFromSettings: vi.fn(),
}))

vi.mock("@/hooks/useSurfaceCoordinator", () => ({
  useSurfaceCoordinator: () => ({
    openFiles: mocks.openFiles,
    openPrimary: mocks.openPrimary,
    openThread: mocks.openThread,
    openMainAgent: mocks.openMainAgent,
    openNewChat: mocks.openNewChat,
    openSettings: mocks.openSettings,
  }),
}))

vi.mock("@/hooks/useThreads", () => ({
  useThreads: () => ({
    activeThreadId: () => mocks.activeThreadId,
    sidebarAgents: () => mocks.agents,
    sessions: () => mocks.readSessions?.() ?? mocks.sessions,
    isPending: () => mocks.threadsPending,
    registerThreadMetadata: mocks.registerThreadMetadata,
    setEditingSession: vi.fn(),
    isThreadUnread: () => false,
    sidebarCounts: () => undefined,
  }),
}))

vi.mock("@/hooks/useThreadStreaming", () => ({
  useThreadStreaming: () => ({
    isThreadStreaming: () => false,
    streamingThreadIds: () => [],
    threadAgentId: () => undefined,
  }),
}))

vi.mock("@/hooks/useHasConnectedApps", () => ({
  useHasConnectedApps: () => () => false,
}))

vi.mock("@/contexts/ComposeContext", () => ({
  useOptionalComposeContext: () => ({ focusMainInput: mocks.focusMainInput }),
}))
vi.mock("@/hooks/useFeatures", () => ({
  useFeature: (flag: string) => () =>
    flag === "composer_focus_on_agent_switch" && mocks.focusOnSwitch,
  useFeatures: () => ({ dataUpdatedAt: 0 }),
}))

vi.mock("@/hooks/useModal", () => ({
  ModalId: { newThread: 10 },
  useModal: () => ({
    createOpenHandler: () => vi.fn(),
    getModalState: () => undefined,
  }),
}))

vi.mock("@/hooks/usePendingAgentThread", () => ({
  pendingAgentThread: () => null,
}))

vi.mock("@/hooks/useResourceBilling", () => ({
  useResourceBilling: () => ({
    query: { isSuccess: false, isRefetchError: false, data: undefined },
  }),
}))

vi.mock("@/hooks/useUser", () => ({
  useUser: () => ({ isPending: true, isError: false, data: undefined }),
}))

vi.mock("@/hooks/useStartFeedbackReport", () => ({
  useStartFeedbackReport: () => vi.fn(),
}))

vi.mock("@tanstack/solid-query", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@tanstack/solid-query")>()),
  useQueryClient: () => ({
    getQueryData: () => undefined,
    invalidateQueries: mocks.invalidateQueries,
  }),
  useQuery: () => ({ isSuccess: false, data: undefined }),
}))

vi.mock("@/components/shell/WorkspaceStrip", () => ({
  SidebarSpaceSwitcher: () => <button type="button">Test Course</button>,
}))

vi.mock("@/components/shell/Launcher", () => ({
  default: () => <button type="button">Tools</button>,
}))

vi.mock("@/components/shell/BotSidebar", () => ({
  default: () => (
    <nav aria-label="Course agents">
      <button type="button">Course Coach</button>
    </nav>
  ),
}))

vi.mock("./contextMenus/useSidebarContextMenus", () => ({
  useSidebarContextMenus: () => ({
    openAgentContextMenu: mocks.openAgentContextMenu,
  }),
}))

vi.mock("./agentPane", async (importOriginal) => {
  const actual = await importOriginal<typeof import("./agentPane")>()
  return {
    ...actual,
    useAgentPaneDirectory: () => ({
      directory: {
        agents: () => mocks.agents,
        hasNextPage: () => false,
        isFetching: () => false,
        isError: () => false,
        fetchNextPage: vi.fn(),
      },
      agents: () => mocks.agents,
      primary: () => mocks.agents.find((agent) => agent.kind === "main"),
      others: () => mocks.agents.filter((agent) => agent.kind !== "main"),
      apps: () => [],
      aiApps: () => [],
      clients: () => [],
      routers: () => [],
      unreadApps: () => 0,
    }),
  }
})

const coachAgent = ChatAgentSchema.parse({
  id: "coach-agent-1",
  name: "Course Coach",
  kind: "agent",
  mainThreadId: "coach-shared-main",
  kgId: "app_test-course_owner",
  metadata: { agentProfile: "course_coach" },
})

const privateCoachSession: Session = {
  id: "student-private-thread-1",
  type: "chat",
  title: "Course Coach",
  status: "active",
  pinned: false,
  agentId: "coach-agent-1",
  threadKind: "normal",
  visibility: "private",
  kgID: "app_test-course_owner",
  createdAt: "2026-12-15T10:00:00Z",
  updatedAt: "2026-12-15T10:00:00Z",
}

describe("Student Space UI and private thread routing", () => {
  beforeEach(() => {
    clearStudentPrivateThreadCache()
    mocks.uid = "student-user-1"
    mocks.isStudent = true
    mocks.kgID = "app_test-course_owner"
    mocks.surface = "chat"
    mocks.activeThreadId = "coach-shared-main"
    mocks.agents = [coachAgent]
    mocks.sessions = []
    mocks.readSessions = undefined
    mocks.threadsPending = false
    mocks.openAgentContextMenu.mockReset()
    mocks.focusMainInput.mockReset()
    mocks.focusOnSwitch = false
    mocks.openFiles.mockReset()
    mocks.openPrimary.mockReset()
    mocks.openThread.mockReset()
    mocks.openMainAgent.mockReset()
    mocks.openNewChat.mockReset()
    mocks.openSettings.mockReset()
    mocks.registerThreadMetadata.mockReset()
    mocks.createChatAgentThread.mockReset()
    mocks.invalidateQueries.mockReset()
    mocks.notifyError.mockReset()
  })

  afterEach(() => {
    cleanup()
  })

  it("hides Code and Connect apps for a student and exposes one-click Lessons in StudioSidebar", () => {
    render(() => (
      <ShellNavigationContext
        value={{
          openSidebar: mocks.openSidebar,
          sidebarOpen: () => true,
          openQuickSearch: mocks.openQuickSearch,
        }}
      >
        <StudioSidebar />
      </ShellNavigationContext>
    ))
    flush()

    expect(screen.queryByRole("button", { name: "Code" })).toBeNull()
    expect(screen.queryByText("Connect apps")).toBeNull()
    const lessonsBtn = screen.getByRole("button", { name: "Lessons" })
    fireEvent.click(lessonsBtn)
    expect(mocks.openFiles).toHaveBeenCalledWith({ workspaceId: null })
  })

  it("keeps Connect apps visible for a Space owner, with Code in Tools", () => {
    mocks.isStudent = false
    render(() => (
      <ShellNavigationContext
        value={{
          openSidebar: mocks.openSidebar,
          sidebarOpen: () => true,
          openQuickSearch: mocks.openQuickSearch,
        }}
      >
        <StudioSidebar />
      </ShellNavigationContext>
    ))
    flush()

    // Code moved from the rail into the Tools launcher.
    expect(screen.getByRole("button", { name: "Tools" })).toBeTruthy()
    expect(screen.getByText("Connect apps")).toBeTruthy()
    expect(screen.queryByRole("button", { name: "Lessons" })).toBeNull()
  })

  it.each([
    [true, "Course Coach"],
    [false, "Course Coach"],
    [true, "Ditto"],
    [false, "Ditto"],
  ] as const)(
    "matches the expanded agent menu on right-click in StudioRail (student=%s, agent=%s)",
    (student, name) => {
      mocks.isStudent = student
      if (name === "Ditto") {
        mocks.agents = [
          ChatAgentSchema.parse({ id: "main", kind: "main", name: "" }),
        ]
      }
      render(() => (
        <ShellNavigationContext
          value={{
            openSidebar: mocks.openSidebar,
            sidebarOpen: () => false,
            openQuickSearch: mocks.openQuickSearch,
          }}
        >
          <StudioRail
            student={student}
            account={<button type="button">Account</button>}
            settingsNav={() => <nav />}
          />
        </ShellNavigationContext>
      ))
      flush()
      fireEvent.contextMenu(screen.getByRole("button", { name }), { button: 2 })
      expect(mocks.openAgentContextMenu).toHaveBeenCalledTimes(student ? 0 : 1)
      expect(mocks.openThread).not.toHaveBeenCalled()
      expect(mocks.createChatAgentThread).not.toHaveBeenCalled()
    }
  )

  it("replaces Code with Lessons on StudioRail and opens the student private thread on agent click", async () => {
    mocks.focusOnSwitch = true
    mocks.activeThreadId = "another-thread"
    mocks.createChatAgentThread.mockResolvedValue({ ok: privateCoachSession })

    render(() => (
      <ShellNavigationContext
        value={{
          openSidebar: mocks.openSidebar,
          sidebarOpen: () => false,
          openQuickSearch: mocks.openQuickSearch,
        }}
      >
        <StudioRail
          student
          account={<button type="button">Account</button>}
          settingsNav={() => <nav />}
        />
      </ShellNavigationContext>
    ))
    flush()

    expect(screen.queryByRole("button", { name: "Code" })).toBeNull()
    expect(screen.queryByRole("button", { name: "New chat" })).toBeNull()
    expect(screen.queryByRole("button", { name: "New agent" })).toBeNull()

    fireEvent.click(screen.getByRole("button", { name: "Lessons" }))
    expect(mocks.openFiles).toHaveBeenCalledWith({ workspaceId: null })

    fireEvent.click(screen.getByRole("button", { name: "Course Coach" }))
    await waitFor(() => {
      expect(mocks.createChatAgentThread).toHaveBeenCalledWith(
        "coach-agent-1",
        {},
        "app_test-course_owner"
      )
      expect(mocks.openThread).toHaveBeenCalledWith("student-private-thread-1")
    })
    expect(mocks.invalidateQueries).toHaveBeenCalledWith({
      queryKey: ["sessions"],
    })
    expect(mocks.invalidateQueries).toHaveBeenCalledWith({
      queryKey: ["chatAgents"],
    })
    expect(mocks.invalidateQueries).toHaveBeenCalledWith({
      queryKey: ["chatAgentThreads", "coach-agent-1"],
    })
    expect(mocks.focusMainInput).toHaveBeenCalledOnce()
    expect(mocks.openThread).not.toHaveBeenCalledWith("coach-shared-main")
  })

  it("surfaces errors via notifyError when student private thread creation fails on StudioRail", async () => {
    mocks.focusOnSwitch = true
    mocks.activeThreadId = "another-thread"
    mocks.createChatAgentThread.mockResolvedValue({
      err: new Error("network failed"),
    })

    render(() => (
      <ShellNavigationContext
        value={{
          openSidebar: mocks.openSidebar,
          sidebarOpen: () => false,
          openQuickSearch: mocks.openQuickSearch,
        }}
      >
        <StudioRail
          student
          account={<button type="button">Account</button>}
          settingsNav={() => <nav />}
        />
      </ShellNavigationContext>
    ))
    flush()

    fireEvent.click(screen.getByRole("button", { name: "Course Coach" }))
    await waitFor(() => {
      expect(mocks.notifyError).toHaveBeenCalled()
    })
    expect(mocks.focusMainInput).not.toHaveBeenCalled()
    expect(mocks.openThread).not.toHaveBeenCalled()
  })

  it("keeps a rail selection ahead of an earlier coach redirect", async () => {
    const coach = Promise.withResolvers<{ ok: Session }>()
    const choice = Promise.withResolvers<{ ok: Session }>()
    mocks.agents.push({
      ...coachAgent,
      id: "other",
      name: "Tutor",
      mainThreadId: "other-main",
    })
    mocks.openThread.mockImplementation((id) => {
      mocks.activeThreadId = id
    })
    mocks.createChatAgentThread
      .mockReturnValueOnce(coach.promise)
      .mockReturnValueOnce(choice.promise)
    renderHook(() => useStudentSpaceThreadRedirect())
    render(() => (
      <ShellNavigationContext
        value={{
          openSidebar: mocks.openSidebar,
          sidebarOpen: () => false,
          openQuickSearch: mocks.openQuickSearch,
        }}
      >
        <StudioRail
          student
          account={<button type="button">Account</button>}
          settingsNav={() => <nav />}
        />
      </ShellNavigationContext>
    ))
    flush()
    fireEvent.click(screen.getByRole("button", { name: "Tutor" }))
    expect(mocks.createChatAgentThread).toHaveBeenCalledTimes(2)
    coach.resolve({ ok: privateCoachSession })
    // Await the same deduplicated request as the redirect.
    await ensureStudentPrivateThread(mocks.kgID, coachAgent.id)
    flush()
    choice.resolve({
      ok: { ...privateCoachSession, id: "private-other", agentId: "other" },
    })
    await waitFor(() => expect(mocks.openThread).toHaveBeenCalled())
    flush()
    expect(mocks.openThread).toHaveBeenCalledExactlyOnceWith("private-other")
  })

  it("reports the current student redirect failure once across refreshes and again on a new visit", async () => {
    const [sessions, setSessions] = createSignal<Session[]>([])
    mocks.readSessions = sessions
    const err = new Error("Private chat unavailable")
    mocks.createChatAgentThread.mockResolvedValue({ err })
    renderHook(() => useStudentSpaceThreadRedirect())
    const settle = async (attempt: number) => {
      flush()
      expect(mocks.createChatAgentThread).toHaveBeenCalledTimes(attempt)
      await ensureStudentPrivateThread(mocks.kgID, coachAgent.id)
      flush()
    }
    await settle(1)
    expect(mocks.notifyError).toHaveBeenCalledExactlyOnceWith(
      err,
      expect.anything(),
      expect.objectContaining({ operation: "Couldn't open this chat" })
    )
    setSessions([])
    await settle(2)
    expect(mocks.notifyError).toHaveBeenCalledOnce()
    mocks.activeThreadId = "private-other"
    setSessions([
      { ...privateCoachSession, id: "private-other", agentId: "other" },
    ])
    flush()
    mocks.activeThreadId = "coach-shared-main"
    setSessions([])
    await settle(3)
    expect(mocks.notifyError).toHaveBeenCalledTimes(2)
    expect(mocks.openThread).not.toHaveBeenCalled()
  })

  it.each(["thread", "account", "space", "role", "surface", "unmount"])(
    "ignores stale student redirect failures after a change of %s",
    async (change) => {
      const pending = Promise.withResolvers<{ err: Error }>()
      mocks.createChatAgentThread.mockReturnValueOnce(pending.promise)
      const hook = renderHook(() => useStudentSpaceThreadRedirect())
      flush()
      expect(mocks.createChatAgentThread).toHaveBeenCalledOnce()
      const request = ensureStudentPrivateThread(mocks.kgID, coachAgent.id)
      if (change === "thread") mocks.activeThreadId = "other"
      if (change === "account") mocks.uid = "other-student"
      if (change === "space") mocks.kgID = "other-space"
      if (change === "role") mocks.isStudent = false
      if (change === "surface") mocks.surface = "settings"
      if (change === "unmount") hook.cleanup()
      pending.resolve({ err: new Error("Stale request") })
      await request
      flush()
      expect(mocks.notifyError).not.toHaveBeenCalled()
      expect(mocks.openThread).not.toHaveBeenCalled()
    }
  )

  it("auto-redirects a student landing on a shared main thread to their private thread", async () => {
    mocks.createChatAgentThread.mockResolvedValue({ ok: privateCoachSession })
    const [tick] = createSignal(0)
    renderHook(() => {
      tick()
      useStudentSpaceThreadRedirect()
    })
    flush()

    await waitFor(() => {
      expect(mocks.createChatAgentThread).toHaveBeenCalledWith(
        "coach-agent-1",
        {},
        "app_test-course_owner"
      )
      expect(mocks.openThread).toHaveBeenCalledWith("student-private-thread-1")
    })
  })

  it("does not redirect a student private-thread deep link while sessions are pending", async () => {
    mocks.activeThreadId = "student-private-deep-link"
    mocks.agents = [coachAgent]
    mocks.sessions = []
    mocks.threadsPending = true

    const [tick] = createSignal(0)
    renderHook(() => {
      tick()
      useStudentSpaceThreadRedirect()
    })
    flush()
    await Promise.resolve()

    expect(mocks.createChatAgentThread).not.toHaveBeenCalled()
    expect(mocks.openThread).not.toHaveBeenCalled()
  })

  it("uses the active Space graph scope on StudioRail when ChatAgent.kgId is empty", () => {
    const agentWithoutKg = ChatAgentSchema.parse({
      id: "coach-agent-1",
      name: "Course Coach",
      kind: "agent",
      mainThreadId: "coach-shared-main",
      metadata: { agentProfile: "course_coach" },
    })
    mocks.agents = [agentWithoutKg]
    mocks.sessions = [privateCoachSession]
    mocks.activeThreadId = "student-private-thread-1"

    render(() => (
      <ShellNavigationContext
        value={{
          openSidebar: mocks.openSidebar,
          sidebarOpen: () => false,
          openQuickSearch: mocks.openQuickSearch,
        }}
      >
        <StudioRail
          student
          studentKgID="app_test-course_owner"
          account={<button type="button">Account</button>}
          settingsNav={() => <nav />}
        />
      </ShellNavigationContext>
    ))
    flush()

    const coachBtn = screen.getByRole("button", { name: "Course Coach" })
    expect(coachBtn.getAttribute("aria-current")).toBe("page")
    fireEvent.click(coachBtn)
    expect(mocks.openThread).toHaveBeenCalledWith("student-private-thread-1")
  })
})
