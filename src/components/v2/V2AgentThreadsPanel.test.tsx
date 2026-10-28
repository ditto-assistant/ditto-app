import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@solidjs/testing-library"
import { createSignal } from "solid-js"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import type { Session } from "@/api/sessions"
import type { V2ChatContact } from "./v2ChatContacts"
import V2AgentThreadsPanel from "./V2AgentThreadsPanel"

const state = vi.hoisted(() => ({
  sessions: [] as Session[],
  pending: false,
  error: false,
  hasMore: false,
  active: null as string | null,
  revision: (): number => 0,
  scope: undefined as
    | undefined
    | {
        agentId?: () => string
        provider: () => string
        search: () => string
        enabled?: () => boolean
      },
  next: vi.fn(),
  retry: vi.fn(),
  openThread: vi.fn(),
  openMainAgent: vi.fn(),
  register: vi.fn(),
}))

vi.mock("@/hooks/useAppScopedThreads", () => ({
  useAppScopedThreads: (options: typeof state.scope) => {
    state.scope = options
    return {
      sessions: () => (state.revision(), state.sessions),
      isPending: () => (state.revision(), state.pending),
      isSearchPending: () => false,
      isError: () => (state.revision(), state.error),
      isFetching: () => false,
      hasNextPage: () => (state.revision(), state.hasMore),
      fetchNextPage: state.next,
      refetch: state.retry,
    }
  },
}))
vi.mock("@/hooks/useThreads", () => ({
  useThreads: () => ({
    activeThreadId: () => (state.revision(), state.active),
    isThreadUnread: () => false,
    registerThreadMetadata: state.register,
  }),
}))
vi.mock("@/hooks/useThreadStreaming", () => ({
  useThreadStreaming: () => ({ isThreadStreaming: () => false }),
}))
vi.mock("@/hooks/useSurfaceCoordinator", () => ({
  useSurfaceCoordinator: () => ({
    openThread: state.openThread,
    openMainAgent: state.openMainAgent,
  }),
}))
vi.mock("@/hooks/useHomeScreen", () => ({ mainSurface: () => "chat" }))
vi.mock("./V2ThreadRowMenu", () => ({
  default: (props: { session: Session }) => (
    <button aria-label={`Chat actions for ${props.session.title}`}>
      Actions
    </button>
  ),
}))
vi.mock("./V2ThreadTitle", () => ({
  V2ThreadTitle: (props: { title: string }) => <span>{props.title}</span>,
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
const contact = (extra: Partial<V2ChatContact> = {}): V2ChatContact => ({
  id: "agent:research",
  agentId: "research",
  mainThreadId: "research-main",
  kind: "agent",
  name: "Research",
  subtitle: "",
  status: "active",
  updatedAt: "",
  conversations: [],
  ...extra,
})
let refresh: () => void
beforeEach(() => {
  vi.clearAllMocks()
  state.sessions = []
  state.pending = false
  state.error = false
  state.hasMore = false
  state.active = null
  const [revision, setRevision] = createSignal(0)
  state.revision = revision
  refresh = () => setRevision((value) => value + 1)
})
afterEach(cleanup)

describe("V2AgentThreadsPanel", () => {
  it("anchors Main chat before recency-sorted threads and pages older threads", async () => {
    state.sessions = [
      session("newer", { updatedAt: "2026-10-26T13:00:00Z" }),
      session("research-main", { updatedAt: "2026-01-01T12:00:00Z" }),
      session("archived", { status: "archived" }),
    ]
    state.hasMore = true
    state.next.mockImplementation(() => {
      state.sessions = [
        ...state.sessions,
        session("older", { updatedAt: "2026-09-01T12:00:00Z" }),
      ]
      state.hasMore = false
      refresh()
      return Promise.resolve()
    })
    const { container } = render(() => (
      <V2AgentThreadsPanel
        contact={() => contact()}
        onBack={() => {}}
        onNewThread={() => {}}
      />
    ))
    expect(state.scope?.agentId?.()).toBe("research")
    expect(state.scope?.enabled?.()).toBe(true)
    expect(
      Array.from(container.querySelectorAll("[data-chat-thread-id]")).map(
        (row) => row.getAttribute("data-chat-thread-id")
      )
    ).toEqual(["research-main", "newer"])
    expect(state.next).not.toHaveBeenCalled()
    await fireEvent.click(
      screen.getByRole("button", { name: "Load older threads" })
    )
    expect(state.next).toHaveBeenCalledOnce()
    expect(screen.getByRole("button", { name: "older" })).toBeVisible()
    expect(screen.queryByRole("button", { name: "archived" })).toBeNull()
  })

  it("searches the full agent lane while keeping Main chat available", async () => {
    const known = session("known local thread")
    const current = contact({
      conversations: [
        {
          id: known.id,
          title: known.title,
          status: known.status,
          updatedAt: known.updatedAt,
          session: known,
        },
      ],
    })
    state.pending = true
    render(() => (
      <V2AgentThreadsPanel
        contact={() => current}
        onBack={() => {}}
        onNewThread={() => {}}
      />
    ))
    expect(
      screen.getByRole("button", { name: "known local thread" })
    ).toBeVisible()
    await fireEvent.input(
      screen.getByRole("searchbox", { name: "Search Research threads" }),
      { target: { value: "launch" } }
    )
    expect(state.scope?.search()).toBe("launch")
    state.pending = false
    state.sessions = [session("older launch beyond recent page")]
    refresh()
    expect(
      screen.getByRole("button", {
        name: "older launch beyond recent page",
      })
    ).toBeVisible()
    expect(
      screen.queryByRole("button", { name: "known local thread" })
    ).toBeNull()
    expect(screen.getByRole("button", { name: "Main chat" })).toBeVisible()
  })

  it("adopts an authoritative empty result rather than resurrecting directory rows", () => {
    const current = contact({
      conversations: [
        {
          id: "old",
          title: "Old cached thread",
          status: "active",
          updatedAt: "",
        },
      ],
    })
    state.pending = true
    render(() => (
      <V2AgentThreadsPanel
        contact={() => current}
        onBack={() => {}}
        onNewThread={() => {}}
      />
    ))
    expect(
      screen.getByRole("button", { name: "Old cached thread" })
    ).toBeVisible()
    state.pending = false
    refresh()
    expect(
      screen.queryByRole("button", { name: "Old cached thread" })
    ).toBeNull()
    expect(screen.getByText("No other threads yet.")).toBeVisible()
  })

  it("registers fetched metadata before navigation and delegates New thread and Back", async () => {
    const fetched = session("older thread")
    state.sessions = [fetched]
    const current = contact()
    const onNewThread = vi.fn()
    const onBack = vi.fn()
    const onNavigate = vi.fn()
    render(() => (
      <V2AgentThreadsPanel
        contact={() => current}
        onBack={onBack}
        onNavigate={onNavigate}
        onNewThread={onNewThread}
      />
    ))
    await fireEvent.click(screen.getByRole("button", { name: "older thread" }))
    expect(state.register).toHaveBeenCalledWith(fetched)
    expect(state.openThread).toHaveBeenCalledWith("older thread")
    expect(onNavigate).toHaveBeenCalledOnce()
    await fireEvent.click(screen.getByRole("button", { name: "New thread" }))
    expect(onNewThread).toHaveBeenCalledWith(current)
    await fireEvent.click(screen.getByRole("button", { name: "Back to chats" }))
    expect(onBack).toHaveBeenCalledOnce()
    expect(state.next).not.toHaveBeenCalled()
  })

  it("offers a deliberate Move action for fetched threads without navigating", async () => {
    const fetched = session("older thread")
    state.sessions = [fetched]
    const onMove = vi.fn()
    const onNavigate = vi.fn()
    render(() => (
      <V2AgentThreadsPanel
        contact={() => contact()}
        onBack={() => {}}
        onNewThread={() => {}}
        onNavigate={onNavigate}
        onMoveToSection={onMove}
      />
    ))
    expect(
      screen.queryByRole("button", { name: "Move Main chat to section" })
    ).toBeNull()
    await fireEvent.click(
      screen.getByRole("button", { name: "Move older thread to section" })
    )
    expect(onMove).toHaveBeenCalledExactlyOnceWith(fetched)
    expect(state.openThread).not.toHaveBeenCalled()
    expect(state.openMainAgent).not.toHaveBeenCalled()
    expect(onNavigate).not.toHaveBeenCalled()
  })

  it("opens the main agent shortcut and clears search when changing agents", async () => {
    const [selected, setSelected] = createSignal(
      contact({
        id: "ditto:main",
        agentId: "main",
        mainThreadId: "main",
        kind: "ditto",
        name: "Main Ditto",
      })
    )
    render(() => (
      <V2AgentThreadsPanel
        contact={selected}
        onBack={() => {}}
        onNewThread={() => {}}
      />
    ))
    await fireEvent.click(screen.getByRole("button", { name: "Main chat" }))
    expect(state.openMainAgent).toHaveBeenCalledOnce()
    expect(state.openThread).not.toHaveBeenCalled()
    await fireEvent.input(screen.getByRole("searchbox"), {
      target: { value: "old search" },
    })
    setSelected(contact())
    await waitFor(() => expect(screen.getByRole("searchbox")).toHaveValue(""))
    expect(state.scope?.agentId?.()).toBe("research")
  })

  it("keeps available threads on a refresh error and exposes a retry", async () => {
    state.sessions = [session("still available")]
    state.error = true
    render(() => (
      <V2AgentThreadsPanel
        contact={() => contact()}
        onBack={() => {}}
        onNewThread={() => {}}
      />
    ))
    expect(
      screen.getByRole("button", { name: "still available" })
    ).toBeVisible()
    expect(screen.getByText("Couldn’t refresh threads.")).toBeVisible()
    await fireEvent.click(screen.getByRole("button", { name: "Try again" }))
    expect(state.retry).toHaveBeenCalledOnce()
  })

  it("focuses Back on entry without stealing focus on a lane refresh", () => {
    render(() => (
      <V2AgentThreadsPanel
        contact={() => contact()}
        onBack={() => {}}
        onNewThread={() => {}}
      />
    ))
    expect(screen.getByRole("button", { name: "Back to chats" })).toHaveFocus()
    const search = screen.getByRole("searchbox")
    search.focus()
    state.sessions = [session("arriving thread")]
    refresh()
    expect(search).toHaveFocus()
  })

  it("preserves search and focus when the directory refreshes the same agent object", async () => {
    const [selected, setSelected] = createSignal(contact())
    render(() => (
      <V2AgentThreadsPanel
        contact={selected}
        onBack={() => {}}
        onNewThread={() => {}}
      />
    ))
    const search = screen.getByRole("searchbox")
    search.focus()
    await fireEvent.input(search, { target: { value: "launch" } })
    setSelected(contact({ name: "Research updated", threadCount: 37 }))
    expect(search).toHaveValue("launch")
    expect(search).toHaveFocus()
    expect(state.scope?.search()).toBe("launch")
    expect(
      screen.getByRole("heading", { name: "Research updated" })
    ).toBeVisible()
  })

  it("returns on an unhandled panel Escape but leaves consumed and outside events alone", async () => {
    const onBack = vi.fn()
    render(() => (
      <V2AgentThreadsPanel
        contact={() => contact()}
        onBack={onBack}
        onNewThread={() => {}}
      />
    ))
    const search = screen.getByRole("searchbox")
    search.addEventListener("keydown", (event) => event.preventDefault(), {
      once: true,
    })
    await fireEvent.keyDown(search, { key: "Escape" })
    expect(onBack).not.toHaveBeenCalled()
    await fireEvent.keyDown(document.body, { key: "Escape" })
    expect(onBack).not.toHaveBeenCalled()
    await fireEvent.keyDown(search, { key: "Escape", isComposing: true })
    expect(onBack).not.toHaveBeenCalled()
    await fireEvent.keyDown(search, { key: "Escape" })
    expect(onBack).toHaveBeenCalledOnce()
  })

  it("selects a Space Main for both its null alias and its canonical id", () => {
    const graphMain = contact({
      id: "ditto:main",
      kind: "ditto",
      agentId: "main:space-a",
      mainThreadId: "main:space-a",
    })
    render(() => (
      <V2AgentThreadsPanel
        contact={() => graphMain}
        onBack={() => {}}
        onNewThread={() => {}}
      />
    ))
    const main = screen.getByRole("button", { name: "Main chat" })
    expect(main).toHaveAttribute("aria-current", "page")
    state.active = "main:space-a"
    refresh()
    expect(main).toHaveAttribute("aria-current", "page")
    state.active = "some-other-thread"
    refresh()
    expect(main).not.toHaveAttribute("aria-current")
  })

  it("does not select another agent's Main when the global Main alias is active", () => {
    render(() => (
      <V2AgentThreadsPanel
        contact={() => contact()}
        onBack={() => {}}
        onNewThread={() => {}}
      />
    ))
    expect(
      screen.getByRole("button", { name: "Main chat" })
    ).not.toHaveAttribute("aria-current")
    state.active = "research-main"
    refresh()
    expect(screen.getByRole("button", { name: "Main chat" })).toHaveAttribute(
      "aria-current",
      "page"
    )
  })
})

const appContact = (extra: Partial<V2ChatContact> = {}): V2ChatContact =>
  contact({
    id: "app:slack",
    kind: "app",
    provider: "slack",
    agentId: undefined,
    mainThreadId: undefined,
    name: "Slack",
    ...extra,
  })
const appSession = (id: string, extra: Partial<Session> = {}): Session =>
  session(id, { type: "external", metadata: { provider: "slack" }, ...extra })
const asConversation = (row: Session) => ({
  id: row.id,
  title: row.title,
  status: row.status,
  updatedAt: row.updatedAt,
  session: row,
})

describe("V2AgentThreadsPanel connected apps", () => {
  it("uses provider scope without agent routing or synthetic controls", async () => {
    const real = appSession("main", { title: "Project channel" })
    state.sessions = [real, appSession("archived", { status: "archived" })]
    const onNavigate = vi.fn()
    const onMove = vi.fn()
    render(() => (
      <V2AgentThreadsPanel
        contact={() => appContact({ agentId: "not-an-agent-scope" })}
        onBack={() => {}}
        onNavigate={onNavigate}
        onNewThread={vi.fn()}
        onMoveToSection={onMove}
      />
    ))
    expect(state.scope?.provider()).toBe("slack")
    expect(state.scope?.agentId?.()).toBe("")
    expect(state.scope?.enabled?.()).toBe(true)
    expect(screen.queryByRole("button", { name: "Main chat" })).toBeNull()
    expect(screen.queryByRole("button", { name: "New thread" })).toBeNull()
    expect(screen.queryByRole("button", { name: "archived" })).toBeNull()
    expect(
      screen.getByRole("searchbox", { name: "Search Slack chats" })
    ).toBeVisible()
    await fireEvent.click(
      screen.getByRole("button", { name: "Move Project channel to section" })
    )
    expect(onMove).toHaveBeenCalledExactlyOnceWith(real)
    expect(onNavigate).not.toHaveBeenCalled()
    await fireEvent.click(
      screen.getByRole("button", { name: "Project channel" })
    )
    expect(state.register).toHaveBeenCalledExactlyOnceWith(real)
    expect(state.register.mock.invocationCallOrder[0]).toBeLessThan(
      state.openThread.mock.invocationCallOrder[0]
    )
    expect(state.openThread).toHaveBeenCalledExactlyOnceWith("main")
    expect(state.openMainAgent).not.toHaveBeenCalled()
    expect(onNavigate).toHaveBeenCalledOnce()
  })

  it("uses only real same-provider fallback chats and clears them on settled empty", () => {
    state.pending = true
    const current = appContact({
      conversations: [
        asConversation(appSession("known")),
        asConversation(
          appSession("foreign", { metadata: { provider: "telegram" } })
        ),
        asConversation(appSession("archived", { status: "archived" })),
        { id: null, title: "Synthetic Main", status: "active", updatedAt: "" },
        {
          id: "unresolved",
          title: "Unresolved chat",
          status: "active",
          updatedAt: "",
        },
      ],
    })
    render(() => (
      <V2AgentThreadsPanel contact={() => current} onBack={() => {}} />
    ))
    expect(screen.getByRole("button", { name: "known" })).toBeVisible()
    for (const name of [
      "foreign",
      "archived",
      "Synthetic Main",
      "Unresolved chat",
    ])
      expect(screen.queryByRole("button", { name })).toBeNull()
    state.pending = false
    refresh()
    expect(screen.queryByRole("button", { name: "known" })).toBeNull()
    expect(screen.getByText("No chats yet.")).toBeVisible()
  })

  it("searches and pages the provider lane without resurrecting fallback chats", async () => {
    state.pending = true
    const current = appContact({
      conversations: [asConversation(appSession("cached"))],
    })
    state.next.mockImplementation(() => {
      state.sessions = [...state.sessions, appSession("older launch")]
      state.hasMore = false
      refresh()
      return Promise.resolve()
    })
    render(() => (
      <V2AgentThreadsPanel contact={() => current} onBack={() => {}} />
    ))
    await fireEvent.input(
      screen.getByRole("searchbox", { name: "Search Slack chats" }),
      {
        target: { value: "launch" },
      }
    )
    expect(state.scope?.search()).toBe("launch")
    expect(screen.queryByRole("button", { name: "cached" })).toBeNull()
    state.pending = false
    refresh()
    expect(screen.getByText("No chats match your search.")).toBeVisible()
    state.sessions = [appSession("launch channel")]
    state.hasMore = true
    refresh()
    await fireEvent.click(
      screen.getByRole("button", { name: "Load older chats" })
    )
    expect(state.next).toHaveBeenCalledOnce()
    expect(screen.getByRole("button", { name: "older launch" })).toBeVisible()
    expect(state.scope?.provider()).toBe("slack")
  })

  it("preserves provider search and focus across refresh and resets only on identity change", async () => {
    const [selected, setSelected] = createSignal(appContact())
    const onBack = vi.fn()
    render(() => <V2AgentThreadsPanel contact={selected} onBack={onBack} />)
    expect(screen.getByRole("button", { name: "Back to chats" })).toHaveFocus()
    const search = screen.getByRole("searchbox")
    search.focus()
    await fireEvent.input(search, { target: { value: "launch" } })
    setSelected(appContact({ name: "Slack refreshed", threadCount: 31 }))
    state.sessions = [appSession("arriving")]
    refresh()
    expect(search).toHaveValue("launch")
    expect(search).toHaveFocus()
    setSelected(appContact({ provider: "telegram", name: "Telegram" }))
    expect(state.scope?.provider()).toBe("telegram")
    expect(search).toHaveValue("")
    await fireEvent.keyDown(search, { key: "Escape" })
    expect(onBack).toHaveBeenCalledOnce()
  })

  it("keeps pinned and filed chats in Show all and respects the sidebar sort", () => {
    const oldUnread = appSession("old unread", {
      unread: true,
      updatedAt: "2026-09-01T00:00:00Z",
    })
    state.sessions = [
      appSession("filed"),
      appSession("pinned", { pinned: true }),
      oldUnread,
    ]
    const sortSessions = vi.fn((sessions: Session[]) =>
      [...sessions].sort(
        (left, right) => Number(!!right.unread) - Number(!!left.unread)
      )
    )
    const { container } = render(() => (
      <V2AgentThreadsPanel
        contact={() => appContact()}
        onBack={() => {}}
        sortSessions={sortSessions}
      />
    ))
    expect(
      Array.from(container.querySelectorAll("[data-chat-thread-id]")).map(
        (row) => row.getAttribute("data-chat-thread-id")
      )
    ).toEqual(["old unread", "filed", "pinned"])
    expect(sortSessions).toHaveBeenCalledWith(state.sessions)
  })

  it("keeps provider results during refresh failure and exposes a chat retry", async () => {
    state.sessions = [appSession("available")]
    state.error = true
    render(() => (
      <V2AgentThreadsPanel contact={() => appContact()} onBack={() => {}} />
    ))
    expect(screen.getByRole("button", { name: "available" })).toBeVisible()
    expect(screen.getByText("Couldn’t refresh chats.")).toBeVisible()
    await fireEvent.click(screen.getByRole("button", { name: "Try again" }))
    expect(state.retry).toHaveBeenCalledOnce()
  })
})
