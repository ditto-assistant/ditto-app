import { createMemo, createSignal, flush, Show } from "solid-js"
/// <reference lib="dom" />
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@solidjs/testing-library"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import type { Session } from "@/api/sessions"
import type { EditingLoad } from "@/hooks/useThreads"
import { ConfirmationDialogProvider } from "@/hooks/useConfirmationDialog"

const [modalOpen, setModalOpen] = createSignal(false)
const mockSetEditingSession = vi.fn()
const mockUpdateThread = vi.fn()
let mockEditingSession: Session | null = null

vi.mock("@/hooks/useMediaQuery", () => ({
  useMediaQuery: () => () => true,
}))

vi.mock("@/hooks/useUser", () => ({
  useUser: () => ({ data: undefined, isPending: false, isError: false }),
}))

vi.mock("@/hooks/useModal", () => ({
  ModalId: { newThread: 1, newAgent: 2 },
  DEFAULT_MODAL_STATE: { zIndex: 100 },
  useModal: () => ({
    createBringToFrontHandler: () => () => {},
    createOpenHandler: () => () => setModalOpen(true),
    createCloseHandler: () => () => setModalOpen(false),
    getModalState: () =>
      modalOpen() ? { zIndex: 100, openingContext: "agent" } : undefined,
  }),
}))

vi.mock("@/hooks/useThreads", () => ({
  useThreads: () => ({
    createThread: vi.fn(),
    updateThread: mockUpdateThread,
    editingSession: () => mockEditingSession,
    setEditingSession: mockSetEditingSession,
    editingLoad: () => editingLoad(),
    activeThreadId: () => "main",
    setActiveThreadId: vi.fn(),
    sessions: () => [],
    sidebarAgents: () => [],
    registerThreadMetadata: vi.fn(),
    unregisterThreadMetadata: vi.fn(),
  }),
}))

vi.mock("@/hooks/useTopSubjects", () => ({
  useTopSubjects: () => ({
    isLoading: () => false,
    topSubjects: () => [],
    error: () => null,
  }),
}))

vi.mock("@/hooks/useUnifiedMemorySearch", () => ({
  useUnifiedMemorySearch: () => ({
    subjects: [],
    memories: [],
    externalMemories: [],
    pairDetails: {},
    isSearching: false,
    searchTerm: null,
    error: null,
    search: vi.fn(async () => {}),
    clear: vi.fn(),
  }),
}))

vi.mock("@/hooks/useAuth", () => ({
  useAuth: () => ({ user: () => ({ uid: "user-123" }) }),
}))

vi.mock("@/hooks/useActiveGraph", () => ({
  useActiveGraphKgID: () => () => "",
}))

vi.mock("@/hooks/useAgentTools", () => ({
  useRequestCompanyMCPConnectionAccess: () => ({
    isPending: false,
    mutate: vi.fn(),
  }),
  useAgentTools: () => ({
    isPending: false,
    isLoading: false,
    isSuccess: true,
    isError: false,
    data: undefined,
  }),
}))

vi.mock("@/components/threads/AgentModelField", () => ({
  AgentModelField: () => {
    if (!modelNeverLoads) return null
    const model = createMemo(() => new Promise<string>(() => {}))
    return <p>{model()}</p>
  },
}))
let modelNeverLoads = false
const [editingLoad, setEditingLoad] = createSignal<EditingLoad | null>(null)
vi.mock("@/components/agents/AgentPublishSection", () => ({
  AgentPublishSection: (props: {
    leave?: (open: () => void) => void
    onUnsavedChange?: (unsaved: "private" | "published" | null) => void
  }) => (
    <>
      <button type="button" onClick={() => props.onUnsavedChange?.("private")}>
        Edit publish text
      </button>
      <button
        type="button"
        onClick={() => props.onUnsavedChange?.("published")}
      >
        Edit published text
      </button>
      <button type="button" onClick={() => props.onUnsavedChange?.(null)}>
        Undo publish text
      </button>
      <button type="button" onClick={() => props.leave?.(openHandle)}>
        Claim a handle
      </button>
    </>
  ),
}))
const openPlans = vi.hoisted(() => vi.fn())
const openHandle = vi.hoisted(() => vi.fn())
vi.mock("@/components/agents/AgentEmailSection", () => ({
  AgentEmailSection: (props: { leave?: (open: () => void) => void }) => (
    <button type="button" onClick={() => props.leave?.(openPlans)}>
      View plans
    </button>
  ),
}))
vi.mock("@/components/agents/AgentSharingSection", () => ({
  AgentSharingSection: () => null,
}))
vi.mock("@/contexts/ComposeContext", () => ({
  useComposeContext: () => ({ focusMainInput: vi.fn() }),
}))

