import { flush } from "solid-js"
/// <reference lib="dom" />
import { fireEvent, render, screen, waitFor } from "@solidjs/testing-library"
import { createSignal, createStore } from "solid-js"
import { beforeEach, describe, expect, it, vi } from "vitest"
import { toast } from "@/lib/toast"
import { DittoBackendError } from "@/types/errors"
import ArchivedTabContent from "./ArchivedTabContent"
import type { JSX } from "@solidjs/web"

const mocks = vi.hoisted(() => ({
  track: vi.fn(),
  updateThread: vi.fn(),
  deleteThread: vi.fn(),
  toastError: vi.fn(),
  showConfirmationDialog: vi.fn(),
  state: {
    revision: (() => 0) as () => number,
    userID: "user-a" as string | undefined,
    graph: {
      alias: "main",
      kgID: "",
      status: "main" as "main" | "resolved" | "loading" | "missing",
      ready: true,
    },
    query: {
      data: undefined as
        | {
            items: Array<{
              id: string
              title: string
              type: "chat" | "external"
              status: string
              pinned: boolean
              metadata: null
              createdAt: string
              updatedAt: string
            }>
            nextCursor: string
          }
        | undefined,
      isSuccess: true,
      isPending: false,

      isRefetchError: false,
      isLoading: false,
      isFetching: false,
      isError: false,
      error: undefined as unknown,
    },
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
    isSuccess: true,
    isRefetchError: false,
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
  archivedSessionsBaseKey: (kgID: string | undefined) => [
    "sessions",
    "archived",
    kgID,
  ],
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
  useActiveGraphState: () => () => {
    mocks.state.revision()
    return mocks.state.graph
  },
}))

vi.mock("@/hooks/useAuth", () => ({
  useAuth: () => ({
    user: () => {
      mocks.state.revision()
      return mocks.state.userID ? { uid: mocks.state.userID } : undefined
    },
  }),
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
    get data() {
      mocks.state.revision()
      return mocks.state.query.data
        ? { ...mocks.state.query.data, items: mocks.state.archivedItems }
        : undefined
    },
    get isSuccess() {
      return mocks.state.query.isSuccess
    },
    get isPending() {
      return mocks.state.query.isPending
    },
    get isLoading() {
      return mocks.state.query.isLoading
    },
    get isFetching() {
      return mocks.state.query.isFetching
    },
    get isError() {
      return mocks.state.query.isError
    },
    get error() {
      mocks.state.revision()
      return mocks.state.query.error
    },
    refetch: vi.fn(),
  }),
}))

vi.mock("@/lib/toast", () => ({
  toast: {
    success: vi.fn(),
    error: mocks.toastError,
  },
}))

