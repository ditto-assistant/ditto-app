import {
  cleanup,
  fireEvent,
  render,
  screen,
  within,
} from "@solidjs/testing-library"
import { createSignal, flush } from "solid-js"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { type ChatAgent, ChatAgentSchema } from "@/api/chatAgents"
import { clearActiveGroupChat, selectGroupChat } from "@/lib/groupChatState"
import { claimPixelStage, resetPixelStage } from "@/lib/pixelStage"
import { applyChatEmoteEvent, resetChatEmotes } from "@/lib/chatEmote"
import { ShellNavigationContext } from "./ShellNavigationContext"
import StudioRail from "./StudioRail"
import { setSidebarDrill, sidebarDrill } from "./agentPane"
import {
  hideChatApp,
  messagingAppKey,
  resetChatAppsPrefsForTests,
  setChatAppOrder,
} from "./chatAppsPrefs"
import { ensureStudentPrivateThread } from "@/lib/studentPrivateThread"
import type { Session } from "@/api/sessions"

vi.mock("@/lib/studentPrivateThread", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/studentPrivateThread")>()),
  ensureStudentPrivateThread: vi.fn(),
}))

const mocks = vi.hoisted(() => ({
  // Replaced per test by a signal, so a reorder reaches the rail.
  agents: (() => []) as () => ChatAgent[],
  graph: "" as string | undefined,
  apps: [] as { provider: string; unread?: number; total: number }[],
  activeThreadId: null as string | null,
  sessions: [] as { id: string; metadata?: { provider?: string } }[],
  surface: "chat",
  openMainAgent: vi.fn(),
  focusMainInput: vi.fn(),
  openThread: vi.fn(),
  openNewChat: vi.fn(),
  openPrimary: vi.fn(),
  openSidebar: vi.fn(),
  openQuickSearch: vi.fn(),
  openNewAgent: vi.fn(),
  directoryError: (): boolean => false,
  retry: vi.fn(),
  hasNextPage: false,
  fetchNextPage: vi.fn(),
}))

vi.mock("@/hooks/useActiveGraph", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/hooks/useActiveGraph")>()),
  useActiveGraphKgID: () => () => mocks.graph,
}))

vi.mock("./agentPane", async (importOriginal) => {
  const actual = await importOriginal<typeof import("./agentPane")>()
  return {
    ...actual,
    useAgentPaneDirectory: () => ({
      directory: {
        agents: () => mocks.agents(),
        hasNextPage: () => mocks.hasNextPage,
        isFetching: () => false,
        isError: () => mocks.directoryError(),
        retry: mocks.retry,
        fetchNextPage: mocks.fetchNextPage,
      },
      agents: () => mocks.agents(),
      primary: () => mocks.agents().find((agent) => agent.kind === "main"),
      others: () => mocks.agents().filter((agent) => agent.kind !== "main"),
      apps: () => mocks.apps,
      clients: () => [],
      routers: () => [],
      unreadApps: () => 0,
    }),
  }
})
vi.mock("./Launcher", () => ({
  default: () => (
    <button type="button" aria-label="Tools">
      Launcher
    </button>
  ),
}))
vi.mock("@/hooks/useThreads", () => ({
  useThreads: () => ({
    sessions: () => mocks.sessions,
    activeThreadId: () => mocks.activeThreadId,
    registerThreadMetadata: vi.fn(),
    setEditingSession: vi.fn(),
  }),
}))
vi.mock("@/hooks/useThreadStreaming", () => ({
  useThreadStreaming: () => ({
    streamingThreadIds: () => [],
    threadAgentId: () => undefined,
  }),
}))
vi.mock("@/hooks/useModal", () => ({
  ModalId: { newThread: "newThread" },
  useModal: () => ({ createOpenHandler: () => mocks.openNewAgent }),
}))
vi.mock("@/contexts/ComposeContext", () => ({
  useOptionalComposeContext: () => ({ focusMainInput: mocks.focusMainInput }),
}))
vi.mock("@/hooks/useFeatures", () => ({
  useFeature: () => () => false,
}))
vi.mock("@/hooks/usePendingAgentThread", () => ({
  pendingAgentThread: () => null,
}))
vi.mock("@/hooks/useSurfaceCoordinator", () => ({
  useSurfaceCoordinator: () => ({
    openMainAgent: mocks.openMainAgent,
    openThread: mocks.openThread,
    openNewChat: mocks.openNewChat,
    openPrimary: mocks.openPrimary,
  }),
}))
vi.mock("@/hooks/useHomeScreen", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/hooks/useHomeScreen")>()),
  mainSurface: () => mocks.surface,
}))