import { NewThreadModal } from "./NewThreadModal"

const editSession: Session = {
  id: "main",
  agentId: "main",
  threadKind: "main",
  title: "Ditto",
  type: "chat",
  status: "active",
  pinned: false,
  metadata: { description: "Helpful assistant" },
  createdAt: "2026-09-16T12:00:00Z",
  updatedAt: "2026-09-16T12:00:00Z",
}

const editChatSession: Session = {
  ...editSession,
  id: "child-chat",
  agentId: "research",
  threadKind: "normal",
  title: "Latency",
  metadata: {},
}

describe("NewThreadModal discard confirmation with real Modal and focus management (DITTO-4030)", () => {
  const originalRect = HTMLElement.prototype.getBoundingClientRect

  beforeEach(() => {
    mockSetEditingSession.mockReset()
    mockUpdateThread.mockReset()
    mockEditingSession = editSession
    modelNeverLoads = false
    setEditingLoad(null)
    setModalOpen(false)
    HTMLElement.prototype.getBoundingClientRect = function getRect() {
      const style = window.getComputedStyle(this)
      if (
        style.display === "none" ||
        this.closest("[style*='display: none']")
      ) {
        return {
          width: 0,
          height: 0,
          top: 0,
          left: 0,
          bottom: 0,
          right: 0,
          x: 0,
          y: 0,
          toJSON: () => ({}),
        }
      }
      return {
        width: 120,
        height: 40,
        top: 10,
        left: 10,
        bottom: 50,
        right: 130,
        x: 10,
        y: 10,
        toJSON: () => ({}),
      }
    }
  })

  afterEach(() => {
    setModalOpen(false)
    flush()
    cleanup()
    HTMLElement.prototype.getBoundingClientRect = originalRect
    document.getElementById("v2-top-drawer-root")?.remove()
  })

  function mountWithOpener() {
    render(() => (
      <ConfirmationDialogProvider>
        <button type="button" onClick={() => setModalOpen(true)}>
          Actions for Ditto
        </button>
        <Show when={modalOpen()}>
          <NewThreadModal />
        </Show>
      </ConfirmationDialogProvider>
    ))
    const opener = screen.getByRole("button", { name: "Actions for Ditto" })
    opener.focus()
    fireEvent.click(opener)
    flush()
    return opener
  }

  it.each([
    { form: "New agent", session: null, field: "Agent name" },
    { form: "Edit agent", session: editSession, field: "Agent name" },
    { form: "Edit chat", session: editChatSession, field: "Chat name" },
  ])(
    "starts $form in its name field (DITTO-4477)",
    async ({ form, session, field }) => {
      mockEditingSession = session
      mountWithOpener()
      await screen.findByRole("dialog", { name: form })
      const name = screen.getByRole("textbox", { name: field })
      await waitFor(() => expect(name).toHaveFocus())
    }
  )

  it("shows the form while a part of it still loads (DITTO-5379)", async () => {
    modelNeverLoads = true
    mountWithOpener()
    await screen.findByRole("dialog", { name: "Edit agent" })
    expect(screen.getByRole("textbox", { name: "Agent name" })).toBeVisible()
    expect(
      await screen.findByRole("button", { name: "View plans" })
    ).toBeVisible()
    expect(screen.getByText("Loading this agent's model…")).toBeVisible()
  })

  it("opens before the agent has loaded, without anything to edit (DITTO-5379)", async () => {
    const retry = vi.fn()
    const cancel = vi.fn()
    setEditingLoad({ failed: false, retry, cancel })
    mountWithOpener()
    await screen.findByRole("dialog", { name: "Edit agent" })
    expect(screen.getByRole("status")).toHaveTextContent("Loading…")
    expect(screen.queryByRole("textbox")).toBeNull()
    expect(screen.queryByRole("button", { name: "Save changes" })).toBeNull()

    setEditingLoad({ failed: true, retry, cancel })
    flush()
    expect(screen.getByRole("alert")).toHaveTextContent(
      "Could not load this agent’s configuration. Please try again."
    )
    fireEvent.click(screen.getByRole("button", { name: "Try again" }))
    expect(retry).toHaveBeenCalledOnce()
    const cancelButton = screen.getByRole("button", { name: "Cancel" })
    expect(cancelButton).toHaveFocus()
    const held = { key: "Enter", repeat: true, cancelable: true }
    expect(fireEvent.keyDown(cancelButton, held)).toBe(false)
    expect(
      fireEvent.keyDown(cancelButton, { ...held, isComposing: true })
    ).toBe(true)
    expect(fireEvent.keyDown(cancelButton, { ...held, repeat: false })).toBe(
      true
    )
    fireEvent.click(cancelButton)
    expect(cancel).toHaveBeenCalledOnce()

    setEditingLoad(null)
    flush()
    const name = screen.getByRole("textbox", { name: "Agent name" })
    await waitFor(() => expect(name).toHaveFocus())
  })

  it("closes immediately on Escape when clean and returns focus to opener", async () => {
    const opener = mountWithOpener()
    await screen.findByRole("dialog", { name: "Edit agent" })

    fireEvent.keyDown(window, { key: "Escape" })
    flush()

    await waitFor(() =>
      expect(screen.queryByRole("dialog", { name: "Edit agent" })).toBeNull()
    )
    expect(
      screen.queryByRole("dialog", { name: "Discard unsaved changes?" })
    ).toBeNull()
    await waitFor(() => expect(opener).toHaveFocus())
  })

  it("prompts on Escape when dirty, keeps edits and restores field focus on Keep editing, and discards on backdrop confirm", async () => {
    const opener = mountWithOpener()
    await screen.findByRole("dialog", { name: "Edit agent" })

    const description = screen.getByRole("textbox", { name: "Description" })
    description.focus()
    fireEvent.input(description, { target: { value: "escape-test" } })
    flush()

    // Escape asks for discard confirmation instead of silently discarding.
    fireEvent.keyDown(window, { key: "Escape" })
    flush()

    const keepEditing = await screen.findByRole("button", {
      name: "Keep editing",
    })
    expect(
      screen.getByRole("dialog", { name: "Discard unsaved changes?" })
    ).toBeInTheDocument()
    await waitFor(() => expect(keepEditing).toHaveFocus())

    // Keep editing preserves the draft and restores focus to the edited field.
    fireEvent.click(keepEditing)
    flush()
    await waitFor(() =>
      expect(
        screen.queryByRole("dialog", { name: "Discard unsaved changes?" })
      ).toBeNull()
    )
    await screen.findByRole("dialog", { name: "Edit agent" })
    expect(description).toHaveValue("escape-test")
    await waitFor(() => expect(description).toHaveFocus())

    // Outside backdrop click also prompts; confirming closes and returns focus.
    const backdrop = document.querySelector(".top-drawer-backdrop")
    expect(backdrop).toBeTruthy()
    fireEvent.click(backdrop!)
    flush()

    const discard = await screen.findByRole("button", {
      name: "Discard changes",
    })
    fireEvent.click(discard)
    flush()

    await waitFor(() =>
      expect(mockSetEditingSession).toHaveBeenCalledWith(null)
    )
    expect(modalOpen()).toBe(false)
    expect(screen.queryByRole("dialog", { name: "Edit agent" })).toBeNull()
    await waitFor(() => expect(opener).toHaveFocus())
  })
  it("opens the plans from a clean editor at once, and from an edited one only after the draft is given up", async () => {
    openPlans.mockReset()
    mountWithOpener()
    fireEvent.click(await screen.findByRole("button", { name: "View plans" }))
    flush()
    expect(openPlans).toHaveBeenCalledOnce()
    expect(modalOpen()).toBe(false)

    setModalOpen(true)
    flush()
    const description = await screen.findByRole("textbox", {
      name: "Description",
    })
    fireEvent.input(description, { target: { value: "unsaved" } })
    flush()
    fireEvent.click(await screen.findByRole("button", { name: "View plans" }))
    flush()
    fireEvent.click(await screen.findByRole("button", { name: "Keep editing" }))
    flush()
    await waitFor(() =>
      expect(
        screen.queryByRole("dialog", { name: "Discard unsaved changes?" })
      ).toBeNull()
    )
    expect(openPlans).toHaveBeenCalledOnce()
    expect(description).toHaveValue("unsaved")

    fireEvent.click(await screen.findByRole("button", { name: "View plans" }))
    flush()
    fireEvent.click(
      await screen.findByRole("button", { name: "Discard changes" })
    )
    await waitFor(() => expect(openPlans).toHaveBeenCalledTimes(2))
    expect(modalOpen()).toBe(false)
  })

  it("closes before opening the handle field, and asks first about publish text that isn't saved (DITTO-4931)", async () => {
    openHandle.mockReset()
    mountWithOpener()
    fireEvent.click(
      await screen.findByRole("button", { name: "Claim a handle" })
    )
    flush()
    expect(openHandle).toHaveBeenCalledOnce()
    expect(modalOpen()).toBe(false)

    setModalOpen(true)
    flush()
    fireEvent.click(
      await screen.findByRole("button", { name: "Edit publish text" })
    )
    flush()
    fireEvent.click(screen.getByRole("button", { name: "Claim a handle" }))
    flush()
    const discard = await screen.findByRole("button", {
      name: "Discard changes",
    })
    expect(openHandle).toHaveBeenCalledOnce()
    fireEvent.click(discard)
    await waitFor(() => expect(openHandle).toHaveBeenCalledTimes(2))
    expect(modalOpen()).toBe(false)
  })

  it("asks before Save changes drops publish text, and keeps it on Keep editing (DITTO-5213)", async () => {
    mountWithOpener()
    const name = await screen.findByRole("textbox", { name: "Agent name" })
    fireEvent.click(
      await screen.findByRole("button", { name: "Edit publish text" })
    )
    fireEvent.input(name, { target: { value: "Renamed" } })
    flush()
    name.focus()
    fireEvent.click(screen.getByRole("button", { name: "Save changes" }))
    const keep = await screen.findByRole("button", { name: "Keep editing" })
    const question = screen.getByRole("dialog", {
      name: "Save without your Publish changes?",
    })
    expect(question).toHaveTextContent("only when you publish the agent")
    expect(mockUpdateThread).not.toHaveBeenCalled()
    fireEvent.click(keep)
    flush()
    await waitFor(() => expect(name).toHaveFocus())
    expect(mockUpdateThread).not.toHaveBeenCalled()
    expect(modalOpen()).toBe(true)
    expect(name).toHaveValue("Renamed")

    fireEvent.click(screen.getByRole("button", { name: "Save changes" }))
    fireEvent.click(
      await screen.findByRole("button", { name: "Save without them" })
    )
    await waitFor(() => expect(modalOpen()).toBe(false))
    expect(mockUpdateThread).toHaveBeenCalledOnce()
    expect(mockUpdateThread).toHaveBeenCalledWith("main", { title: "Renamed" })
  })

  it("saves at once when there is no publish text to lose", async () => {
    mountWithOpener()
    const name = await screen.findByRole("textbox", { name: "Agent name" })
    fireEvent.click(
      await screen.findByRole("button", { name: "Edit publish text" })
    )
    fireEvent.click(screen.getByRole("button", { name: "Undo publish text" }))
    fireEvent.input(name, { target: { value: "Renamed" } })
    flush()
    fireEvent.click(screen.getByRole("button", { name: "Save changes" }))
    await waitFor(() => expect(modalOpen()).toBe(false))
    expect(mockUpdateThread).toHaveBeenCalledOnce()
  })

  it.each([
    [
      "Edit publish text",
      "What you typed under Publish is saved when you publish the agent.",
    ],
    [
      "Edit published text",
      "Changes under Publish are saved with “Save publish settings”.",
    ],
  ])("says why Save changes is off after %s", async (edit, reason) => {
    mountWithOpener()
    const name = await screen.findByRole("textbox", { name: "Agent name" })
    const save = screen.getByRole("button", { name: "Save changes" })
    expect(screen.queryByText(reason)).toBeNull()
    fireEvent.click(await screen.findByRole("button", { name: edit }))
    flush()
    expect(save).toBeDisabled()
    expect(save).toHaveAccessibleDescription(reason)
    fireEvent.input(name, { target: { value: "Renamed" } })
    flush()
    expect(save).toBeEnabled()
    expect(screen.queryByText(reason)).toBeNull()
  })
})