describe("ArchivedTabContent", () => {
  beforeEach(() => {
    vi.clearAllMocks()
    mocks.updateThread.mockResolvedValue(undefined)
    mocks.deleteThread.mockResolvedValue(undefined)
    mocks.state.archivedItems = []
    const [revision, setRevision] = createSignal(0)
    mocks.state.revision = revision
    ;(mocks.state as typeof mocks.state & { refresh?: () => void }).refresh =
      () => setRevision((value) => value + 1)
    mocks.state.userID = "user-a"
    Object.assign(mocks.state.graph, {
      alias: "main",
      kgID: "",
      status: "main",
      ready: true,
    })
    Object.assign(mocks.state.query, {
      data: { items: mocks.state.archivedItems, nextCursor: "" },
      isSuccess: true,
      isPending: false,

      isRefetchError: false,
      isLoading: false,
      isFetching: false,
      isError: false,
      error: undefined,
    })
  })

  it("never offers the legacy Instruction keeper for unarchiving, but keeps other archived agents", async () => {
    const row = (id: string, title: string) => ({
      id,
      title,
      type: "chat" as const,
      status: "archived",
      pinned: false,
      metadata: null,
      createdAt: "2026-05-12T12:00:00.000Z",
      updatedAt: "2026-05-12T12:00:00.000Z",
    })
    // An older backend still returns the keeper's archived thread.
    mocks.state.archivedItems = [
      row("ditto-instruction-sync", "Instruction keeper"),
      row("agent-1", "Archive Audit"),
      // A person's own agent with a similar name is untouched.
      row("my-keeper", "Instruction keeper notes"),
    ]
    mocks.state.query.data = {
      items: mocks.state.archivedItems,
      nextCursor: "",
    }
    render(() => <ArchivedTabContent />)
    expect(await screen.findByText("Archive Audit")).toBeInTheDocument()
    expect(screen.getByText("Instruction keeper notes")).toBeInTheDocument()
    expect(screen.queryByText("Instruction keeper")).not.toBeInTheDocument()
  })

  it("retains keyed rows during same-scope pending and clears authoritative access loss", async () => {
    mocks.state.archivedItems = [
      {
        id: "agent-1",
        title: "Archive Audit",
        type: "chat",
        status: "archived",
        pinned: false,
        metadata: null,
        createdAt: "2026-05-12T12:00:00.000Z",
        updatedAt: "2026-05-12T12:00:00.000Z",
      },
    ]
    const { refresh } = mocks.state as typeof mocks.state & {
      refresh: () => void
    }
    render(() => <ArchivedTabContent />)
    const original = screen.getByText("Archive Audit")

    Object.assign(mocks.state.query, {
      isSuccess: false,
      isPending: true,
      isLoading: true,
      isFetching: true,
      data: undefined,
    })
    refresh()
    await waitFor(() =>
      expect(screen.getByText("Archive Audit")).toBe(original)
    )

    mocks.state.archivedItems = [
      { ...mocks.state.archivedItems[0]!, title: "Archive Audit renamed" },
    ]
    Object.assign(mocks.state.query, {
      isSuccess: true,
      isPending: false,

      isRefetchError: false,
      isLoading: false,
      isFetching: false,
      data: { items: mocks.state.archivedItems, nextCursor: "" },
    })
    refresh()
    await waitFor(() =>
      expect(screen.getByText("Archive Audit renamed")).toBe(original)
    )

    mocks.state.archivedItems = []
    refresh()
    await waitFor(() =>
      expect(
        screen.queryByText("Archive Audit renamed")
      ).not.toBeInTheDocument()
    )

    mocks.state.archivedItems = [
      { ...mocks.state.query.data!.items[0]!, title: "Revoked Archive" },
    ]
    refresh()
    await screen.findByText("Revoked Archive")

    Object.assign(mocks.state.query, {
      isSuccess: false,
      isError: true,
      error: new Error("HTTP 403 Forbidden"),
    })
    refresh()
    await waitFor(() =>
      expect(screen.queryByText("Revoked Archive")).not.toBeInTheDocument()
    )
  })

  it("adopts in-place query store updates without replacing keyed rows", async () => {
    const [data, setData] = createStore({
      items: [
        {
          id: "stored-archive",
          title: "Stored Archive",
          type: "chat" as const,
          status: "archived",
          pinned: false,
          metadata: null,
          createdAt: "2026-06-01T10:00:00Z",
          updatedAt: "2026-06-01T10:00:00Z",
        },
      ],
      nextCursor: "",
    })
    mocks.state.query.data = data
    mocks.state.archivedItems = data.items
    render(() => <ArchivedTabContent />)
    const original = await screen.findByText("Stored Archive")

    setData((draft) => {
      draft.items[0]!.title = "Updated Archive"
    })
    flush()
    await waitFor(() =>
      expect(screen.getByText("Updated Archive")).toBe(original)
    )

    setData((draft) => {
      draft.items.length = 0
    })
    flush()
    await waitFor(() =>
      expect(screen.queryByText("Updated Archive")).not.toBeInTheDocument()
    )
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
    Object.assign(mocks.state.query, {
      isSuccess: false,
      isPending: true,
      isLoading: true,
      isFetching: true,
      data: undefined,
    })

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
    flush()
    flush()

    expect(screen.getByText("Work")).toBeInTheDocument()
    expect(screen.queryByText("Personal")).not.toBeInTheDocument()

    fireEvent.click(screen.getByLabelText("Unarchive Work"))
    flush()
    flush()

    await waitFor(() =>
      expect(mocks.updateThread).toHaveBeenCalledWith("agent-1", {
        status: "active",
      })
    )
  })

  async function openDeleteAction(keyboard = false) {
    expect(screen.queryByLabelText("Delete Work forever")).toBeNull()
    const trigger = screen.getByRole("button", {
      name: "More actions for Work",
    })
    await fireEvent.pointerDown(trigger, { button: 0, pointerType: "mouse" })
    await fireEvent.click(trigger)
    const item = await screen.findByRole("menuitem", {
      name: "Delete Work forever",
    })
    if (keyboard) {
      item.focus()
      await fireEvent.keyDown(item, { key: "Enter" })
      return
    }
    await fireEvent.pointerDown(item, { button: 0, pointerType: "mouse" })
    await fireEvent.pointerUp(item, { button: 0, pointerType: "mouse" })
  }

  it("shows a confirmation dialog before deleting an agent forever", async () => {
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

    await openDeleteAction(true)
    flush()
    flush()

    expect(mocks.showConfirmationDialog).toHaveBeenCalledWith(
      expect.objectContaining({
        title: "Delete “Work” forever?",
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

    await openDeleteAction()
    flush()
    flush()

    await waitFor(() =>
      expect(mocks.deleteThread).toHaveBeenCalledWith("agent-1")
    )
  })

  it.each([
    [
      new TypeError("Failed to fetch"),
      "Couldn't delete the agent. Check your connection and try again.",
    ],
    [
      new Error("Failed to delete thread"),
      "Couldn't delete the agent. Try again.",
    ],
  ])("says what to do when a delete fails: %s", async (error, message) => {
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
    mocks.deleteThread.mockRejectedValueOnce(error)
    mocks.showConfirmationDialog.mockImplementation(({ onConfirm }) => {
      onConfirm()
    })
    render(() => <ArchivedTabContent />)
    await openDeleteAction()
    await waitFor(() => expect(mocks.toastError).toHaveBeenCalledWith(message))
  })

  describe("keyboard focus once a row is gone (DITTO-4307)", () => {
    const refresh = () =>
      (mocks.state as typeof mocks.state & { refresh: () => void }).refresh()
    const setRows = (titles: string[]) => {
      mocks.state.archivedItems = titles.map((title) => ({
        id: title.toLowerCase(),
        title,
        type: "chat",
        status: "archived",
        pinned: false,
        metadata: null,
        createdAt: "2026-05-12T12:00:00.000Z",
        updatedAt: "2026-05-12T12:00:00.000Z",
      }))
    }
    const removeRow = async (id: string) => {
      mocks.state.archivedItems = mocks.state.archivedItems.filter(
        (row) => row.id !== id
      )
      refresh()
      flush()
    }
    const unarchive = (title: string) => {
      const button = screen.getByLabelText(`Unarchive ${title}`)
      button.focus()
      fireEvent.click(button)
    }

    beforeEach(() => {
      mocks.updateThread.mockImplementation(removeRow)
      mocks.deleteThread.mockImplementation(removeRow)
    })

    it("moves from Unarchive to the next row, then the previous, then the list", async () => {
      setRows(["Work", "Personal", "Travel"])
      render(() => <ArchivedTabContent />)

      unarchive("Personal")
      await waitFor(() =>
        expect(screen.getByLabelText("Unarchive Travel")).toHaveFocus()
      )
      unarchive("Travel")
      await waitFor(() =>
        expect(screen.getByLabelText("Unarchive Work")).toHaveFocus()
      )
      unarchive("Work")
      await waitFor(() =>
        expect(
          screen.getByText("No archived agents").closest('[role="group"]')
        ).toHaveFocus()
      )
    })

    it("moves to the next row's menu after Delete forever", async () => {
      setRows(["Work", "Personal"])
      mocks.showConfirmationDialog.mockImplementation(({ onConfirm }) => {
        onConfirm()
      })
      render(() => <ArchivedTabContent />)

      await openDeleteAction()

      await waitFor(() =>
        expect(
          screen.getByRole("button", { name: "More actions for Personal" })
        ).toHaveFocus()
      )
    })

    it("does not restore the next agent while the key is still held", async () => {
      setRows(["Work", "Personal"])
      render(() => <ArchivedTabContent />)

      unarchive("Work")
      const next = screen.getByLabelText("Unarchive Personal")
      await waitFor(() => expect(next).toHaveFocus())

      // fireEvent returns false when the key's default action was cancelled.
      expect(fireEvent.keyDown(next, { key: "Enter", repeat: true })).toBe(
        false
      )
      fireEvent.keyUp(next, { key: "Enter" })
      expect(fireEvent.keyDown(next, { key: "Enter" })).toBe(true)
    })

    it("says so when the agent was deleted somewhere else (DITTO-5442)", async () => {
      setRows(["Work", "Personal"])
      mocks.updateThread.mockRejectedValue(
        new DittoBackendError({
          status: 410,
          code: "agent_deleted",
          message: "deleted",
        })
      )
      render(() => <ArchivedTabContent />)

      unarchive("Work")

      await waitFor(() =>
        expect(toast.error).toHaveBeenCalledWith("This agent was deleted.")
      )
    })

    it("keeps focus on the pressed control when restoring fails", async () => {
      setRows(["Work", "Personal"])
      mocks.updateThread.mockRejectedValue(new Error("offline"))
      render(() => <ArchivedTabContent />)

      unarchive("Work")

      await waitFor(() => expect(toast.error).toHaveBeenCalled())
      expect(screen.getByLabelText("Unarchive Work")).toHaveFocus()
    })
  })
})
