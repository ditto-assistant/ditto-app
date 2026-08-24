import { fireEvent, render, screen, waitFor } from "@solidjs/testing-library"
import { beforeEach, describe, expect, it, vi } from "vitest"
import V2NewAgentSheet from "./V2NewAgentSheet"

const mocks = vi.hoisted(() => ({
  createThread: vi.fn(),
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

vi.mock("@/components/v2/V2Brand", () => ({
  V2Icon: (props: { name: string }) => (
    <svg aria-hidden="true" data-v2-icon={props.name} />
  ),
}))

vi.mock("@/hooks/useThreads", () => ({
  useThreads: () => ({ createThread: mocks.createThread }),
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

vi.mock("sonner-solid", () => ({
  toast: { success: mocks.toastSuccess, error: mocks.toastError },
}))

vi.mock("@/lib/modal-accessibility", () => ({
  activateModalFocusTrap: () => () => {},
}))

vi.mock("@/lib/interactive-overlay-root", () => ({
  getInteractiveOverlayRoot: () => document.body,
}))

const typeInto = (element: HTMLElement, value: string) => {
  fireEvent.input(element, { target: { value } })
}

describe("V2NewAgentSheet", () => {
  beforeEach(() => {
    vi.clearAllMocks()
    mocks.createThread.mockResolvedValue({ id: "session-9", title: "Launch" })
  })

  it("creates a bare agent and opens it", async () => {
    render(() => <V2NewAgentSheet onClose={mocks.onClose} />)

    typeInto(screen.getByTestId("v2-new-agent-name"), "Launch war room")
    fireEvent.click(screen.getByTestId("v2-new-agent-submit"))

    await waitFor(() => expect(mocks.createThread).toHaveBeenCalledOnce())
    expect(mocks.createThread).toHaveBeenCalledWith({
      title: "Launch war room",
      thoughtTrainItems: undefined,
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
  })

  it("seeds the agent with a subject and a note", async () => {
    render(() => <V2NewAgentSheet onClose={mocks.onClose} />)

    typeInto(screen.getByTestId("v2-new-agent-name"), "Pricing")
    fireEvent.click(screen.getByRole("button", { name: "Launch planning" }))

    typeInto(screen.getByLabelText("Add a note"), "Ship date is Sept 12")
    fireEvent.click(screen.getByRole("button", { name: "Add" }))

    fireEvent.click(screen.getByTestId("v2-new-agent-submit"))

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

  it("sends no title when the name is left blank", async () => {
    render(() => <V2NewAgentSheet onClose={mocks.onClose} />)

    // Whitespace is not a name — the backend titles the session itself.
    typeInto(screen.getByTestId("v2-new-agent-name"), "   ")
    fireEvent.click(screen.getByTestId("v2-new-agent-submit"))

    await waitFor(() => expect(mocks.createThread).toHaveBeenCalledOnce())
    expect(mocks.createThread).toHaveBeenCalledWith({
      title: undefined,
      thoughtTrainItems: undefined,
    })
  })

  it("keeps the sheet open when creation fails", async () => {
    mocks.createThread.mockRejectedValue(new Error("nope"))
    render(() => <V2NewAgentSheet onClose={mocks.onClose} />)

    typeInto(screen.getByTestId("v2-new-agent-name"), "Doomed")
    fireEvent.click(screen.getByTestId("v2-new-agent-submit"))

    await waitFor(() => expect(mocks.toastError).toHaveBeenCalled())
    expect(mocks.openThread).not.toHaveBeenCalled()
    expect(mocks.onClose).not.toHaveBeenCalled()
    // The submit button has to come back, or the user is stuck.
    expect(screen.getByTestId("v2-new-agent-submit")).not.toBeDisabled()
  })

  it("does not offer a subject that is already seeded", async () => {
    render(() => <V2NewAgentSheet onClose={mocks.onClose} />)

    fireEvent.click(screen.getByRole("button", { name: "Launch planning" }))

    await waitFor(() =>
      expect(
        screen.getByRole("button", { name: "Launch planning" })
      ).toBeDisabled()
    )
    expect(
      screen.getByRole("button", { name: "Remove subject Launch planning" })
    ).toBeInTheDocument()
  })
})
