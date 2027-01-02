import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@solidjs/testing-library"
import { QueryClient, QueryClientProvider } from "@tanstack/solid-query"
import { createSignal, flush } from "solid-js"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { RecentArtifactsPageSchema } from "@/api/agentArtifacts"
import LibraryBookmarks from "./LibraryBookmarks"

const mocks = vi.hoisted(() => ({
  list: vi.fn(),
  remove: vi.fn(),
  open: vi.fn(),
  directory: null as unknown,
  canWrite: true,
}))

vi.mock("@/hooks/useAuth", () => ({
  useAuth: () => ({ user: () => ({ uid: "user-a" }) }),
}))
vi.mock("@/hooks/useActiveGraph", () => ({
  useActiveGraphKgID: () => () => "",
  useActiveGraphState: () => () => ({ kgID: "", canWrite: mocks.canWrite }),
}))
vi.mock("@/lib/toast", () => ({
  toast: { success: vi.fn(), error: vi.fn() },
}))
vi.mock("@/hooks/useMemoryViewer", () => ({
  useMemoryViewer: () => ({
    viewMemory: mocks.open,
    isLoading: () => false,
  }),
}))
vi.mock("@/components/files/FilesDirectory", () => ({
  useFilesDirectory: () => mocks.directory,
}))
vi.mock("@/api/agentArtifacts", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/api/agentArtifacts")>()),
  listRecentArtifactsPage: mocks.list,
  deleteAgentArtifact: mocks.remove,
}))

const row = (id: string, title: string, reply: string, agentId = "main") => ({
  id,
  agentId,
  path: `bookmarks/${id}.bookmark`,
  title,
  artifactType: "bookmark",
  fileType: "bookmark",
  contentType: "application/vnd.ditto.bookmark+json",
  createdAt: "2027-01-01T10:00:00Z",
  updatedAt: "2027-01-01T10:00:00Z",
  bookmark: { conversationID: `chat-${id}`, sourcePairID: `pair-${id}`, reply },
})
const page = (items: object[], nextCursor = "") =>
  RecentArtifactsPageSchema.parse({
    items,
    nextCursor,
    hasMore: nextCursor !== "",
  })

