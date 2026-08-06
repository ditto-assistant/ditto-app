/// <reference lib="dom" />
import { QueryClient, QueryClientProvider } from "@tanstack/solid-query"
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

// useSelectedKgWritable (via ArchivedTabContent) reads the solid-query client
// and the auth user directly so it can resolve graph access without suspending.
vi.mock("@/hooks/useAuth", () => ({
  useAuth: () => ({ user: () => ({ uid: "test-uid" }) }),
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
    isFetching: false,
    isLoading: false,
  }),
}))

vi.mock("sonner-solid", () => ({
  toast: {
    success: vi.fn(),
    error: vi.fn(),
  },
}))

const renderArchivedTab = () => {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  })
  return render(() => (
    <QueryClientProvider client={queryClient}>
      <ArchivedTabContent />
    </QueryClientProvider>
  ))
}

describe("ArchivedTabContent", () => {
  beforeEach(() => {
    vi.clearAllMocks()
    mocks.updateThread.mockResolvedValue(undefined)
    mocks.deleteThread.mockResolvedValue(undefined)
    mocks.state.archivedItems = []
  })

  it("renders empty state when no archived agents exist", () => {
    renderArchivedTab()

    expect(screen.getByText("Archived agents")).toBeInTheDocument()
    expect(screen.getByText("No archived agents")).toBeInTheDocument()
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

    renderArchivedTab()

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

    renderArchivedTab()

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

    renderArchivedTab()

    fireEvent.click(screen.getByLabelText("Delete Work forever"))

    await waitFor(() =>
      expect(mocks.deleteThread).toHaveBeenCalledWith("agent-1")
    )
  })
})