const agent = (fields: Record<string, unknown>): ChatAgent =>
  ChatAgentSchema.parse(fields)

const renderRail = (student = false) =>
  render(() => (
    <ShellNavigationContext
      value={{
        openSidebar: mocks.openSidebar,
        sidebarOpen: () => false,
        openQuickSearch: mocks.openQuickSearch,
      }}
    >
      <StudioRail
        student={student}
        studentKgID={student ? "test-course" : undefined}
        account={<button type="button">Account menu</button>}
        settingsNav={() => (
          <nav role="tablist" aria-label="Settings sections" />
        )}
      />
    </ShellNavigationContext>
  ))

// The rail's read-ahead watches its end marker; tests say when it is near.
let observers: ((entries: IntersectionObserverEntry[]) => void)[] = []
const setNearEnd = (near: boolean): void => {
  for (const notify of observers)
    notify([{ isIntersecting: near } as IntersectionObserverEntry])
  flush()
}
class FakeIntersectionObserver {
  constructor(callback: (entries: IntersectionObserverEntry[]) => void) {
    observers.push(callback)
  }
  observe(): void {}
  disconnect(): void {}
}

let setAgents: (next: ChatAgent[]) => void = () => {}
beforeEach(() => {
  mocks.graph = ""
  resetChatEmotes()
  observers = []
  vi.stubGlobal("IntersectionObserver", FakeIntersectionObserver)
  mocks.directoryError = () => false
  mocks.hasNextPage = false
  const [agents, set] = createSignal<ChatAgent[]>([])
  mocks.agents = agents
  setAgents = (next) => {
    set(next)
    flush()
  }
  setAgents([
    agent({ id: "main", kind: "main", name: "", unreadMessages: 120 }),
    agent({
      id: "romanee",
      kind: "chat",
      name: "Romanee",
      mainThreadId: "thread-romanee",
    }),
    agent({
      id: "subnet",
      kind: "chat",
      name: "subnet",
      mainThreadId: "thread-subnet",
      unreadMessages: 1,
      pendingApprovals: 2,
    }),
  ])
  mocks.apps = [
    { provider: "telegram", unread: 98, total: 400 },
    { provider: "groupme", unread: 0, total: 12 },
  ]
  mocks.activeThreadId = "thread-romanee"
  mocks.sessions = []
  mocks.surface = "chat"
})

afterEach(() => {
  cleanup()
  clearActiveGroupChat()
  vi.unstubAllGlobals()
  vi.clearAllMocks()
  resetPixelStage()
  resetChatAppsPrefsForTests()
  setSidebarDrill(null)
})

