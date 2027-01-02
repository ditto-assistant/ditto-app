import { QueryClient, QueryClientProvider } from "@tanstack/solid-query"
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@solidjs/testing-library"
import { flush } from "solid-js"
import { afterEach, describe, expect, it, vi } from "vitest"
import type { ChatAgent } from "@/api/chatAgents"
import { SessionSchema } from "@/api/sessions"
import type { EditingLoad } from "@/hooks/useThreads"
import {
  closeMoveAgentModal,
  moveAgentTarget,
} from "@/components/agents/moveAgentModalState"
import { ContextMenuProvider } from "@/components/ui/context-menu"
import { AppTranslationProvider } from "@/i18n"

const mocks = vi.hoisted(() => ({
  fetchSession: vi.fn(),
  registerThreadMetadata: vi.fn(),
  setEditingSession: vi.fn(),
  openEditor: vi.fn(),
  closeEditor: vi.fn(),
  editingLoad: null as EditingLoad | null,
  openNewChat: vi.fn(),
  activeGraphHooks: vi.fn(),
  surfaceHooks: vi.fn(),
  canWriteSpace: true,
}))

vi.mock("@/hooks/useAuth", () => ({
  useAuth: () => ({ user: () => ({ uid: "person-a" }) }),
}))
vi.mock("@/hooks/useActiveGraph", () => ({
  useActiveGraphKgID: () => {
    mocks.activeGraphHooks()
    return () => "graph-a"
  },
  useActiveGraphState: () => () => ({
    alias: "graph-a",
    kgID: "graph-a",
    status: "resolved",
    label: "Work",
    canWrite: mocks.canWriteSpace,
    ready: true,
  }),
}))
vi.mock("@/hooks/useThreads", () => ({
  isSupersededPinError: () => false,
  useThreads: () => ({
    unreadCount: () => 0,
    activeThreadId: () => null,
    setActiveThreadId: vi.fn(),
    isThreadUnread: () => false,
    markSidebarThreadRead: vi.fn(),
    markAllSidebarRead: vi.fn(),
    updateThread: vi.fn(),
    pinWriteSequence: () => 0,
    registerThreadMetadata: mocks.registerThreadMetadata,
    setEditingSession: (next: unknown) => {
      mocks.editingLoad = null
      mocks.setEditingSession(next)
    },
    editingLoad: () => mocks.editingLoad,
    setEditingLoad: (load: EditingLoad | null) => {
      mocks.editingLoad = load
    },
    captureThreadWriteScope: () => undefined,
  }),
}))
vi.mock("@/hooks/useModal", () => ({
  ModalId: { newThread: "newThread" },
  useModal: () => ({
    createOpenHandler: () => mocks.openEditor,
    createCloseHandler: () => mocks.closeEditor,
  }),
}))
vi.mock("@/hooks/useConfirmationDialog", () => ({
  useConfirmationDialog: () => ({ showConfirmationDialog: vi.fn() }),
}))
vi.mock("@/hooks/useFeatures", () => ({
  useFeature: () => () => false,
}))
vi.mock("@/hooks/useSurfaceCoordinator", () => ({
  useSurfaceCoordinator: () => {
    mocks.surfaceHooks()
    return { openNewChat: mocks.openNewChat }
  },
}))
vi.mock("@/lib/fetchDittoAPI", () => ({
  fetchDittoAPIOrThrow: (...args: unknown[]) => mocks.fetchSession(...args),
}))
vi.mock("@/lib/toast", () => ({
  toast: { error: vi.fn(), success: vi.fn(), dismiss: vi.fn() },
}))

import AgentRowMenu from "./AgentRowMenu"

const session = SessionSchema.parse({
  id: "research-main",
  type: "chat",
  title: "Research",
  agentId: "research",
  threadKind: "main",
  status: "active",
  metadata: { allowed_tools: ["search_memory"] },
  createdAt: "2026-09-23T00:00:00Z",
  updatedAt: "2026-09-23T00:00:00Z",
})

function renderMenu(ui: () => ReturnType<typeof AgentRowMenu> | unknown) {
  const queryClient = new QueryClient()
  return render(() => (
    <QueryClientProvider client={queryClient}>
      <AppTranslationProvider>
        <ContextMenuProvider>{ui() as never}</ContextMenuProvider>
      </AppTranslationProvider>
    </QueryClientProvider>
  ))
}

afterEach(() => {
  cleanup()
  vi.clearAllMocks()
  mocks.editingLoad = null
})

