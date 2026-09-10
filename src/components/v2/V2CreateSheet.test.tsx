import { fireEvent, render, screen, waitFor } from "@solidjs/testing-library"
import { beforeEach, describe, expect, it, vi } from "vitest"
import V2CreateControl from "./V2CreateSheet"

const mocks = vi.hoisted(() => ({
  openNewChat: vi.fn(),
  openFriends: vi.fn(),
  openSettings: vi.fn(),
  showCreate: vi.fn(),
  openUploadPicker: vi.fn(),
  newAgentSheet: vi.fn(),
}))

vi.mock("@/components/v2/V2Brand", () => ({
  V2Icon: (props: { name: string }) => (
    <svg aria-hidden="true" data-v2-icon={props.name} />
  ),
}))

vi.mock("@/components/v2/V2NewAgentSheet", () => ({
  default: (props: { onClose: () => void }) => {
    mocks.newAgentSheet()
    return (
      <div data-testid="new-agent-sheet">
        <button type="button" onClick={props.onClose}>
          Close agent sheet
        </button>
      </div>
    )
  },
}))

vi.mock("@/hooks/useSurfaceCoordinator", () => ({
  useSurfaceCoordinator: () => ({
    openNewChat: mocks.openNewChat,
    openFriends: mocks.openFriends,
    openSettings: mocks.openSettings,
  }),
}))

vi.mock("@/components/v2/V2FilesDirectory", () => ({
  useV2FilesDirectory: () => ({
    hasMoreFiles: () => false,
    loadingMoreFiles: () => false,
    loadMoreFiles: () => {},
    showCreate: mocks.showCreate,
    openUploadPicker: mocks.openUploadPicker,
  }),
}))

vi.mock("@/lib/modal-accessibility", () => ({
  activateModalFocusTrap: () => () => {},
}))

vi.mock("@/lib/interactive-overlay-root", () => ({
  getInteractiveOverlayRoot: () => document.body,
}))

const openCreateSheet = () => {
  fireEvent.click(screen.getByRole("button", { name: "Create" }))
}

describe("V2CreateControl", () => {
  beforeEach(() => {
    vi.clearAllMocks()
  })

  it("offers New agent directly under New chat", () => {
    render(() => <V2CreateControl />)
    expect(
      screen.getByRole("button", { name: "Create" }).querySelector("svg")
    ).toHaveAttribute("data-v2-icon", "sidebar-create")
    openCreateSheet()

    const labels = screen
      .getAllByRole("button")
      .map((button) => button.textContent ?? "")
      .filter((text) => text.includes("New "))
    expect(labels[0]).toContain("New chat")
    expect(labels[1]).toContain("New agent")
    expect(screen.getByText("New chat").closest("button")).toContainElement(
      document.querySelector('[data-v2-icon="chat-plus"]')
    )
  })

  it("opens the New agent sheet and closes the Create sheet behind it", async () => {
    render(() => <V2CreateControl />)
    openCreateSheet()

    fireEvent.click(screen.getByText("New agent"))

    await waitFor(() =>
      expect(screen.getByTestId("new-agent-sheet")).toBeInTheDocument()
    )
    expect(mocks.newAgentSheet).toHaveBeenCalledOnce()
    // Only one sheet at a time — the menu gets out of the form's way.
    expect(screen.queryByText("What would you like to make?")).toBeNull()
    // Creating an agent is its own flow, not a shortcut into the main prompt.
    expect(mocks.openNewChat).not.toHaveBeenCalled()
  })

  it("keeps the compact trigger reachable without a visible label", () => {
    // The mobile Chats header already says "Chats", so the trigger is icon-only
    // there — but it still has to be findable by name and open the same sheet.
    render(() => <V2CreateControl variant="compact" />)

    const trigger = screen.getByRole("button", { name: "Create" })
    expect(trigger).toHaveClass("is-compact")
    expect(trigger.textContent).toBe("")
    // A plain plus: the header's "New chat" button already owns chat-plus, and
    // two identical glyphs side by side read as one duplicated action.
    expect(trigger.querySelector("svg")).toHaveAttribute("data-v2-icon", "plus")

    fireEvent.click(trigger)
    expect(screen.getByText("New agent")).toBeInTheDocument()
  })

  it("returns focus to the trigger after the agent sheet closes", async () => {
    render(() => <V2CreateControl />)
    openCreateSheet()
    fireEvent.click(screen.getByText("New agent"))

    await waitFor(() =>
      expect(screen.getByTestId("new-agent-sheet")).toBeInTheDocument()
    )
    fireEvent.click(screen.getByText("Close agent sheet"))

    await waitFor(() =>
      expect(screen.queryByTestId("new-agent-sheet")).toBeNull()
    )
    await waitFor(() =>
      expect(document.activeElement).toBe(
        screen.getByRole("button", { name: "Create" })
      )
    )
  })
})
