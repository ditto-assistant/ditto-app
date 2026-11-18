import { flush } from "solid-js"
import { fireEvent, render, screen, waitFor } from "@solidjs/testing-library"
import { beforeEach, describe, expect, it, vi } from "vitest"
import CreateControl from "./CreateSheet"
// Settings entry points read the onboarding stage, scoped to this account.
vi.mock("@/hooks/useAuth", () => ({
  useAuth: () => ({ user: () => ({ uid: "launcher-user" }) }),
}))

const mocks = vi.hoisted(() => ({
  openNewChat: vi.fn(),
  openFriendSearch: vi.fn(),
  openSettings: vi.fn(),
  showCreate: vi.fn(),
  openUploadPicker: vi.fn(),
  newAgentSheet: vi.fn(),
}))

vi.mock("@/components/shell/Brand", () => ({
  BrandIcon: (props: { name: string }) => (
    <svg aria-hidden="true" data-v2-icon={props.name} />
  ),
}))

vi.mock("@/components/shell/NewAgentSheet", () => ({
  default: (props: { onClose: () => void; onCreated?: () => void }) => {
    mocks.newAgentSheet()
    return (
      <div data-testid="new-agent-sheet">
        <button type="button" onClick={props.onClose}>
          Close agent sheet
        </button>
        <button type="button" onClick={props.onCreated}>
          Finish agent
        </button>
      </div>
    )
  },
}))

vi.mock("@/hooks/useSurfaceCoordinator", () => ({
  useSurfaceCoordinator: () => ({
    openNewChat: mocks.openNewChat,
    openFriendSearch: mocks.openFriendSearch,
    openSettings: mocks.openSettings,
  }),
}))

vi.mock("@/components/files/FilesDirectory", () => ({
  useFilesDirectory: () => ({
    hasMoreFiles: () => false,
    loadingMoreFiles: () => false,
    loadMoreFiles: () => {},
    showCreate: mocks.showCreate,
    openUploadPicker: mocks.openUploadPicker,
  }),
}))

vi.mock("@/lib/interactive-overlay-root", async () => ({
  ...(await vi.importActual<typeof import("@/lib/interactive-overlay-root")>(
    "@/lib/interactive-overlay-root"
  )),
  getInteractiveOverlayRoot: () => document.body,
}))

const openCreateSheet = () => {
  fireEvent.click(screen.getByRole("button", { name: "Create" }))
  flush()
}

describe("CreateControl", () => {
  beforeEach(() => {
    vi.clearAllMocks()
  })

  it("owns Escape dismissal through its real modal focus trap", async () => {
    render(() => <CreateControl />)
    openCreateSheet()
    await fireEvent.keyDown(screen.getByRole("dialog"), { key: "Escape" })
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull())
  })

  it.each(["New chat", "New file", "Invite friend", "Connection"])(
    "dismisses its enclosing drawer after choosing %s",
    (label) => {
      const onNavigate = vi.fn()
      render(() => <CreateControl onNavigate={onNavigate} />)
      openCreateSheet()
      fireEvent.click(screen.getByText(label))
      flush()
      expect(onNavigate).toHaveBeenCalledOnce()
    }
  )

  it("keeps the enclosing drawer until an agent is actually created", () => {
    const onNavigate = vi.fn()
    render(() => <CreateControl onNavigate={onNavigate} />)
    openCreateSheet()
    fireEvent.click(screen.getByText("New Ditto"))
    flush()
    expect(onNavigate).not.toHaveBeenCalled()
    fireEvent.click(screen.getByText("Close agent sheet"))
    flush()
    expect(onNavigate).not.toHaveBeenCalled()
    openCreateSheet()
    fireEvent.click(screen.getByText("New Ditto"))
    flush()
    fireEvent.click(screen.getByText("Finish agent"))
    flush()
    expect(onNavigate).toHaveBeenCalledOnce()
  })

  it("opens Add friend search directly from Invite friend", async () => {
    render(() => <CreateControl />)
    openCreateSheet()
    fireEvent.click(screen.getByText("Invite friend"))
    flush()
    expect(mocks.openFriendSearch).toHaveBeenCalledOnce()
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull())
  })

  it("offers New Ditto directly under New chat", () => {
    render(() => <CreateControl />)
    expect(
      screen.getByRole("button", { name: "Create" }).querySelector("svg")
    ).toHaveAttribute("data-v2-icon", "sidebar-create")
    openCreateSheet()

    const labels = screen
      .getAllByRole("button")
      .map((button) => button.textContent ?? "")
      .filter((text) => text.includes("New "))
    expect(labels[0]).toContain("New chat")
    expect(labels[1]).toContain("New Ditto")
    expect(screen.getByText("New chat").closest("button")).toContainElement(
      document.querySelector('[data-v2-icon="chat-plus"]')
    )
  })

  it("opens the New Ditto sheet and closes the Create sheet behind it", async () => {
    render(() => <CreateControl />)
    openCreateSheet()

    fireEvent.click(screen.getByText("New Ditto"))
    flush()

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
    // The drawer toolbar and footer use the same decorated Create glyph and
    // action sheet, while the toolbar remains a compact icon-only control.
    render(() => <CreateControl variant="compact" />)

    const trigger = screen.getByRole("button", { name: "Create" })
    expect(trigger).toHaveClass("is-compact")
    expect(trigger.textContent).toBe("")
    expect(trigger.querySelector("svg")).toHaveAttribute(
      "data-v2-icon",
      "sidebar-create"
    )

    fireEvent.click(trigger)
    flush()
    expect(screen.getByText("New Ditto")).toBeInTheDocument()
    for (const label of [
      "New chat",
      "New file",
      "Upload",
      "Invite friend",
      "Connection",
    ]) {
      expect(screen.getByText(label)).toBeInTheDocument()
    }
  })

  it("returns focus to the trigger after the agent sheet closes", async () => {
    render(() => <CreateControl />)
    openCreateSheet()
    fireEvent.click(screen.getByText("New Ditto"))
    flush()

    await waitFor(() =>
      expect(screen.getByTestId("new-agent-sheet")).toBeInTheDocument()
    )
    fireEvent.click(screen.getByText("Close agent sheet"))
    flush()

    await waitFor(() =>
      expect(screen.queryByTestId("new-agent-sheet")).toBeNull()
    )
    await waitFor(() =>
      expect(document.activeElement).toBe(
        screen.getByRole("button", { name: "Create" })
      )
    )
  })

  it("offers no Connection or New agent during conversational onboarding", async () => {
    const { setConversationalOnboarding } =
      await import("@/components/onboarding/conversationalOnboardingState")
    setConversationalOnboarding({ uid: "launcher-user", stage: "connect" })
    flush()
    try {
      render(() => <CreateControl />)
      await fireEvent.click(screen.getByRole("button", { name: "Create" }))
      flush()
      await screen.findByRole("dialog")
      // Connection opens Settings › Apps; setup's agents come from its team
      // card (DITTO-2778, DITTO-2785).
      expect(screen.queryByRole("button", { name: /Connection/ })).toBeNull()
      // The agent action's label is "New Ditto".
      expect(screen.queryByRole("button", { name: /New Ditto/ })).toBeNull()
      expect(
        screen.getByRole("button", { name: /New chat/ })
      ).toBeInTheDocument()
    } finally {
      setConversationalOnboarding(null)
      flush()
    }
  })
})
