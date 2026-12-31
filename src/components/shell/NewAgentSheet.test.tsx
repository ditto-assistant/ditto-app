import { flush } from "solid-js"
import { fireEvent, render, screen, waitFor } from "@solidjs/testing-library"
import { beforeEach, describe, expect, it, vi } from "vitest"
import NewAgentSheet from "./NewAgentSheet"

const mocks = vi.hoisted(() => ({
  kg: "work-kg" as string | undefined,
  createThread: vi.fn(),
  createAgent: vi.fn(),
  registerThreadMetadata: vi.fn(),
  openThread: vi.fn(),
  onClose: vi.fn(),
  search: vi.fn(),
  clear: vi.fn(),
  topSubjects: vi.fn(() => [
    { id: "subject-1", subjectText: "Launch planning" },
    { id: "subject-2", subjectText: "Pricing" },
  ]),
  track: vi.fn(),
  toastSuccess: vi.fn(),
  toastError: vi.fn(),
}))

vi.mock("@/components/shell/Brand", () => ({
  BrandIcon: (props: { name: string }) => (
    <svg aria-hidden="true" data-v2-icon={props.name} />
  ),
}))

vi.mock("@/hooks/useThreads", () => ({
  useThreads: () => ({
    createThread: mocks.createThread,
    registerThreadMetadata: mocks.registerThreadMetadata,
  }),
}))

vi.mock("@/hooks/useChatAgents", () => ({
  useCreateChatAgent: () => ({ mutate: mocks.createAgent }),
}))
vi.mock("@/hooks/useActiveGraph", () => ({
  useActiveGraphKgID: () => () => mocks.kg,
}))
vi.mock("@/hooks/useAuth", () => ({
  useAuth: () => ({ user: () => ({ uid: "user" }) }),
}))

vi.mock("@/hooks/useSurfaceCoordinator", () => ({
  useSurfaceCoordinator: () => ({ openThread: mocks.openThread }),
}))

vi.mock("@/hooks/useTopSubjects", () => ({
  useTopSubjects: () => ({
    topSubjects: mocks.topSubjects,
    isLoading: () => false,
  }),
}))

vi.mock("@/hooks/useUnifiedMemorySearch", () => ({
  useUnifiedMemorySearch: () => ({
    subjects: [],
    memories: [],
    externalMemories: [],
    pairDetails: {},
    isSearching: false,
    searchTerm: "",
    error: null,
    search: mocks.search,
    clear: mocks.clear,
  }),
}))

vi.mock("@/lib/analytics", () => ({ track: mocks.track }))

vi.mock("@/lib/toast", () => ({
  toast: { success: mocks.toastSuccess, error: mocks.toastError },
}))

vi.mock("@/lib/interactive-overlay-root", async () => ({
  ...(await vi.importActual<typeof import("@/lib/interactive-overlay-root")>(
    "@/lib/interactive-overlay-root"
  )),
  getInteractiveOverlayRoot: () => document.body,
}))

const typeInto = (element: HTMLElement, value: string) => {
  fireEvent.input(element, { target: { value } })
  flush()
}

