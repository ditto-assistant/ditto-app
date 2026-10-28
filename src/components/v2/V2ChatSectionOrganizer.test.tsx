import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@solidjs/testing-library"
import { createSignal } from "solid-js"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import type { Session } from "@/api/sessions"
import type { ChatSection } from "@/api/chatSections"
import V2ChatSectionOrganizer from "./V2ChatSectionOrganizer"

const state = vi.hoisted(() => ({
  sections: [] as ChatSection[],
  graph: (): string => "space-a",
  rows: [] as Session[],
  revision: (): number => 0,
  hasMore: false,
  pending: false,
  error: false,
  search: undefined as undefined | (() => string),
  enabled: undefined as undefined | (() => boolean),
  includeEmpty: false,
  file: vi.fn(),
  unfile: vi.fn(),
  create: vi.fn(),
  next: vi.fn(),
  retry: vi.fn(),
  register: vi.fn(),
}))
vi.mock("@/hooks/useAuth", () => ({
  useAuth: () => ({ user: () => ({ uid: "viewer" }) }),
}))
vi.mock("@/hooks/useActiveGraph", () => ({
  useActiveGraphKgID: () => () => state.graph(),
}))
vi.mock("@/hooks/useChatSections", () => ({
  useChatSections: () => ({
    sections: () => (state.revision(), state.sections),
    available: () => true,
    sectionOf: (id: string) => (
      state.revision(),
      state.sections.find((section) => section.threadIds.includes(id))
    ),
    file: state.file,
    unfile: state.unfile,
    create: state.create,
  }),
}))
vi.mock("@/hooks/useThreads", () => ({
  useThreads: () => ({ registerThreadMetadata: state.register }),
  useThreadSearch: (
    search: () => string,
    options: { includeEmpty?: boolean; enabled?: () => boolean }
  ) => {
    state.search = search
    state.enabled = options.enabled
    state.includeEmpty = !!options.includeEmpty
    return {
      sessions: () => (state.revision(), state.rows),
      isPending: () => state.pending,
      isError: () => state.error,
      isFetching: () => false,
      hasNextPage: () => (state.revision(), state.hasMore),
      fetchNextPage: state.next,
      refetch: state.retry,
    }
  },
}))
const session = (id: string, extra: Partial<Session> = {}): Session => ({
  id,
  type: "chat",
  title: id,
  status: "active",
  pinned: false,
  metadata: null,
  createdAt: "2026-10-26T12:00:00Z",
  updatedAt: "2026-10-26T12:00:00Z",
  ...extra,
})
let refresh: () => void
beforeEach(() => {
  vi.clearAllMocks()
  state.graph = () => "space-a"
  state.rows = []
  state.hasMore = false
  state.pending = false
  state.error = false
  state.sections = [
    { id: "work", name: "Work", position: 0, threadIds: ["filed"] },
    { id: "personal", name: "Personal", position: 1, threadIds: [] },
  ]
  const [revision, setRevision] = createSignal(0)
  state.revision = revision
  refresh = () => setRevision((n) => n + 1)
  state.file
    .mockReset()
    .mockImplementation(async (id: string, threadId: string) => {
      state.sections = state.sections.map((section) => ({
        ...section,
        threadIds: [
          ...section.threadIds.filter((key) => key !== threadId),
          ...(section.id === id ? [threadId] : []),
        ],
      }))
      refresh()
      return true
    })
  state.unfile.mockReset().mockResolvedValue(true)
  state.create.mockReset().mockImplementation(async (name: string) => {
    const section = { id: "created", name, position: 2, threadIds: [] }
    state.sections = [...state.sections, section]
    refresh()
    return section
  })
})
afterEach(cleanup)

