import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@solidjs/testing-library"
import { afterEach, describe, expect, it, vi } from "vitest"
import { SessionSchema } from "@/api/sessions"

const mocks = vi.hoisted(() => ({
  fetchSession: vi.fn(),
  registerThreadMetadata: vi.fn(),
  setEditingSession: vi.fn(),
  openEditor: vi.fn(),
  openNewChat: vi.fn(),
}))

vi.mock("@/hooks/useAuth", () => ({
  useAuth: () => ({ user: () => ({ uid: "person-a" }) }),
}))
vi.mock("@/hooks/useActiveGraph", () => ({
  useActiveGraphKgID: () => () => "graph-a",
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
  useSurfaceCoordinator: () => ({ openNewChat: mocks.openNewChat }),
}))
vi.mock("@/lib/fetchDittoAPI", () => ({
  fetchDittoAPIOrThrow: (...args: unknown[]) => mocks.fetchSession(...args),
}))
vi.mock("@/lib/toast", () => ({
  toast: { error: vi.fn() },
}))
vi.mock("./V2AgentLocationDialog", () => ({
  default: (props: { agentName: string; onClose: () => void }) => (
    <button onClick={props.onClose}>Location for {props.agentName}</button>
  ),
}))
vi.mock("./V2ExternalSaveDestinationsDialog", () => ({
  default: (props: { agentId?: string; onClose: () => void }) => (
    <button onClick={props.onClose}>Destinations for {props.agentId}</button>
  ),
}))

import V2AgentRowMenu from "./V2AgentRowMenu"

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

describe("V2AgentRowMenu", () => {
  it("opens save destinations for the exact agent without creating or navigating", async () => {
    const onNavigate = vi.fn()
    render(() => (
      <V2AgentRowMenu agentId="ops" agentName="Ops" onNavigate={onNavigate} />
    ))
    fireEvent.keyDown(
      screen.getByRole("button", { name: "Agent actions for Ops" }),
      { key: "ArrowDown" }
    )
    const item = await screen.findByRole("menuitem", {
      name: "Save destinations…",
    })
    fireEvent.keyDown(item, { key: "Enter" })
    expect(
      await screen.findByRole("button", { name: "Destinations for ops" })
    ).toBeTruthy()
    expect(mocks.fetchSession).not.toHaveBeenCalled()
    expect(mocks.openNewChat).not.toHaveBeenCalled()
    expect(onNavigate).not.toHaveBeenCalled()
  })
  it("opens location discovery without navigating, editing or creating a chat", async () => {
    const onNavigate = vi.fn()
    render(() => (
      <V2AgentRowMenu agentId="ops" agentName="Ops" onNavigate={onNavigate} />
    ))
    fireEvent.pointerDown(
      screen.getByRole("button", { name: "Agent actions for Ops" }),
      { button: 0, pointerType: "mouse" }
    )
    const item = await screen.findByRole("menuitem", {
      name: "Space & location…",
    })
    await fireEvent.pointerDown(item, { button: 0, pointerType: "mouse" })
    await fireEvent.pointerUp(item, { button: 0, pointerType: "mouse" })
    await fireEvent.click(item)
    expect(
      await screen.findByRole("button", { name: "Location for Ops" })
    ).toBeTruthy()
    expect(mocks.fetchSession).not.toHaveBeenCalled()
    expect(mocks.openEditor).not.toHaveBeenCalled()
    expect(mocks.openNewChat).not.toHaveBeenCalled()
    expect(onNavigate).not.toHaveBeenCalled()
  })

  it.each(["main", "research"])(
    "starts a new thread owned by %s and closes the mobile drawer",
    async (agentId) => {
      const onNavigate = vi.fn()
      render(() => (
        <V2AgentRowMenu
          agentId={agentId}
          agentName="Selected Ditto"
          mainThreadId="different-main-thread"
          onNavigate={onNavigate}
        />
      ))
      fireEvent.pointerDown(
        screen.getByRole("button", {
          name: "Agent actions for Selected Ditto",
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

  it("opens the full canonical Ditto configuration from Chats", async () => {
    mocks.fetchSession.mockResolvedValue(session)
    render(() => (
      <V2AgentRowMenu
        agentId="research"
        agentName="Research"
        mainThreadId="research-main"
      />
    ))

    fireEvent.pointerDown(
      screen.getByRole("button", { name: "Agent actions for Research" }),
      { button: 0, pointerType: "mouse" }
    )
    fireEvent.click(await screen.findByRole("menuitem", { name: "Configure" }))

    await waitFor(() => expect(mocks.openEditor).toHaveBeenCalledOnce())
    expect(mocks.registerThreadMetadata).toHaveBeenCalledWith(session)
    expect(mocks.setEditingSession).toHaveBeenCalledWith(session)
    expect(mocks.fetchSession.mock.calls[0]?.[0]).toContain("research-main")
    expect(mocks.fetchSession.mock.calls[0]?.[0]).toContain("kg=graph-a")
  })
})