describe("LibraryBookmarks", () => {
  let client: QueryClient
  let setSearch: (value: string) => void

  const show = () => {
    let field: HTMLInputElement | undefined
    const [search, set] = createSignal("")
    setSearch = (value) => {
      set(value)
      flush()
    }
    mocks.directory = {
      query: search,
      setQuery: set,
      agentOptions: () => [
        { id: "main", label: "Main chat", agentIds: ["main"] },
        { id: "ops", label: "Ops", agentIds: ["ops"] },
      ],
    }
    render(() => (
      <QueryClientProvider client={client}>
        <input
          type="search"
          ref={(input) => {
            field = input
          }}
        />
        <LibraryBookmarks searchField={() => field} />
      </QueryClientProvider>
    ))
  }

  beforeEach(() => {
    client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
    mocks.list.mockReset()
    mocks.remove.mockReset()
    mocks.open.mockReset()
    mocks.canWrite = true
  })
  afterEach(() => {
    cleanup()
    client.clear()
  })

  it("lists every chat's bookmarks, reading all pages, and opens one", async () => {
    mocks.list.mockImplementation(async ({ cursor }: { cursor?: string }) =>
      cursor
        ? page([row("2", "Second question", "Reply **two**", "ops")])
        : page([row("1", "First question", "Reply one")], "next")
    )
    show()
    const second = await screen.findByRole("button", {
      name: /^Second question/,
    })
    expect(screen.getAllByRole("listitem")).toHaveLength(2)
    expect(mocks.list).toHaveBeenCalledWith(
      expect.objectContaining({ kind: "bookmark" })
    )
    expect(second).toHaveTextContent("Reply two")
    expect(second).toHaveTextContent("Ops")
    fireEvent.click(second)
    expect(mocks.open).toHaveBeenCalledExactlyOnceWith("chat-2", "")
  })

  it("finds a bookmark by its reply and says when nothing matches", async () => {
    mocks.list.mockResolvedValue(
      page([row("1", "Trip", "Lisbon in March"), row("2", "Plan", "Budget")])
    )
    show()
    await screen.findByText("Trip")
    setSearch("lisbon")
    expect(screen.getAllByRole("listitem")).toHaveLength(1)
    expect(screen.getByTestId("bookmark-result-count")).toHaveTextContent(
      "1 result"
    )
    setSearch("zebra")
    expect(
      screen.getByRole("heading", { name: "No matching bookmarks" })
    ).toBeInTheDocument()
    fireEvent.click(screen.getByRole("button", { name: "Clear search" }))
    flush()
    expect(screen.getAllByRole("listitem")).toHaveLength(2)
  })

  it("removes a bookmark from the chat it was saved in", async () => {
    mocks.list.mockResolvedValue(page([row("1", "Trip", "", "ops")]))
    mocks.remove.mockResolvedValue(undefined)
    show()
    const remove = await screen.findByRole("button", {
      name: "Remove bookmark Trip",
    })
    mocks.list.mockResolvedValue(page([]))
    fireEvent.click(remove)
    await screen.findByRole("heading", { name: "No bookmarks yet" })
    expect(mocks.remove.mock.calls[0].slice(0, 2)).toEqual(["ops", "1"])
  })

  it("lets a viewer of a Space open a bookmark but not remove it", async () => {
    mocks.canWrite = false
    mocks.list.mockResolvedValue(page([row("1", "Trip", "")]))
    show()
    await screen.findByRole("button", { name: /^Trip/ })
    expect(screen.queryByRole("button", { name: /^Remove/ })).toBeNull()
  })

  it("keeps the words of a deleted message without opening it", async () => {
    mocks.list.mockResolvedValue(
      page([
        {
          ...row("1", "Trip", "Lisbon"),
          bookmark: { conversationID: "pair-1", reply: "Lisbon" },
        },
      ])
    )
    show()
    await screen.findByText("Lisbon")
    expect(screen.getByText("This message was deleted.")).toBeInTheDocument()
    expect(screen.queryByRole("button", { name: /^Trip/ })).toBeNull()
  })

  it("offers another try when the list can't be loaded", async () => {
    mocks.list.mockRejectedValueOnce(new Error("down"))
    show()
    const retry = await screen.findByRole("button", { name: "Try again" })
    expect(screen.getByRole("alert")).toHaveTextContent(
      "Your bookmarks could not be loaded"
    )
    mocks.list.mockResolvedValue(page([row("1", "Trip", "")]))
    retry.focus()
    fireEvent.click(retry)
    await waitFor(() => expect(screen.getByText("Trip")).toBeInTheDocument())
    expect(screen.getByRole("searchbox")).toHaveFocus()
  })

  it("does not focus the search field on a pointer retry", async () => {
    mocks.list.mockRejectedValueOnce(new Error("down"))
    show()
    const retry = await screen.findByRole("button", { name: "Try again" })
    mocks.list.mockResolvedValue(page([row("1", "Trip", "")]))
    retry.focus()
    fireEvent.click(retry, { detail: 1 })
    await screen.findByText("Trip")
    expect(screen.getByRole("searchbox")).not.toHaveFocus()
  })

  it("keeps the loaded bookmarks when a later page fails", async () => {
    mocks.list.mockImplementation(async ({ cursor }: { cursor?: string }) => {
      if (cursor) throw new Error("down")
      return page([row("1", "Trip", "")], "next")
    })
    show()
    const retry = await screen.findByRole("button", { name: "Try again" })
    expect(screen.getByText("Trip")).toBeInTheDocument()
    mocks.list.mockResolvedValue(
      page([row("1", "Trip", ""), row("2", "Plan", "")])
    )
    retry.focus()
    fireEvent.click(retry)
    await screen.findByText("Plan")
    expect(screen.getByRole("searchbox")).toHaveFocus()
  })
})