describe("AgentRowMenu", () => {
  it("ignores held Enter when a menu action returns focus", () => {
    renderMenu(() => <AgentRowMenu agentId="ops" agentName="Ops" />)
    const trigger = screen.getByRole("button", {
      name: "Agent actions for Ops",
    })
    trigger.focus()
    expect(fireEvent.keyDown(trigger, { key: "Enter", repeat: true })).toBe(
      false
    )
    fireEvent.keyUp(trigger, { key: "Enter" })
    expect(fireEvent.keyDown(trigger, { key: "Enter" })).toBe(true)
  })

  it("offers no New chat once threads are folded into the main chat", () => {
    renderMenu(() => (
      <AgentRowMenu agentId="research" agentName="Research" newThread={false} />
    ))
    fireEvent.click(
      screen.getByRole("button", { name: "Agent actions for Research" })
    )
    flush()
    expect(
      screen.getByRole("menuitem", { name: "Edit agent" })
    ).toBeInTheDocument()
    expect(screen.queryByRole("menuitem", { name: "New chat" })).toBeNull()
  })

  it("does not offer Move to submenu when moving is unavailable", () => {
    renderMenu(() => (
      <AgentRowMenu agentId="research" agentName="Research" sectionId="work" />
    ))
    fireEvent.click(
      screen.getByRole("button", { name: "Agent actions for Research" })
    )
    flush()
    expect(
      screen.getByRole("menuitem", { name: "New chat" })
    ).toBeInTheDocument()
    expect(screen.queryByRole("menuitem", { name: "Move to…" })).toBeNull()
  })

  it.each(["main", "research"])(
    "starts a new chat owned by %s and closes the mobile drawer",
    (agentId) => {
      const onNavigate = vi.fn()
      renderMenu(() => (
        <AgentRowMenu
          agentId={agentId}
          agentName="Selected Ditto"
          mainThreadId="different-main-thread"
          onNavigate={onNavigate}
        />
      ))
      fireEvent.click(
        screen.getByRole("button", {
          name:
            agentId === "main"
              ? "Actions for Selected Ditto"
              : "Agent actions for Selected Ditto",
        })
      )
      flush()
      fireEvent.click(screen.getByRole("menuitem", { name: "New chat" }))
      flush()
      expect(mocks.openNewChat).toHaveBeenCalledExactlyOnceWith({
        agentId,
        agentName: "Selected Ditto",
      })
      expect(onNavigate).toHaveBeenCalledOnce()
      expect(mocks.openEditor).not.toHaveBeenCalled()
      expect(mocks.fetchSession).not.toHaveBeenCalled()
    }
  )

  it("builds the workspace and surface hooks only for a menu that opens and toggles expanded state", () => {
    // The agent pane renders one menu trigger per agent; hundreds of rows each
    // building active-graph queries dominated a large account's first paint.
    renderMenu(() => (
      <>
        <AgentRowMenu agentId="research" agentName="Research" />
        <AgentRowMenu agentId="ops" agentName="Ops" />
        <AgentRowMenu agentId="scratch" agentName="Scratch" />
      </>
    ))
    expect(mocks.activeGraphHooks).not.toHaveBeenCalled()
    expect(mocks.surfaceHooks).not.toHaveBeenCalled()

    const opsBtn = screen.getByRole("button", { name: "Agent actions for Ops" })
    expect(opsBtn).toHaveAttribute("aria-expanded", "false")
    fireEvent.click(opsBtn)
    flush()
    expect(opsBtn).toHaveAttribute("aria-expanded", "true")
    expect(opsBtn).toHaveAttribute("data-expanded", "")
    expect(
      screen.getByRole("menuitem", { name: "New chat" })
    ).toBeInTheDocument()
    expect(mocks.activeGraphHooks).toHaveBeenCalledOnce()
    expect(mocks.surfaceHooks).toHaveBeenCalledOnce()

    // Clicking the trigger again closes the menu cleanly.
    fireEvent.click(opsBtn)
    flush()
    expect(opsBtn).toHaveAttribute("aria-expanded", "false")
    expect(screen.queryByRole("menu")).toBeNull()
  })

  it("opens the full canonical Ditto configuration from Chats", async () => {
    mocks.fetchSession.mockResolvedValue(session)
    renderMenu(() => (
      <AgentRowMenu
        agentId="research"
        agentName="Research"
        mainThreadId="research-main"
      />
    ))

    fireEvent.click(
      screen.getByRole("button", { name: "Agent actions for Research" })
    )
    flush()
    fireEvent.click(screen.getByRole("menuitem", { name: "Edit agent" }))
    flush()

    await waitFor(() =>
      expect(mocks.setEditingSession).toHaveBeenLastCalledWith(session)
    )
    expect(mocks.openEditor).toHaveBeenCalledOnce()
    expect(mocks.closeEditor).not.toHaveBeenCalled()
    expect(mocks.registerThreadMetadata).toHaveBeenCalledWith(session)
    expect(mocks.fetchSession.mock.calls[0]?.[0]).toContain("research-main")
    expect(mocks.fetchSession.mock.calls[0]?.[0]).toContain("kg=graph-a")
  })

  it("aborts an in-flight edit-agent fetch when the menu owner unmounts", async () => {
    let capturedSignal: AbortSignal | undefined
    let resolveFetch!: (value: unknown) => void
    mocks.fetchSession.mockImplementation(
      (_url: string, _schema: unknown, opts?: { signal?: AbortSignal }) => {
        capturedSignal = opts?.signal
        return new Promise((resolve) => {
          resolveFetch = resolve
        })
      }
    )

    const { unmount } = renderMenu(() => (
      <AgentRowMenu
        agentId="research"
        agentName="Research"
        mainThreadId="research-main"
      />
    ))

    fireEvent.click(
      screen.getByRole("button", { name: "Agent actions for Research" })
    )
    flush()
    fireEvent.click(screen.getByRole("menuitem", { name: "Edit agent" }))
    flush()

    expect(capturedSignal?.aborted).toBe(false)
    unmount()
    expect(capturedSignal?.aborted).toBe(true)

    resolveFetch(session)
    await Promise.resolve()
    await Promise.resolve()
    expect(mocks.closeEditor).toHaveBeenCalledOnce()
    expect(mocks.setEditingSession).not.toHaveBeenCalledWith(session)
  })

  const startEditing = () => {
    renderMenu(() => (
      <AgentRowMenu
        agentId="research"
        agentName="Research"
        mainThreadId="research-main"
      />
    ))
    fireEvent.click(
      screen.getByRole("button", { name: "Agent actions for Research" })
    )
    flush()
    fireEvent.click(screen.getByRole("menuitem", { name: "Edit agent" }))
    flush()
  }

  it("opens the editor before the agent has loaded, and retries in it (DITTO-5379)", async () => {
    mocks.fetchSession.mockRejectedValueOnce(new Error("offline"))
    startEditing()
    expect(mocks.openEditor).toHaveBeenCalledOnce()
    expect(mocks.editingLoad).toMatchObject({ failed: false })

    await waitFor(() =>
      expect(mocks.editingLoad).toMatchObject({ failed: true })
    )
    mocks.fetchSession.mockResolvedValue(session)
    mocks.editingLoad!.retry()
    expect(mocks.editingLoad).toMatchObject({ failed: false })
    await waitFor(() =>
      expect(mocks.setEditingSession).toHaveBeenLastCalledWith(session)
    )
    expect(mocks.openEditor).toHaveBeenCalledOnce()
    expect(mocks.closeEditor).not.toHaveBeenCalled()
  })

  it("leaves the window to a form that took it over while the agent loaded", async () => {
    let answer!: (value: unknown) => void
    mocks.fetchSession.mockReturnValue(
      new Promise((resolve) => {
        answer = resolve
      })
    )
    startEditing()
    const load = mocks.editingLoad!
    mocks.editingLoad = null // New agent was opened.
    answer(session)
    await Promise.resolve()
    await Promise.resolve()
    load.cancel()
    expect(mocks.setEditingSession).not.toHaveBeenCalledWith(session)
    expect(mocks.closeEditor).not.toHaveBeenCalled()
  })

  it("offers Move to another Space for custom agents when writable, hides it for main/space-main and read-only spaces", async () => {
    closeMoveAgentModal()
    mocks.canWriteSpace = true
    const customAgent: ChatAgent = {
      id: "research",
      kind: "chat",
      name: "Research",
      mainThreadId: "research",
      kgId: "graph-a",
      status: "active",
      pinned: false,
      threadCount: 1,
      lastActivityAt: null,
      metadata: {},
      connections: [],
    }
    const spaceMainAgent: ChatAgent = {
      ...customAgent,
      id: "main:graph-a",
      kind: "main",
      name: "Space Main",
      mainThreadId: "main:graph-a",
    }

    const onMoved = vi.fn()
    renderMenu(() => (
      <>
        <AgentRowMenu
          agent={customAgent}
          agentId="research"
          agentName="Research"
          onMoved={onMoved}
        />
        <AgentRowMenu
          agent={spaceMainAgent}
          agentId="main"
          agentName="Space Main"
        />
      </>
    ))

    // Custom agent shows Move to another Space… and opens move modal.
    fireEvent.click(
      screen.getByRole("button", { name: "Agent actions for Research" })
    )
    flush()
    fireEvent.click(
      screen.getByRole("menuitem", { name: "Move to another Space…" })
    )
    flush()
    await waitFor(() => expect(moveAgentTarget()?.agent).toEqual(customAgent))
    expect(moveAgentTarget()?.currentKgID).toBe("graph-a")
    closeMoveAgentModal()

    // Space Main agent must NOT show Move to another Space… and labels edit as Edit Ditto.
    cleanup()
    renderMenu(() => (
      <AgentRowMenu
        agent={spaceMainAgent}
        agentId="main"
        agentName="Space Main"
      />
    ))
    fireEvent.click(
      screen.getByRole("button", { name: "Actions for Space Main" })
    )
    flush()
    expect(
      screen.getByRole("menuitem", { name: "Edit Ditto" })
    ).toBeInTheDocument()
    expect(
      screen.queryByRole("menuitem", { name: "Move to another Space…" })
    ).toBeNull()

    // Read-only space must NOT show Move to another Space….
    cleanup()
    mocks.canWriteSpace = false
    renderMenu(() => (
      <AgentRowMenu
        agent={customAgent}
        agentId="research"
        agentName="Research"
      />
    ))
    fireEvent.click(
      screen.getByRole("button", { name: "Agent actions for Research" })
    )
    flush()
    expect(
      screen.getByRole("menuitem", { name: "Edit agent" })
    ).toBeInTheDocument()
    expect(
      screen.queryByRole("menuitem", { name: "Move to another Space…" })
    ).toBeNull()
    mocks.canWriteSpace = true
  })
})
