/// <reference lib="dom" />
import { fireEvent, render, screen, waitFor } from "@solidjs/testing-library"
import type { JSX } from "solid-js"
import { beforeEach, describe, expect, it, vi } from "vitest"
import ArchivedTabContent from "./ArchivedTabContent"

const mocks = vi.hoisted(() => ({
  track: vi.fn(),
  updateThread: vi.fn(),
  deleteThread: vi.fn(),
  showConfirmationDialog: vi.fn(),
  state: {
    archivedItems: [] as Array<{
      id: string
      title: string
      type: "chat" | "external"
      status: string
      pinned: boolean
      metadata: null
      createdAt: string
      updatedAt: string
    }>,
    isFetching: false,
    isLoading: false,
    isPending: false,
    isError: false,
  },
}))

vi.mock("lucide-solid", () => {
  const Icon = (props: JSX.SvgSVGAttributes<SVGSVGElement>) => (
    <svg {...props} />
  )
  return {
    ArchiveRestore: Icon,
    LoaderCircle: Icon,
    Search: Icon,
    Trash2: Icon,
  }
})

vi.mock("@/hooks/useThreads", () => ({
  useThreads: () => ({
    updateThread: mocks.updateThread,
    deleteThread: mocks.deleteThread,
  }),
}))

vi.mock("@/hooks/useAccessibleKnowledgeGraphs", () => ({
  // These tests exercise writable-main archive actions. Query access-state
  // behavior is covered by useAccessibleKnowledgeGraphs.test.ts.
  useSelectedKgWritable: () => () => true,
}))

vi.mock("@/hooks/useActiveGraph", () => ({
  useActiveGraphKgID: () => () => "",
}))

vi.mock("@/hooks/useConfirmationDialog", () => ({
  useConfirmationDialog: () => ({
    showConfirmationDialog: mocks.showConfirmationDialog,
  }),
}))

vi.mock("@/lib/analytics", () => ({
  track: mocks.track,
}))

vi.mock("@/lib/useDittoQuery", () => ({
  useDittoQuery: () => ({
    data: { items: mocks.state.archivedItems, nextCursor: "" },
    isFetching: mocks.state.isFetching,
    isLoading: mocks.state.isLoading,
    isPending: mocks.state.isPending,
    isError: mocks.state.isError,
    refetch: vi.fn(),
  }),
}))

vi.mock("sonner-solid", () => ({
  toast: {
    success: vi.fn(),
    error: vi.fn(),
  },
}))

describe("ArchivedTabContent", () => {
  beforeEach(() => {
    vi.clearAllMocks()
    mocks.updateThread.mockResolvedValue(undefined)
    mocks.deleteThread.mockResolvedValue(undefined)
    mocks.state.archivedItems = []
    mocks.state.isFetching = false
    mocks.state.isLoading = false
    mocks.state.isPending = false
    mocks.state.isError = false
  })

  it("keeps search available alongside the instructional empty state", () => {
    render(() => <ArchivedTabContent />)

    expect(screen.getByText("Archived agents")).toBeInTheDocument()
    expect(screen.getByText("No archived agents")).toBeInTheDocument()
    expect(
      screen.getByText(
        "Agents you archive will appear here. You can restore or permanently delete them."
      )
    ).toBeInTheDocument()
    expect(screen.getByLabelText("Search archived agents")).toBeInTheDocument()
    expect(
      screen
        .getByLabelText("Search archived agents")
        .parentElement?.querySelector("svg")
    ).toHaveClass("left-6")
  })

  it("does not announce an empty archive while archived agents are loading", () => {
    mocks.state.isLoading = true
    mocks.state.isPending = true

    render(() => <ArchivedTabContent />)

    expect(screen.getByText("Loading archived agents")).toBeInTheDocument()
    expect(screen.queryByText("No archived agents")).not.toBeInTheDocument()
    expect(screen.getByLabelText("Search archived agents")).toBeInTheDocument()
  })

  it("searches archived agents and restores a selected agent", async () => {
    mocks.state.archivedItems = [
      {
        id: "agent-1",
        title: "Work",
        type: "chat",
        status: "archived",
        pinned: false,
        metadata: null,
        createdAt: "2026-05-12T12:00:00.000Z",
        updatedAt: "2026-05-12T12:00:00.000Z",
      },
      {
        id: "agent-2",
        title: "Personal",
        type: "chat",
        status: "archived",
        pinned: false,
        metadata: null,
        createdAt: "2026-05-13T12:00:00.000Z",
        updatedAt: "2026-05-13T12:00:00.000Z",
      },
    ]

    render(() => <ArchivedTabContent />)

    fireEvent.input(screen.getByLabelText("Search archived agents"), {
      target: { value: "work" },
    })

    expect(screen.getByText("Work")).toBeInTheDocument()
    expect(screen.queryByText("Personal")).not.toBeInTheDocument()

    fireEvent.click(screen.getByLabelText("Unarchive Work"))

    await waitFor(() =>
      expect(mocks.updateThread).toHaveBeenCalledWith("agent-1", {
        status: "active",
      })
    )
  })

  it("shows a confirmation dialog before deleting an agent forever", () => {
    mocks.state.archivedItems = [
      {
        id: "agent-1",
        title: "Work",
        type: "chat",
        status: "archived",
        pinned: false,
        metadata: null,
        createdAt: "2026-05-12T12:00:00.000Z",
        updatedAt: "2026-05-12T12:00:00.000Z",
      },
    ]

    render(() => <ArchivedTabContent />)

    fireEvent.click(screen.getByLabelText("Delete Work forever"))

    expect(mocks.showConfirmationDialog).toHaveBeenCalledWith(
      expect.objectContaining({
        title: "Delete forever?",
        content: expect.stringContaining("This can't be undone"),
        confirmLabel: "Delete forever",
        cancelLabel: "Cancel",
        variant: "destructive",
      })
    )
  })

  it("permanently deletes the agent when the confirmation is confirmed", async () => {
    mocks.state.archivedItems = [
      {
        id: "agent-1",
        title: "Work",
        type: "chat",
        status: "archived",
        pinned: false,
        metadata: null,
        createdAt: "2026-05-12T12:00:00.000Z",
        updatedAt: "2026-05-12T12:00:00.000Z",
      },
    ]

    mocks.showConfirmationDialog.mockImplementation(({ onConfirm }) => {
      onConfirm()
    })

    render(() => <ArchivedTabContent />)

    fireEvent.click(screen.getByLabelText("Delete Work forever"))

    await waitFor(() =>
      expect(mocks.deleteThread).toHaveBeenCalledWith("agent-1")
    )
  })
})
