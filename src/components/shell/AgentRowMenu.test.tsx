import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@solidjs/testing-library"
import { afterEach, describe, expect, it, vi } from "vitest"
import type { ChatAgent } from "@/api/chatAgents"
import { SessionSchema } from "@/api/sessions"
import {
  closeMoveAgentModal,
  moveAgentTarget,
} from "@/components/agents/moveAgentModalState"

const mocks = vi.hoisted(() => ({
  fetchSession: vi.fn(),
  registerThreadMetadata: vi.fn(),
  setEditingSession: vi.fn(),
  openEditor: vi.fn(),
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
  useThreads: () => ({
    registerThreadMetadata: mocks.registerThreadMetadata,
    setEditingSession: mocks.setEditingSession,
  }),
}))
vi.mock("@/hooks/useModal", () => ({
  ModalId: { newThread: "newThread" },
  useModal: () => ({ createOpenHandler: () => mocks.openEditor }),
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
  toast: { error: vi.fn() },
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

afterEach(() => {
  cleanup()
  vi.clearAllMocks()
})

describe("AgentRowMenu", () => {
  it("offers no New Thread once threads are folded into the main chat", async () => {
    render(() => (
      <AgentRowMenu agentId="research" agentName="Research" newThread={false} />
    ))
    fireEvent.pointerDown(
      screen.getByRole("button", { name: "Ditto actions for Research" }),
      { button: 0, pointerType: "mouse" }
    )
    await screen.findByRole("menuitem", { name: "Edit agent" })
    expect(screen.queryByRole("menuitem", { name: "New Thread" })).toBeNull()
  })
  it("does not offer unassigning when moving is unavailable", async () => {
    render(() => (
      <AgentRowMenu agentId="research" agentName="Research" sectionId="work" />
    ))
    fireEvent.pointerDown(
      screen.getByRole("button", { name: "Ditto actions for Research" }),
      { button: 0, pointerType: "mouse" }
    )
    await screen.findByRole("menuitem", { name: "New Thread" })
    expect(
      screen.queryByRole("menuitem", { name: "Move to unassigned" })
    ).toBeNull()
  })
  it.each(["main", "research"])(
    "starts a new thread owned by %s and closes the mobile drawer",
    async (agentId) => {
      const onNavigate = vi.fn()
      render(() => (
        <AgentRowMenu
          agentId={agentId}
          agentName="Selected Ditto"
          mainThreadId="different-main-thread"
          onNavigate={onNavigate}
        />
      ))
      fireEvent.pointerDown(
        screen.getByRole("button", {
          name: "Ditto actions for Selected Ditto",
        }),
        { button: 0, pointerType: "mouse" }
      )
      const item = await screen.findByRole("menuitem", { name: "New Thread" })
      await fireEvent.pointerDown(item, { button: 0, pointerType: "mouse" })
      await fireEvent.pointerUp(item, { button: 0, pointerType: "mouse" })
      await fireEvent.click(item)
      expect(mocks.openNewChat).toHaveBeenCalledExactlyOnceWith({
        agentId,
        agentName: "Selected Ditto",
      })
      expect(onNavigate).toHaveBeenCalledOnce()
      expect(mocks.openEditor).not.toHaveBeenCalled()
      expect(mocks.fetchSession).not.toHaveBeenCalled()
    }
  )

  it("builds the workspace and surface hooks only for a menu that opens", async () => {
    // The agent pane renders one menu per agent; hundreds of rows each
    // building active-graph queries dominated a large account's first paint.
    render(() => (
      <>
        <AgentRowMenu agentId="research" agentName="Research" />
        <AgentRowMenu agentId="ops" agentName="Ops" />
        <AgentRowMenu agentId="scratch" agentName="Scratch" />
      </>
    ))
    expect(mocks.activeGraphHooks).not.toHaveBeenCalled()
    expect(mocks.surfaceHooks).not.toHaveBeenCalled()

    fireEvent.pointerDown(
      screen.getByRole("button", { name: "Ditto actions for Ops" }),
      { button: 0, pointerType: "mouse" }
    )
    await screen.findByRole("menuitem", { name: "New Thread" })
    expect(mocks.activeGraphHooks).toHaveBeenCalledOnce()
    expect(mocks.surfaceHooks).toHaveBeenCalledOnce()
  })

  it("opens the full canonical Ditto configuration from Chats", async () => {
    mocks.fetchSession.mockResolvedValue(session)
    render(() => (
      <AgentRowMenu
        agentId="research"
        agentName="Research"
        mainThreadId="research-main"
      />
    ))

    fireEvent.pointerDown(
      screen.getByRole("button", { name: "Ditto actions for Research" }),
      { button: 0, pointerType: "mouse" }
    )
    // Select the way a real mouse does: the menu acts on pointer up and
    // closes, so no click event ever reaches the item.
    const edit = await screen.findByRole("menuitem", { name: "Edit agent" })
    fireEvent.pointerDown(edit, { button: 0, pointerType: "mouse" })
    fireEvent.pointerUp(edit, { button: 0, pointerType: "mouse" })

    await waitFor(() => expect(mocks.openEditor).toHaveBeenCalledOnce())
    expect(mocks.registerThreadMetadata).toHaveBeenCalledWith(session)
    expect(mocks.setEditingSession).toHaveBeenCalledWith(session)
    expect(mocks.fetchSession.mock.calls[0]?.[0]).toContain("research-main")
    expect(mocks.fetchSession.mock.calls[0]?.[0]).toContain("kg=graph-a")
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
    render(() => (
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
    fireEvent.pointerDown(
      screen.getByRole("button", { name: "Ditto actions for Research" }),
      { button: 0, pointerType: "mouse" }
    )
    const moveItem = await screen.findByTestId("agent-move-space-menu-item")
    fireEvent.pointerDown(moveItem, { button: 0, pointerType: "mouse" })
    fireEvent.pointerUp(moveItem, { button: 0, pointerType: "mouse" })
    await waitFor(() => expect(moveAgentTarget()?.agent).toEqual(customAgent))
    expect(moveAgentTarget()?.currentKgID).toBe("graph-a")
    closeMoveAgentModal()

    // Space Main agent must NOT show Move to another Space….
    cleanup()
    render(() => (
      <AgentRowMenu
        agent={spaceMainAgent}
        agentId="main"
        agentName="Space Main"
      />
    ))
    fireEvent.pointerDown(
      screen.getByRole("button", { name: "Ditto actions for Space Main" }),
      { button: 0, pointerType: "mouse" }
    )
    await screen.findByRole("menuitem", { name: "Edit agent" })
    expect(screen.queryByTestId("agent-move-space-menu-item")).toBeNull()

    // Read-only space must NOT show Move to another Space….
    cleanup()
    mocks.canWriteSpace = false
    render(() => (
      <AgentRowMenu
        agent={customAgent}
        agentId="research"
        agentName="Research"
      />
    ))
    fireEvent.pointerDown(
      screen.getByRole("button", { name: "Ditto actions for Research" }),
      { button: 0, pointerType: "mouse" }
    )
    await screen.findByRole("menuitem", { name: "Edit agent" })
    expect(screen.queryByTestId("agent-move-space-menu-item")).toBeNull()
    mocks.canWriteSpace = true
  })
})
