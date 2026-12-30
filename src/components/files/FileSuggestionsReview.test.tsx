/// <reference lib="dom" />
import { fireEvent, render, screen, waitFor } from "@solidjs/testing-library"
import { afterEach, describe, expect, it, vi } from "vitest"
import type { FolderMergeSuggestion } from "@/api/folderSuggestions"
import { FileSuggestionsReview } from "./FileSuggestionsReview"

const mocks = vi.hoisted(() => ({
  list: vi.fn(),
  accept: vi.fn(),
  dismiss: vi.fn(),
}))

vi.mock("@/api/folderSuggestions", () => ({
  listFolderMergeSuggestions: mocks.list,
  acceptFolderMergeSuggestion: mocks.accept,
  dismissFolderMergeSuggestion: mocks.dismiss,
}))

const suggestion: FolderMergeSuggestion = {
  id: "suggestion-1",
  kgId: "graph-b",
  kind: "folder_merge",
  suggestedName: "Launch research",
  rationale: "These folders contain research for the same launch.",
  confidence: 0.93,
  status: "pending",
  createdAt: "2026-09-17T12:00:00Z",
  members: [
    {
      folderPath: "Research/Launch",
      filePath: "",
      agentId: "main",
      fileCount: 3,
    },
    {
      folderPath: "Launch notes",
      filePath: "",
      agentId: "agent-2",
      fileCount: 2,
    },
  ],
}

function renderReview(
  options: {
    onDone?: () => void
    canWrite?: boolean
    accessState?: "pending" | "available" | "unavailable" | "unknown"
  } = {}
) {
  return render(() => (
    <FileSuggestionsReview
      kgID="graph-b"
      workspaceName="Project memory"
      canWrite={options.canWrite ?? true}
      accessState={options.accessState ?? "available"}
      onDone={options.onDone ?? vi.fn()}
    />
  ))
}

describe("V2 file organization review", () => {
  afterEach(() => {
    vi.clearAllMocks()
  })

  it("ignores held Enter and closes on a fresh press", async () => {
    mocks.list.mockResolvedValue([suggestion])
    const onDone = vi.fn()
    renderReview({ onDone })
    const close = await screen.findByRole("button", { name: "Close review" })
    close.focus()
    const enter = async (repeat: boolean) => {
      if (fireEvent.keyDown(close, { key: "Enter", repeat }))
        await fireEvent.click(close, { detail: 0 })
    }

    await enter(true)
    expect(onDone).not.toHaveBeenCalled()
    await fireEvent.keyUp(close, { key: "Enter" })
    await enter(false)
    expect(onDone).toHaveBeenCalledTimes(1)
  })

  it("shows affected folders and waits for explicit approval", async () => {
    mocks.list.mockResolvedValue([suggestion])
    mocks.accept.mockResolvedValue({ suggestion, renamedFiles: 5 })

    renderReview()

    expect(mocks.accept).not.toHaveBeenCalled()
    expect(await screen.findByText("Research/Launch")).toBeInTheDocument()
    expect(screen.getByText("Launch notes")).toBeInTheDocument()
    expect(screen.getByText("Launch research")).toBeInTheDocument()

    await fireEvent.click(screen.getByRole("button", { name: "Merge 5 files" }))

    await waitFor(() =>
      expect(mocks.accept).toHaveBeenCalledWith("suggestion-1", "graph-b")
    )
    expect(mocks.dismiss).not.toHaveBeenCalled()
    expect(
      await screen.findByText("All suggestions reviewed")
    ).toBeInTheDocument()
    expect(screen.getByText(/Approved changes are saved/i)).toBeInTheDocument()
  })

  it("dismisses without applying the proposed merge", async () => {
    mocks.list.mockResolvedValue([suggestion])
    mocks.dismiss.mockResolvedValue({ ...suggestion, status: "dismissed" })

    renderReview()
    await screen.findByText("Research/Launch")
    await fireEvent.click(
      screen.getByRole("button", { name: "Keep as they are" })
    )

    await waitFor(() =>
      expect(mocks.dismiss).toHaveBeenCalledWith("suggestion-1", "graph-b")
    )
    expect(mocks.accept).not.toHaveBeenCalled()
  })

  it("keeps review visible but disables decisions for a viewer", async () => {
    mocks.list.mockResolvedValue([suggestion])

    renderReview({ canWrite: false })

    expect(await screen.findByText("Research/Launch")).toBeInTheDocument()
    expect(screen.getByText(/only an editor or owner/i)).toBeInTheDocument()
    expect(screen.getByRole("button", { name: "Merge 5 files" })).toBeDisabled()
    expect(
      screen.getByRole("button", { name: "Keep as they are" })
    ).toBeDisabled()
  })

  it("explains a stale notification when no suggestions remain", async () => {
    mocks.list.mockResolvedValue([])

    renderReview()

    expect(
      await screen.findByText("Nothing is waiting for review")
    ).toBeInTheDocument()
    expect(screen.getByText(/already approved, dismissed/i)).toBeInTheDocument()
  })

  it("shows an explicit loading state while the batch is resolving", () => {
    mocks.list.mockReturnValue(new Promise(() => {}))

    renderReview()

    expect(screen.getByText("Loading suggestions…")).toBeInTheDocument()
    expect(mocks.accept).not.toHaveBeenCalled()
  })

  it("keeps files unchanged and offers retry when loading fails", async () => {
    mocks.list.mockRejectedValue(new Error("offline"))

    renderReview()

    expect(
      await screen.findByText("Suggestions couldn’t be loaded")
    ).toBeInTheDocument()
    expect(screen.getByText(/files are unchanged/i)).toBeInTheDocument()
    expect(
      screen.getByRole("button", { name: "Try again" })
    ).toBeInTheDocument()
  })

  it("explains revoked graph access without fetching or mutating", () => {
    renderReview({ accessState: "unavailable" })

    expect(
      screen.getByText("This memory is no longer available")
    ).toBeInTheDocument()
    expect(mocks.list).not.toHaveBeenCalled()
    expect(mocks.accept).not.toHaveBeenCalled()
    expect(mocks.dismiss).not.toHaveBeenCalled()
  })

  it("waits for the directory before deciding access", () => {
    renderReview({ accessState: "pending" })

    expect(screen.getByText("Checking memory access…")).toBeInTheDocument()
    expect(mocks.list).not.toHaveBeenCalled()
  })

  it("loads suggestions when directory access is temporarily unknown", async () => {
    mocks.list.mockResolvedValue([suggestion])

    renderReview({ accessState: "unknown", canWrite: false })

    expect(await screen.findByText("Research/Launch")).toBeInTheDocument()
    expect(
      screen.getByText(/couldn’t confirm your edit access/i)
    ).toBeInTheDocument()
  })
})