describe("chat section organizer", () => {
  it("shows current membership and moves only after an explicit destination choice", async () => {
    const close = vi.fn()
    render(() => (
      <V2ChatSectionOrganizer
        target={{ kind: "move", session: session("filed") }}
        onClose={close}
      />
    ))
    const dialog = screen.getByRole("dialog", { name: "Move chat to section" })
    expect(within(dialog).getByText(/Current section:/)).toHaveTextContent(
      "Current section: Work"
    )
    expect(screen.getByRole("radio", { name: "Work" })).toHaveAttribute(
      "aria-checked",
      "true"
    )
    expect(screen.getByRole("button", { name: "Move chat" })).toBeDisabled()
    expect(state.enabled?.()).toBe(false)
    expect(
      screen.queryByRole("searchbox", { name: "Find a section" })
    ).toBeNull()
    fireEvent.click(screen.getByRole("radio", { name: "Personal" }))
    expect(state.file).not.toHaveBeenCalled()
    fireEvent.click(screen.getByRole("button", { name: "Move chat" }))
    await waitFor(() => expect(close).toHaveBeenCalledOnce())
    expect(state.file).toHaveBeenCalledExactlyOnceWith("personal", "filed")
    expect(state.unfile).not.toHaveBeenCalled()
  })

  it("filters a long destination list and preserves a hidden selection without moving it", async () => {
    state.sections.push(
      ...["Operations", "Development", "Research", "Finance"].map(
        (name, index) => ({
          id: name,
          name,
          position: index + 2,
          threadIds: [],
        })
      )
    )
    const close = vi.fn()
    render(() => (
      <V2ChatSectionOrganizer
        target={{ kind: "move", session: session("filed") }}
        onClose={close}
      />
    ))
    const search = screen.getByRole("searchbox", { name: "Find a section" })
    fireEvent.input(search, { target: { value: "  PERSONAL  " } })
    expect(screen.queryByRole("radio", { name: "Work" })).toBeNull()
    expect(screen.getByText(/Current section:/)).toHaveTextContent("Work")
    expect(screen.getByText(/Selected destination:/)).toHaveTextContent("Work")
    expect(screen.getByText(/Space and audience unchanged/)).toBeVisible()
    const none = screen.getByRole("radio", { name: "No section" })
    none.focus()
    fireEvent.keyDown(none, { key: "ArrowDown" })
    expect(screen.getByRole("radio", { name: "Personal" })).toHaveAttribute(
      "aria-checked",
      "true"
    )
    expect(screen.getByRole("button", { name: "Move chat" })).toBeEnabled()
    fireEvent.input(search, { target: { value: "missing section" } })
    expect(screen.getByText("No sections match this search.")).toBeVisible()
    expect(screen.getByText(/Selected destination:/)).toHaveTextContent(
      "Personal"
    )
    expect(screen.getByRole("button", { name: "Move chat" })).toBeDisabled()
    fireEvent.click(screen.getByRole("button", { name: "Move chat" }))
    expect(state.file).not.toHaveBeenCalled()
    fireEvent.click(screen.getByRole("button", { name: "Clear search" }))
    expect(screen.getByRole("radio", { name: "Personal" })).toHaveAttribute(
      "aria-checked",
      "true"
    )
    fireEvent.click(screen.getByRole("button", { name: "Move chat" }))
    await waitFor(() => expect(close).toHaveBeenCalledOnce())
    expect(state.file).toHaveBeenCalledExactlyOnceWith("personal", "filed")
  })

  it("keeps the search input through a refresh and blocks a removed destination", () => {
    state.sections.push(
      ...["Operations", "Development", "Research", "Finance"].map(
        (name, index) => ({
          id: name,
          name,
          position: index + 2,
          threadIds: [],
        })
      )
    )
    render(() => (
      <V2ChatSectionOrganizer
        target={{ kind: "move", session: session("filed") }}
        onClose={vi.fn()}
      />
    ))
    const search = screen.getByRole("searchbox", { name: "Find a section" })
    fireEvent.input(search, { target: { value: "Personal" } })
    fireEvent.click(screen.getByRole("radio", { name: "Personal" }))
    search.focus()
    state.sections = state.sections.map((item) => ({ ...item }))
    refresh()
    expect(screen.getByRole("searchbox", { name: "Find a section" })).toBe(
      search
    )
    expect(search).toHaveFocus()
    expect(search).toHaveValue("Personal")
    state.sections = state.sections.filter((item) => item.id !== "personal")
    refresh()
    expect(search).toHaveFocus()
    expect(screen.getByText(/Selected destination:/)).toHaveTextContent(
      "Unavailable section"
    )
    expect(screen.getByRole("button", { name: "Move chat" })).toBeDisabled()
    fireEvent.click(screen.getByRole("button", { name: "Move chat" }))
    expect(state.file).not.toHaveBeenCalled()
  })

  it("creates the named section once, keeps a failed move open, and retries filing there", async () => {
    const close = vi.fn()
    state.file.mockResolvedValueOnce(false)
    render(() => (
      <V2ChatSectionOrganizer
        target={{ kind: "move", session: session("filed") }}
        onClose={close}
      />
    ))
    fireEvent.click(screen.getByRole("radio", { name: "New section" }))
    expect(screen.getByRole("button", { name: "Move chat" })).toBeDisabled()
    fireEvent.input(screen.getByRole("textbox", { name: "Section name" }), {
      target: { value: "Operations" },
    })
    expect(state.create).not.toHaveBeenCalled()
    fireEvent.click(screen.getByRole("button", { name: "Move chat" }))
    await screen.findByRole("alert")
    expect(state.create).toHaveBeenCalledExactlyOnceWith("Operations")
    expect(state.file).toHaveBeenCalledExactlyOnceWith("created", "filed")
    expect(close).not.toHaveBeenCalled()
    expect(screen.getByRole("radio", { name: "Operations" })).toHaveAttribute(
      "aria-checked",
      "true"
    )
    fireEvent.click(screen.getByRole("button", { name: "Move chat" }))
    await waitFor(() => expect(close).toHaveBeenCalledOnce())
    expect(state.create).toHaveBeenCalledOnce()
    expect(state.file).toHaveBeenLastCalledWith("created", "filed")
  })

  it("does not file into another Space when a pending section creation completes", async () => {
    const [graph, setGraph] = createSignal("space-a")
    state.graph = graph
    let complete!: (section: ChatSection) => void
    state.create.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          complete = resolve
        })
    )
    const close = vi.fn()
    render(() => (
      <V2ChatSectionOrganizer
        target={{ kind: "move", session: session("filed") }}
        onClose={close}
      />
    ))
    fireEvent.click(screen.getByRole("radio", { name: "New section" }))
    fireEvent.input(screen.getByRole("textbox", { name: "Section name" }), {
      target: { value: "Operations" },
    })
    fireEvent.click(screen.getByRole("button", { name: "Move chat" }))
    expect(state.create).toHaveBeenCalledOnce()
    setGraph("space-b")
    await waitFor(() => expect(close).toHaveBeenCalledOnce())
    complete({
      id: "old-space-section",
      name: "Operations",
      position: 2,
      threadIds: [],
    })
    await Promise.resolve()
    expect(state.file).not.toHaveBeenCalled()
    expect(state.unfile).not.toHaveBeenCalled()
    expect(close).toHaveBeenCalledOnce()
  })

  it("does not file a chat when creating the destination fails", async () => {
    state.create.mockResolvedValueOnce(null)
    const close = vi.fn()
    render(() => (
      <V2ChatSectionOrganizer
        target={{ kind: "move", session: session("filed") }}
        onClose={close}
      />
    ))
    fireEvent.click(screen.getByRole("radio", { name: "New section" }))
    fireEvent.input(screen.getByRole("textbox", { name: "Section name" }), {
      target: { value: "Operations" },
    })
    fireEvent.click(screen.getByRole("button", { name: "Move chat" }))
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Couldn’t create this section"
    )
    expect(state.file).not.toHaveBeenCalled()
    expect(close).not.toHaveBeenCalled()
  })

  it("cancels a new-section choice without creating or moving anything", () => {
    const close = vi.fn()
    render(() => (
      <V2ChatSectionOrganizer
        target={{ kind: "move", session: session("filed") }}
        onClose={close}
      />
    ))
    fireEvent.click(screen.getByRole("radio", { name: "New section" }))
    fireEvent.input(screen.getByRole("textbox", { name: "Section name" }), {
      target: { value: "Uncommitted choice" },
    })
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }))
    expect(close).toHaveBeenCalledOnce()
    expect(state.create).not.toHaveBeenCalled()
    expect(state.file).not.toHaveBeenCalled()
    expect(state.unfile).not.toHaveBeenCalled()
  })

  it("removes membership only after choosing No section", async () => {
    const close = vi.fn()
    render(() => (
      <V2ChatSectionOrganizer
        target={{ kind: "move", session: session("filed") }}
        onClose={close}
      />
    ))
    fireEvent.click(screen.getByRole("radio", { name: "No section" }))
    fireEvent.click(screen.getByRole("button", { name: "Move chat" }))
    await waitFor(() => expect(close).toHaveBeenCalledOnce())
    expect(state.unfile).toHaveBeenCalledExactlyOnceWith("filed")
    expect(state.file).not.toHaveBeenCalled()
  })

  it("searches all chat lanes, pages older results, and files multiple selected chats", async () => {
    state.sections[1].threadIds = ["already"]
    const connected = session("Old Slack discussion", {
      type: "external",
      metadata: { provider: "slack" },
    })
    state.rows = [
      session("already"),
      session("filed"),
      connected,
      session("archived", { status: "archived" }),
    ]
    state.hasMore = true
    state.next.mockImplementationOnce(async () => {
      state.rows = [
        ...state.rows,
        session("Older agent thread", { agentId: "research" }),
      ]
      state.hasMore = false
      refresh()
    })
    const close = vi.fn()
    render(() => (
      <V2ChatSectionOrganizer
        target={{ kind: "add", sectionId: "personal" }}
        onClose={close}
      />
    ))
    expect(state.includeEmpty).toBe(true)
    expect(state.enabled?.()).toBe(true)
    const already = screen.getByRole("checkbox", { name: /already/ })
    expect(already).toBeDisabled()
    expect(already).toHaveAttribute("aria-checked", "true")
    expect(screen.getByRole("checkbox", { name: /filed/ })).toHaveTextContent(
      "Move from Work"
    )
    expect(screen.queryByRole("checkbox", { name: /archived/ })).toBeNull()
    fireEvent.input(
      screen.getByRole("searchbox", { name: "Find chats in this Space" }),
      { target: { value: "older" } }
    )
    expect(state.search?.()).toBe("older")
    fireEvent.click(
      screen.getByRole("checkbox", { name: /Old Slack discussion/ })
    )
    fireEvent.click(screen.getByRole("button", { name: "Load older chats" }))
    await screen.findByRole("checkbox", { name: /Older agent thread/ })
    fireEvent.click(
      screen.getByRole("checkbox", { name: /Older agent thread/ })
    )
    expect(state.register).toHaveBeenCalledWith(connected)
    fireEvent.click(screen.getByRole("button", { name: "Add selected chats" }))
    await waitFor(() => expect(state.file).toHaveBeenCalledTimes(2))
    expect(state.file.mock.calls).toEqual([
      ["personal", "Old Slack discussion"],
      ["personal", "Older agent thread"],
    ])
    expect(await screen.findByText("Chats added to Personal.")).toBeVisible()
    expect(
      screen.getByRole("button", { name: "Add selected chats" })
    ).toBeDisabled()
    expect(close).not.toHaveBeenCalled()
  })

  it("keeps only unsuccessful selections for a partial-failure retry", async () => {
    state.rows = [session("one"), session("two")]
    state.file.mockResolvedValueOnce(true).mockResolvedValueOnce(false)
    render(() => (
      <V2ChatSectionOrganizer
        target={{ kind: "add", sectionId: "personal" }}
        onClose={() => {}}
      />
    ))
    fireEvent.click(screen.getByRole("checkbox", { name: /one/ }))
    fireEvent.click(screen.getByRole("checkbox", { name: /two/ }))
    fireEvent.click(screen.getByRole("button", { name: "Add selected chats" }))
    await screen.findByRole("alert")
    expect(screen.getByRole("checkbox", { name: /one/ })).toHaveAttribute(
      "aria-checked",
      "false"
    )
    expect(screen.getByRole("checkbox", { name: /two/ })).toHaveAttribute(
      "aria-checked",
      "true"
    )
    fireEvent.click(screen.getByRole("button", { name: "Add selected chats" }))
    await waitFor(() => expect(state.file).toHaveBeenCalledTimes(3))
    expect(state.file.mock.calls).toEqual([
      ["personal", "one"],
      ["personal", "two"],
      ["personal", "two"],
    ])
  })
})