describe("StudioRail", () => {
  it("scopes missing graph IDs to the active Space without overriding explicit IDs", () => {
    mocks.graph = "work"
    setAgents([
      agent({ id: "main", kind: "main", name: "" }),
      agent({ id: "ops", kind: "chat", name: "Ops", mainThreadId: "ops-main" }),
      agent({ id: "custom", kind: "chat", name: "Custom", kgId: "other" }),
    ])
    const { container } = renderRail()
    const faces = () =>
      [...container.querySelectorAll(".studio-rail__agent .pixel-avatar")].map(
        (avatar) => avatar.getAttribute("data-pixel-face")
      )
    applyChatEmoteEvent("main", "", { mood: "sleepy" })
    applyChatEmoteEvent("ops-main", "", { mood: "sleepy" })
    applyChatEmoteEvent("custom", "work", { mood: "sleepy" })
    flush()
    expect.soft(faces()).toEqual(["calm", "calm", "calm"])
    applyChatEmoteEvent("main:work", "work", { mood: "celebrate" })
    applyChatEmoteEvent("ops-main", "work", { mood: "celebrate" })
    applyChatEmoteEvent("custom", "other", { mood: "celebrate" })
    flush()
    expect(faces()).toEqual(["joy", "joy", "joy"])
  })

  it.each([
    ["", "joy"],
    [undefined, "calm"],
  ] as const)(
    "reads Personal Main only for a resolved Personal scope (%s)",
    (scope, expected) => {
      mocks.graph = scope
      setAgents([agent({ id: "main", kind: "main", name: "" })])
      applyChatEmoteEvent("main", "", { mood: "celebrate" })
      const { container } = renderRail()
      expect(
        container.querySelector(".studio-rail__agent .pixel-avatar")
      ).toHaveAttribute("data-pixel-face", expected)
    }
  )

  it("keeps Main and custom agent moods live and scoped in the collapsed rail", () => {
    setAgents([
      agent({ id: "main:space-qa", kind: "main", name: "", kgId: "space-qa" }),
      agent({
        id: "romanee",
        kind: "chat",
        name: "Romanee",
        kgId: "space-qa",
        mainThreadId: "thread-romanee",
      }),
    ])
    const { container } = renderRail()
    const faces = () =>
      [...container.querySelectorAll(".studio-rail__agent .pixel-avatar")].map(
        (avatar) => avatar.getAttribute("data-pixel-face")
      )
    expect(faces()).toEqual(["calm", "calm"])

    applyChatEmoteEvent("main:space-qa", "another-space", { mood: "celebrate" })
    applyChatEmoteEvent("thread-romanee-side", "space-qa", {
      mood: "celebrate",
    })
    flush()
    expect(faces()).toEqual(["calm", "calm"])

    // Main has no explicit thread id; use its Space-scoped canonical fallback.
    applyChatEmoteEvent("main:space-qa", "space-qa", { mood: "celebrate" })
    applyChatEmoteEvent("thread-romanee", "space-qa", { mood: "sleepy" })
    flush()
    expect(faces()).toEqual(["joy", "sleepy"])
    applyChatEmoteEvent("thread-romanee", "space-qa", { mood: "celebrate" })
    flush()
    expect(faces()).toEqual(["joy", "joy"])
    resetChatEmotes()
    flush()
    expect(faces()).toEqual(["calm", "calm"])
  })

  it("keeps namesakes distinct across reorders and drops the suffix when unique", () => {
    const main = agent({ id: "main", kind: "main", name: "" })
    const first = agent({ id: "agent-111111", kind: "chat", name: "Ditto" })
    const second = agent({ id: "agent-222222", kind: "chat", name: "Ditto" })
    setAgents([main, first, second])
    renderRail()
    const button = (name: string) => screen.getByRole("button", { name })
    expect(button("Ditto · main")).toBeVisible()
    const original = button("Ditto · 111111")
    expect(button("Ditto · 222222")).toBeVisible()
    setAgents([main, second, first])
    expect(button("Ditto · 111111")).toBe(original)
    setAgents([main])
    expect(button("Ditto")).toBeVisible()
  })

  it("lists Ditto, the chat apps and the agents as named, badged icons", async () => {
    renderRail()
    const rail = screen.getByRole("navigation", { name: "Collapsed sidebar" })
    // Ditto leads, then the apps, then the agents and New agent.
    const names = within(rail)
      .getAllByRole("button")
      .map((button) => button.getAttribute("aria-label") ?? button.textContent)
    expect(names).toEqual([
      "Search",
      "New chat",
      "Tools",
      "Ditto, 120 unread messages",
      "Telegram, 98 unread messages",
      "GroupMe",
      "Romanee",
      "subnet, subnet needs 2 approvals",
      "New agent",
      "Account menu",
    ])
    // The visible badge caps at 99+; waiting on you outranks unread.
    const ditto = within(rail).getByRole("button", { name: /^Ditto/ })
    expect(ditto.querySelector(".studio-rail__badge")).toHaveTextContent("99+")
    const subnet = within(rail).getByRole("button", { name: /^subnet/ })
    const badge = subnet.querySelector(".studio-rail__badge")!
    expect(badge).toHaveAttribute("data-kind", "needs-you")
    expect(badge).toHaveTextContent("2")
    expect(
      within(rail)
        .getByRole("button", { name: "GroupMe" })
        .querySelector(".studio-rail__badge")
    ).toBeNull()
  })

  it("ignores a late private thread after a newer agent click", async () => {
    mocks.activeThreadId = "another-thread"
    const first = Promise.withResolvers<{ ok: Session }>()
    vi.mocked(ensureStudentPrivateThread)
      .mockReturnValueOnce(first.promise)
      .mockResolvedValueOnce({ ok: { id: "private-b" } as Session })
    renderRail(true)
    fireEvent.click(screen.getByRole("button", { name: "Romanee" }), {
      detail: 1,
    })
    fireEvent.click(screen.getByRole("button", { name: /^subnet/ }), {
      detail: 1,
    })
    await Promise.resolve()
    expect(mocks.openThread).toHaveBeenCalledExactlyOnceWith("private-b")
    first.resolve({ ok: { id: "private-a" } as Session })
    await first.promise
    expect(mocks.openThread).toHaveBeenCalledExactlyOnceWith("private-b")
    expect(mocks.focusMainInput).toHaveBeenCalledOnce()
  })

  it("ignores Enter carried back to an agent after Cancel", async () => {
    renderRail()
    const agent = screen.getByRole("button", { name: /^subnet/ })
    agent.focus()
    const held = { key: "Enter", repeat: true }
    expect(fireEvent.keyDown(agent, held)).toBe(false)
    expect(fireEvent.keyDown(agent, { ...held, keyCode: 229 })).toBe(true)
    expect(mocks.openThread).not.toHaveBeenCalled()
    fireEvent.keyUp(agent, { key: "Enter" })
    expect(fireEvent.keyDown(agent, { key: " " })).toBe(true)
    fireEvent.keyUp(agent, { key: " " })
    if (fireEvent.keyDown(agent, { key: "Enter" }))
      await fireEvent.click(agent, { detail: 0 })
    expect(mocks.openThread).toHaveBeenCalledExactlyOnceWith("thread-subnet")
  })

  it("marks the open agent and opens an agent where it left off", async () => {
    renderRail()
    const rail = screen.getByRole("navigation", { name: "Collapsed sidebar" })
    expect(
      within(rail).getByRole("button", { name: "Romanee" })
    ).toHaveAttribute("aria-current", "page")
    expect(
      within(rail).getByRole("button", { name: /^Ditto/ })
    ).not.toHaveAttribute("aria-current")

    await fireEvent.click(within(rail).getByRole("button", { name: /^subnet/ }))
    expect(mocks.openThread).toHaveBeenCalledWith("thread-subnet")
    await fireEvent.click(within(rail).getByRole("button", { name: /^Ditto/ }))
    expect(mocks.openMainAgent).toHaveBeenCalledOnce()
    await fireEvent.click(within(rail).getByRole("button", { name: "Search" }))
    expect(mocks.openQuickSearch).toHaveBeenCalledOnce()
    await fireEvent.click(
      within(rail).getByRole("button", { name: "New agent" })
    )
    expect(mocks.openNewAgent).toHaveBeenCalledOnce()
    // Code moved into the Tools launcher; the rail has no Code button.
    expect(within(rail).queryByRole("button", { name: "Code" })).toBeNull()
  })

  it("keeps Main unselected during a group chat and restores it on return", () => {
    // Opening a group clears the regular thread, just like personal Main.
    mocks.activeThreadId = null
    selectGroupChat("group:synthetic")
    flush()
    renderRail()
    const ditto = screen.getByRole("button", { name: /^Ditto/ })
    expect(ditto).not.toHaveAttribute("aria-current")
    expect(ditto.querySelector(".pixel-avatar--active")).toBeNull()

    clearActiveGroupChat()
    flush()
    expect(ditto).toHaveAttribute("aria-current", "page")
    expect(ditto.querySelector(".pixel-avatar--active")).not.toBeNull()
  })

  it("marks the chat app whose chat is open, as the pane does", () => {
    mocks.sessions = [{ id: "tg-chat", metadata: { provider: "telegram" } }]
    mocks.activeThreadId = "tg-chat"
    renderRail()
    const rail = screen.getByRole("navigation", { name: "Collapsed sidebar" })
    const telegram = within(rail).getByRole("button", { name: /^Telegram/ })
    expect(telegram).toHaveAttribute("aria-current", "page")
    expect(telegram.querySelector(".app-avatar")).toHaveAttribute("data-active")
    expect(
      within(rail).getByRole("button", { name: "GroupMe" })
    ).not.toHaveAttribute("aria-current")
    expect(
      within(rail).getByRole("button", { name: "Romanee" })
    ).not.toHaveAttribute("aria-current")
  })

  it("keeps student agent menus unavailable to both keyboard and pointer", () => {
    renderRail(true)
    const agent = screen.getByRole("button", { name: "Romanee" })
    expect(agent).not.toHaveAttribute("aria-keyshortcuts")
    expect(fireEvent.keyDown(agent, { key: "F10", shiftKey: true })).toBe(true)
    expect(fireEvent.contextMenu(agent)).toBe(false)
  })

  it("unfolds the pane onto a chat app's chats, which need its width", async () => {
    renderRail()
    await fireEvent.click(screen.getByRole("button", { name: /^Telegram/ }))
    expect(sidebarDrill()).toEqual({ kind: "app", provider: "telegram" })
    expect(mocks.openSidebar).toHaveBeenCalledOnce()
    expect(mocks.openPrimary).not.toHaveBeenCalled()
  })

  it("leaves Library for the chats before unfolding onto an app", async () => {
    // The pane lists an app's chats only on a chat surface; from Library the
    // unfolded pane would otherwise show Library's folders.
    mocks.surface = "files"
    renderRail()
    await fireEvent.click(screen.getByRole("button", { name: /^Telegram/ }))
    expect(mocks.openPrimary).toHaveBeenCalledWith("chats")
    expect(sidebarDrill()).toEqual({ kind: "app", provider: "telegram" })
    expect(mocks.openSidebar).toHaveBeenCalledOnce()
  })

  it("renews the page allowance for an equally sized cached Space, not a reorder", () => {
    const [space, setSpace] = createSignal("space-a")
    mocks.hasNextPage = true
    render(() => (
      <ShellNavigationContext
        value={{
          openSidebar: mocks.openSidebar,
          sidebarOpen: () => false,
          openQuickSearch: mocks.openQuickSearch,
        }}
      >
        <StudioRail
          studentKgID={space()}
          account={null}
          settingsNav={() => null}
        />
      </ShellNavigationContext>
    ))

    for (let i = 0; i < 6; i++) {
      setNearEnd(true)
      setNearEnd(false)
    }
    expect(mocks.fetchNextPage).toHaveBeenCalledTimes(6)
    setAgents([...mocks.agents()].reverse())
    setNearEnd(true)
    expect(mocks.fetchNextPage).toHaveBeenCalledTimes(6)
    setNearEnd(false)

    setSpace("space-b")
    setAgents(
      mocks.agents().map((row) => agent({ ...row, id: "other-" + row.id }))
    )
    setNearEnd(true)
    expect(mocks.fetchNextPage).toHaveBeenCalledTimes(7)
  })

  it("keeps built faces when activity reorders the directory", () => {
    const many = Array.from({ length: 30 }, (_, index) =>
      agent({ id: `agent-${index}`, kind: "chat", name: `Agent ${index}` })
    )
    setAgents([agent({ id: "main", kind: "main", name: "" }), ...many])
    renderRail()
    const faces = () =>
      [
        ...document.querySelectorAll<HTMLElement>(
          ".studio-rail__agent:not(.studio-rail__ditto)"
        ),
      ].map((element) => element.getAttribute("aria-label"))
    // The first slice is built; the rest wait for the rail to scroll.
    expect(faces()).toHaveLength(24)
    const before = new Set(faces())
    // Agent 28, not built yet, becomes the most recent.
    setAgents([
      agent({ id: "main", kind: "main", name: "" }),
      many[28],
      ...many.filter((_, index) => index !== 28),
    ])
    // Every face built before is still there; nothing was swapped out.
    expect(faces()).toHaveLength(24)
    expect(new Set(faces())).toEqual(before)
  })

  it("refocuses Retry when the first directory page fails again", async () => {
    const [failed, setFailed] = createSignal(true)
    mocks.directoryError = failed
    setAgents([])
    const page = Promise.withResolvers<void>()
    mocks.retry.mockReturnValueOnce(page.promise)
    renderRail()
    const retry = screen.getByRole("button", { name: /Try again/ })
    retry.focus()
    fireEvent.click(retry, { detail: 0 })
    setFailed(false)
    flush()
    expect(retry).not.toBeInTheDocument()
    setFailed(true)
    flush()
    page.resolve()
    await page.promise
    await new Promise(requestAnimationFrame)
    expect(screen.getByRole("button", { name: /Try again/ })).toHaveFocus()
  })

  it.each(["recover", "moved", "navigated", "unmounted", "pointer"])(
    "handles focus after directory retry (%s)",
    async (scenario) => {
      const [failed, setFailed] = createSignal(true)
      mocks.directoryError = failed
      const page = Promise.withResolvers<void>()
      mocks.retry.mockReturnValueOnce(page.promise)
      renderRail()
      const retry = screen.getByRole("button", { name: /Try again/ })
      retry.focus()
      fireEvent.click(retry, { detail: scenario === "pointer" ? 1 : 0 })
      const other = screen.getByRole("button", { name: "Search" })
      if (scenario === "moved") other.focus()
      if (scenario === "navigated") mocks.activeThreadId = "another-thread"
      if (scenario === "unmounted") cleanup()
      setFailed(false)
      flush()
      page.resolve()
      await page.promise
      await new Promise(requestAnimationFrame)
      expect(retry).not.toBeInTheDocument()
      if (scenario === "moved") expect(other).toHaveFocus()
      else if (scenario !== "recover") expect(document.body).toHaveFocus()
      else expect(screen.getByRole("button", { name: "Romanee" })).toHaveFocus()
    }
  )

  it.each([false, true])(
    "offers retry for a failed directory page on the rail (loaded=%s)",
    (loaded) => {
      mocks.directoryError = () => true
      mocks.hasNextPage = loaded
      if (!loaded) setAgents([])
      renderRail()
      setNearEnd(true)
      if (loaded)
        expect(screen.getByRole("button", { name: "Romanee" })).toBeVisible()
      expect(mocks.fetchNextPage).not.toHaveBeenCalled()
      fireEvent.click(screen.getByRole("button", { name: /Try again/ }))
      expect(mocks.retry).toHaveBeenCalledOnce()
    }
  )

  it("keeps reading ahead while the end stays in reach, including pages that land then", () => {
    const page = (from: number, to: number) =>
      Array.from({ length: to - from }, (_, offset) =>
        agent({
          id: `agent-${from + offset}`,
          kind: "chat",
          name: `Agent ${from + offset}`,
        })
      )
    const main = agent({ id: "main", kind: "main", name: "" })
    mocks.hasNextPage = true
    setAgents([main, ...page(0, 30)])
    renderRail()
    const faces = () =>
      document.querySelectorAll(".studio-rail__agent:not(.studio-rail__ditto)")
        .length
    expect(faces()).toBe(24)
    expect(mocks.fetchNextPage).not.toHaveBeenCalled()
    // Scrolled near the end: the loaded agents are built, then the next page
    // is read.
    setNearEnd(true)
    expect(faces()).toBe(30)
    expect(mocks.fetchNextPage).toHaveBeenCalledOnce()
    // The page lands while the end is still in reach; no new crossing
    // happens, and it is built anyway.
    setAgents([main, ...page(0, 60)])
    expect(faces()).toBe(60)

    // Another space's directory of the same size starts from the first
    // slice too, not the grown one.
    setNearEnd(false)
    setAgents([main, ...page(200, 260)])
    expect(faces()).toBe(24)

    // Another account's smaller directory starts from the first slice, not
    // the grown one.
    setAgents([main, ...page(100, 130)])
    expect(faces()).toBe(24)
  })

  it("keeps the selected agent avatar visible without disturbing badges", () => {
    claimPixelStage("romanee")
    renderRail()
    const rail = screen.getByRole("navigation", { name: "Collapsed sidebar" })
    const romanee = within(rail).getByRole("button", { name: "Romanee" })
    const ditto = within(rail).getByRole("button", { name: /^Ditto/ })
    expect(romanee).toHaveAttribute("aria-current", "page")
    expect(
      romanee.querySelector('[data-testid="sidebar-memory-orb"]')
    ).toBeNull()
    expect(
      romanee.querySelector(".pixel-avatar--active .pixel-avatar__svg")
    ).not.toBeNull()
    expect(ditto.querySelector('[data-testid="sidebar-memory-orb"]')).toBeNull()
    expect(ditto.querySelector(".studio-rail__badge")).toHaveTextContent("99+")

    // Switch stage & active thread to Main Ditto.
    cleanup()
    mocks.activeThreadId = "main"
    claimPixelStage("main")
    renderRail()
    const refreshedRail = screen.getByRole("navigation", {
      name: "Collapsed sidebar",
    })
    const activeDitto = within(refreshedRail).getByRole("button", {
      name: /^Ditto/,
    })
    expect(activeDitto).toHaveAttribute("aria-current", "page")
    expect(
      activeDitto.querySelector('[data-testid="sidebar-memory-orb"]')
    ).toBeNull()
    expect(
      activeDitto.querySelector(".pixel-avatar--active .pixel-avatar__svg")
    ).not.toBeNull()
    expect(activeDitto.querySelector(".studio-rail__badge")).toHaveTextContent(
      "99+"
    )
    expect(
      within(refreshedRail)
        .getByRole("button", { name: "Romanee" })
        .querySelector('[data-testid="sidebar-memory-orb"]')
    ).toBeNull()
  })

  it("shows Settings' sections in place of the agents while Settings is open", () => {
    mocks.surface = "settings"
    renderRail()
    const rail = screen.getByRole("navigation", { name: "Collapsed sidebar" })
    expect(
      within(rail).getByRole("tablist", { name: "Settings sections" })
    ).toBeInTheDocument()
    expect(within(rail).queryByRole("button", { name: /^Ditto/ })).toBeNull()
    expect(
      within(rail).getByRole("button", { name: "Account menu" })
    ).toBeVisible()
    expect(within(rail).getByRole("button", { name: "New chat" })).toBeVisible()
  })

  it("omits apps the user hid from the sidebar", () => {
    hideChatApp(messagingAppKey("groupme"))
    renderRail()
    const rail = screen.getByRole("navigation", { name: "Collapsed sidebar" })
    expect(
      within(rail).getByRole("button", { name: /^Telegram/ })
    ).toBeVisible()
    expect(within(rail).queryByRole("button", { name: "GroupMe" })).toBeNull()
  })

  it("renders apps in the user's persisted custom order", () => {
    setChatAppOrder([messagingAppKey("groupme"), messagingAppKey("telegram")])
    renderRail()
    const rail = screen.getByRole("navigation", { name: "Collapsed sidebar" })
    const appButtons = [...rail.querySelectorAll(".studio-rail__app")]
    expect(appButtons.map((btn) => btn.getAttribute("aria-label"))).toEqual([
      "GroupMe",
      "Telegram, 98 unread messages",
    ])
  })
  it("moves focus to the composer on a mouse click, not on Enter", () => {
    renderRail()
    const subnet = screen.getByRole("button", { name: /^subnet/ })
    fireEvent.click(subnet, { detail: 0 })
    expect(mocks.openThread).toHaveBeenLastCalledWith("thread-subnet")
    expect(mocks.focusMainInput).not.toHaveBeenCalled()
    fireEvent.click(subnet, { detail: 1 })
    expect(mocks.focusMainInput).toHaveBeenCalledTimes(1)
    fireEvent.click(screen.getByRole("button", { name: /^Ditto/ }), {
      detail: 1,
    })
    expect(mocks.openMainAgent).toHaveBeenCalledOnce()
    expect(mocks.focusMainInput).toHaveBeenCalledTimes(2)
  })
})