describe("NewAgentSheet", () => {
  beforeEach(() => {
    vi.clearAllMocks()
    mocks.kg = "work-kg"
    mocks.createThread.mockResolvedValue({ id: "session-9", title: "Launch" })
    mocks.createAgent.mockResolvedValue({
      id: "agent-9",
      mainThreadId: "session-9",
      name: "Launch",
      kind: "chat",
      status: "active",
      pinned: false,
    })
  })

  it("owns Escape dismissal through its real modal focus trap", async () => {
    render(() => <NewAgentSheet onClose={mocks.onClose} />)
    await fireEvent.keyDown(screen.getByRole("dialog", { name: "New Ditto" }), {
      key: "Escape",
    })
    expect(mocks.onClose).toHaveBeenCalledOnce()
  })

  it("saves a purpose and instructions through the actual session/context fields", async () => {
    render(() => <NewAgentSheet onClose={mocks.onClose} />)
    typeInto(screen.getByTestId("v2-new-agent-name"), "Research")
    typeInto(
      screen.getByRole("textbox", { name: "Purpose" }),
      "Compare primary sources"
    )
    typeInto(
      screen.getByRole("textbox", { name: "Instructions" }),
      "Cite evidence and show uncertainty"
    )
    fireEvent.click(screen.getByTestId("v2-new-agent-submit"))
    flush()
    await waitFor(() => expect(mocks.createThread).toHaveBeenCalledOnce())
    expect(mocks.createThread).toHaveBeenCalledWith({
      title: "Research",
      metadata: { description: "Compare primary sources" },
      thoughtTrainItems: [
        {
          type: "note",
          referenceId: "ditto-instructions",
          label: "Instructions",
          content: "Cite evidence and show uncertainty",
        },
      ],
      welcome: true,
    })
    expect(mocks.createAgent).not.toHaveBeenCalled()
  })

  it("creates a bare agent and opens it", async () => {
    const onCreated = vi.fn()
    render(() => (
      <NewAgentSheet onClose={mocks.onClose} onCreated={onCreated} />
    ))

    typeInto(screen.getByTestId("v2-new-agent-name"), "Launch war room")
    fireEvent.click(screen.getByTestId("v2-new-agent-submit"))
    flush()

    await waitFor(() => expect(mocks.createAgent).toHaveBeenCalledOnce())
    expect(mocks.createAgent).toHaveBeenCalledWith({
      name: "Launch war room",
      kg: "work-kg",
      welcome: true,
    })
    // The user lands in the agent they just made, as on main.
    await waitFor(() =>
      expect(mocks.openThread).toHaveBeenCalledWith("session-9")
    )
    expect(mocks.track).toHaveBeenCalledWith("threads", {
      action: "create",
      context: "empty",
    })
    expect(mocks.onClose).toHaveBeenCalledOnce()
    expect(onCreated).toHaveBeenCalledOnce()
  })

  it("passes picked Pixel shape and color when customized", async () => {
    render(() => <NewAgentSheet onClose={mocks.onClose} />)

    typeInto(screen.getByTestId("v2-new-agent-name"), "Design helper")
    fireEvent.click(screen.getByTestId("pixel-shape-ears"))
    fireEvent.click(screen.getByTestId("pixel-color-rose"))
    flush()
    fireEvent.click(screen.getByTestId("v2-new-agent-submit"))
    flush()

    await waitFor(() => expect(mocks.createAgent).toHaveBeenCalledOnce())
    expect(mocks.createAgent).toHaveBeenCalledWith({
      name: "Design helper",
      kg: "work-kg",
      avatar: { color: "rose", shape: "ears" },
      welcome: true,
    })
  })

  it("refuses unresolved Space creation", () => {
    mocks.kg = undefined
    render(() => <NewAgentSheet onClose={mocks.onClose} />)
    fireEvent.click(screen.getByTestId("v2-new-agent-submit"))
    flush()
    expect(mocks.createAgent).not.toHaveBeenCalled()
    expect(mocks.toastError).toHaveBeenCalledWith(
      "Wait for this memory to finish loading"
    )
  })

  it("does not register or open a late result after a Space switch", async () => {
    let resolve!: (agent: unknown) => void
    mocks.createAgent.mockImplementationOnce(
      () =>
        new Promise((done) => {
          resolve = done
        })
    )
    render(() => <NewAgentSheet onClose={mocks.onClose} />)
    fireEvent.click(screen.getByTestId("v2-new-agent-submit"))
    flush()
    await waitFor(() => expect(mocks.createAgent).toHaveBeenCalledOnce())
    mocks.kg = "other-space"
    resolve({
      id: "old",
      name: "Old Space agent",
      mainThreadId: "old-main",
      kind: "chat",
      status: "active",
      pinned: false,
    })
    await waitFor(() =>
      expect(screen.getByTestId("v2-new-agent-submit")).not.toBeDisabled()
    )
    expect(mocks.registerThreadMetadata).not.toHaveBeenCalled()
    expect(mocks.openThread).not.toHaveBeenCalled()
  })

  it("seeds the agent with a subject and a note", async () => {
    render(() => <NewAgentSheet onClose={mocks.onClose} />)

    typeInto(screen.getByTestId("v2-new-agent-name"), "Pricing")
    fireEvent.click(screen.getByRole("button", { name: "Launch planning" }))
    flush()

    typeInto(screen.getByLabelText("Add a note"), "Ship date is Sept 12")
    fireEvent.click(screen.getByRole("button", { name: "Add" }))
    flush()

    fireEvent.click(screen.getByTestId("v2-new-agent-submit"))
    flush()

    await waitFor(() => expect(mocks.createThread).toHaveBeenCalledOnce())
    const payload = mocks.createThread.mock.calls[0][0]
    expect(payload.title).toBe("Pricing")
    expect(payload.thoughtTrainItems).toHaveLength(2)
    expect(payload.thoughtTrainItems[0]).toMatchObject({
      type: "subject",
      referenceId: "subject-1",
      label: "Launch planning",
    })
    expect(payload.thoughtTrainItems[1]).toMatchObject({
      type: "note",
      label: "Ship date is Sept 12",
      content: "Ship date is Sept 12",
    })
    expect(document.querySelector('[data-v2-icon="subject"]')).not.toBeNull()
    expect(mocks.track).toHaveBeenCalledWith("threads", {
      action: "create",
      context: "seeded",
    })
  })

  it.each(["Escape", "Cancel"])(
    "leaves an open note as it was on %s, with the sheet open (DITTO-5132)",
    (way) => {
      render(() => <NewAgentSheet onClose={mocks.onClose} />)
      typeInto(screen.getByLabelText("Add a note"), "Ship in Sept")
      fireEvent.click(screen.getByRole("button", { name: "Add" }))
      flush()
      const name = "Edit note Ship in Sept"
      fireEvent.click(screen.getByRole("button", { name }))
      flush()
      const field = screen.getByRole("textbox", { name })
      typeInto(field, "Something else")
      expect(screen.queryByRole("button", { name: /^Remove note/ })).toBeNull()
      if (way === "Escape") fireEvent.keyDown(field, { key: "Escape" })
      else fireEvent.click(screen.getByRole("button", { name: "Cancel edit" }))
      flush()
      expect(field).not.toBeInTheDocument()
      expect(screen.getByRole("button", { name })).toHaveFocus()
      expect(
        screen.getByRole("button", { name: "Remove note Ship in Sept" })
      ).toBeInTheDocument()
      expect(mocks.onClose).not.toHaveBeenCalled()
    }
  )

  it("edits an added note, and creates the agent with the new text (DITTO-5123)", async () => {
    render(() => <NewAgentSheet onClose={mocks.onClose} />)
    typeInto(screen.getByLabelText("Add a note"), "Ship date is Sept 21")
    fireEvent.click(screen.getByRole("button", { name: "Add" }))
    flush()
    fireEvent.click(
      screen.getByRole("button", { name: "Edit note Ship date is Sept 21" })
    )
    flush()
    let field = screen.getByRole("textbox", {
      name: "Edit note Ship date is Sept 21",
    })
    expect(field).toHaveFocus()
    typeInto(field, "Ship date is Sept 12")
    fireEvent.keyDown(field, { key: "Enter" })
    flush()
    const edit = screen.getByRole("button", {
      name: "Edit note Ship date is Sept 12",
    })
    expect(edit).toHaveFocus()

    fireEvent.click(edit)
    flush()
    field = screen.getByRole("textbox", {
      name: "Edit note Ship date is Sept 12",
    })
    typeInto(field, " ")
    fireEvent.click(screen.getByTestId("v2-new-agent-submit"))
    flush()
    expect(field).toHaveFocus()
    expect(field).toHaveAccessibleDescription(
      "Write something, or cancel to keep the note as it was."
    )
    expect(mocks.createThread).not.toHaveBeenCalled()

    typeInto(field, "Ship date is Sept 14")
    fireEvent.click(screen.getByTestId("v2-new-agent-submit"))
    flush()
    await waitFor(() => expect(mocks.createThread).toHaveBeenCalledOnce())
    expect(mocks.createThread.mock.calls[0][0].thoughtTrainItems).toEqual([
      expect.objectContaining({
        label: "Ship date is Sept 14",
        content: "Ship date is Sept 14",
      }),
    ])
  })

  it("uses a clear default agent name when the name is left blank", async () => {
    render(() => <NewAgentSheet onClose={mocks.onClose} />)

    // Whitespace is not a name — the backend titles the session itself.
    typeInto(screen.getByTestId("v2-new-agent-name"), "   ")
    fireEvent.click(screen.getByTestId("v2-new-agent-submit"))
    flush()

    await waitFor(() => expect(mocks.createAgent).toHaveBeenCalledOnce())
    expect(mocks.createAgent).toHaveBeenCalledWith({
      name: "New Ditto",
      kg: "work-kg",
      welcome: true,
    })
  })

  it("keeps the sheet open when creation fails", async () => {
    const onCreated = vi.fn()
    mocks.createAgent.mockRejectedValue(new Error("nope"))
    render(() => (
      <NewAgentSheet onClose={mocks.onClose} onCreated={onCreated} />
    ))

    typeInto(screen.getByTestId("v2-new-agent-name"), "Doomed")
    fireEvent.click(screen.getByTestId("v2-new-agent-submit"))
    flush()

    await waitFor(() => expect(mocks.toastError).toHaveBeenCalled())
    expect(mocks.openThread).not.toHaveBeenCalled()
    expect(mocks.onClose).not.toHaveBeenCalled()
    expect(onCreated).not.toHaveBeenCalled()
    // The submit button has to come back, or the user is stuck.
    expect(screen.getByTestId("v2-new-agent-submit")).not.toBeDisabled()
  })

  it("says a timed-out agent may still appear instead of that it failed", async () => {
    mocks.createThread.mockRejectedValue(
      new DOMException("signal timed out", "TimeoutError")
    )
    render(() => <NewAgentSheet onClose={mocks.onClose} />)

    typeInto(screen.getByTestId("v2-new-agent-name"), "Slowpoke")
    typeInto(screen.getByRole("textbox", { name: "Purpose" }), "Finds papers")
    fireEvent.click(screen.getByTestId("v2-new-agent-submit"))
    flush()

    await waitFor(() =>
      expect(mocks.toastError).toHaveBeenCalledWith(
        expect.stringContaining("Creating Slowpoke is taking too long"),
        expect.anything()
      )
    )
    expect(screen.getByTestId("v2-new-agent-submit")).not.toBeDisabled()
  })

  it("marks a seeded subject as selected and keeps focus on it", () => {
    render(() => <NewAgentSheet onClose={mocks.onClose} />)

    const subject = screen.getByRole("button", { name: "Launch planning" })
    subject.focus()
    fireEvent.click(subject)
    flush()
    expect(subject).toBeEnabled()
    expect(subject).toHaveAttribute("aria-pressed", "true")
    expect(document.activeElement).toBe(subject)

    const remove = screen.getByRole("button", {
      name: "Remove subject Launch planning",
    })
    remove.focus()
    fireEvent.click(remove)
    flush()
    expect(subject).toHaveAttribute("aria-pressed", "false")
    expect(document.activeElement).toBe(subject)
  })
})
