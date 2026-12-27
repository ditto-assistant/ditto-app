import { cleanup, render, waitFor } from "@solidjs/testing-library"
import { createSignal, flush } from "solid-js"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import {
  mainSurface,
  setMainSurface,
  settingsSurfaceTab,
} from "@/hooks/useHomeScreen"
import {
  clearPendingAgentThread,
  pendingAgentThread,
  startNewAgentThread,
} from "@/hooks/usePendingAgentThread"
import { useSurfaceCoordinator } from "@/hooks/useSurfaceCoordinator"
import type { BeforeLeaveEventArgs } from "@solidjs/router"
import { registerSurfaceLeaveGuard } from "@/lib/surfaceLeaveGuard"
import { surfaceNavigationRequests } from "@/lib/surfaceNavigation"
import ViewUrlSync, { preAuthPageView } from "./ViewUrlSync"
import {
  cardSurfaceView,
  showCards,
  showChat,
} from "@/components/files/cardSurfaceState"

const [pathname, setPathname] = createSignal("/chat/research-main")
const [search, setSearch] = createSignal("?graph=team-space")
const [hash, setHash] = createSignal("")
const [authPending, setAuthPending] = createSignal(false)
const [signedIn, setSignedIn] = createSignal(true)
const [emailVerified, setEmailVerified] = createSignal(true)
const [tokenRevision, setTokenRevision] = createSignal(0)
const [threadId, setThreadId] = createSignal<string | null>(null)
let beforeLeave: (event: BeforeLeaveEventArgs) => void
// A numeric delta is a history traversal (ViewUrlSync pops its own Settings
// entry with navigate(-1)); it does not move this mocked location.
const navigate = vi.fn((path: string | number) => {
  if (typeof path === "string") setPathname(path.split("?")[0])
})

vi.mock("@solidjs/router", () => ({
  useLocation: () => ({
    get pathname() {
      return pathname()
    },
    get search() {
      return search()
    },
    get hash() {
      return hash()
    },
  }),
  useNavigate: () => navigate,
  useBeforeLeave: (listener: typeof beforeLeave) => {
    beforeLeave = listener
  },
}))

vi.mock("@/hooks/useAuth", () => ({
  useAuth: () => ({
    isLoading: authPending,
    user: () =>
      signedIn()
        ? {
            uid: "user-1",
            emailVerified: emailVerified(),
            providerData: [{ providerId: "password" }],
            tokenRevision: tokenRevision(),
          }
        : null,
  }),
}))

vi.mock("@/hooks/useThreads", () => ({
  useThreads: () => ({
    activeThreadId: threadId,
    sidebarAgents: () => [],
    sessions: () => [],
    setActiveThreadId: (id: string | null) => {
      setThreadId(id)
      flush()
      if (id !== null) clearPendingAgentThread()
      flush()
    },
  }),
}))

vi.mock("@/hooks/useActiveGraph", () => ({
  useActiveGraphKgID: () => () => "",
}))

beforeEach(() => {
  vi.stubEnv("VITE_SIMULATOR", "")
  delete window.__dittoInitialViewHydrated
  {
    setSearch("?graph=team-space")
    flush()
    setHash("")
    flush()
    setAuthPending(false)
    flush()
    setSignedIn(true)
    flush()
    setEmailVerified(true)
    flush()
    showChat()
    flush()
    setMainSurface("new-chat")
    flush()
    setThreadId(null)
    flush()
    clearPendingAgentThread()
    flush()
    setPathname("/chat/research-main")
    flush()
  }
  navigate.mockClear()
})

afterEach(() => {
  cleanup()
  vi.unstubAllEnvs()
})

describe("ViewUrlSync", () => {
  it("keeps the same pending draft through token refresh and transient auth loading", () => {
    setPathname("/")
    flush()
    setSearch("")
    flush()
    render(() => <ViewUrlSync />)
    const initial = pendingAgentThread()
    setTokenRevision(1)
    flush()
    expect(pendingAgentThread()).toBe(initial)
    setMainSurface("new-chat")
    startNewAgentThread({ agentId: "research", agentName: "Research" })
    flush()
    const chosen = pendingAgentThread()
    navigate.mockClear()
    setTokenRevision(2)
    flush()
    setAuthPending(true)
    flush()
    setAuthPending(false)
    flush()
    expect(pendingAgentThread()).toBe(chosen)
    flush()
    expect(mainSurface()).toBe("new-chat")
    flush()
    expect(navigate).not.toHaveBeenCalled()
  })

  it.each(["/"])(
    "opens %s directly in Main chat without creating a draft or announcing navigation on launch",
    (path) => {
      const beforeNav = surfaceNavigationRequests()
      setPathname(path)
      flush()
      setSearch("")
      flush()
      render(() => <ViewUrlSync />)
      // Main launch has no pending agent target and does not create a server thread.
      flush()
      expect(pendingAgentThread()).toBeNull()
      flush()
      expect(threadId()).toBeNull()
      flush()
      expect(mainSurface()).toBe("chat")
      flush()
      expect(pathname()).toBe("/chat")
      expect(surfaceNavigationRequests()).toBe(beforeNav)
    }
  )

  it.each(["", "?graph=team-space", "?graph=main", "?graph="])(
    "keeps explicit /chat%s on its existing Main (DITTO-1771)",
    (query) => {
      setPathname("/chat")
      flush()
      setSearch(query)
      flush()
      render(() => <ViewUrlSync />)
      flush()
      expect(pendingAgentThread()).toBeNull()
      flush()
      expect(mainSurface()).toBe("chat")
      flush()
      expect(threadId()).toBeNull()
      flush()
      expect(pathname()).toBe("/chat")
    }
  )

  it("waits for verified auth before choosing a default", () => {
    setPathname("/")
    flush()
    setSearch("")
    flush()
    setAuthPending(true)
    flush()
    render(() => <ViewUrlSync />)
    flush()
    expect(pendingAgentThread()).toBeNull()
    setSignedIn(false)
    flush()
    setAuthPending(false)
    flush()
    expect(pendingAgentThread()).toBeNull()
    setEmailVerified(false)
    flush()
    setSignedIn(true)
    flush()
    expect(pendingAgentThread()).toBeNull()
    expect(window.__dittoInitialViewHydrated).not.toBe(true)
    setEmailVerified(true)
    flush()
    expect(pendingAgentThread()).toBeNull()
    expect(mainSurface()).toBe("chat")
    expect(window.__dittoInitialViewHydrated).toBe(true)
  })

  // DITTO-3825: the shell paints before the saved sign-in is restored. A page
  // link must not show Main Ditto in that window.
  it.each([
    ["/settings/workflows", "settings"],
    ["/files", "files"],
    ["/files/memories", "files"],
  ] as const)(
    "shows %s before sign-in is restored instead of the chat",
    (path, surface) => {
      const original = window.location.pathname + window.location.search
      window.history.replaceState(null, "", path)
      try {
        setPathname(path)
        flush()
        setSearch("")
        flush()
        setMainSurface("chat")
        flush()
        setAuthPending(true)
        flush()
        render(() => <ViewUrlSync />)
        flush()
        expect(mainSurface()).toBe(surface)
        if (path === "/settings/workflows")
          expect(settingsSurfaceTab()).toBe("workflows")
        expect(navigate).not.toHaveBeenCalled()
        expect(window.__dittoInitialViewHydrated).not.toBe(true)
        setAuthPending(false)
        flush()
        expect(mainSurface()).toBe(surface)
        expect(window.__dittoInitialViewHydrated).toBe(true)
      } finally {
        window.history.replaceState(null, "", original)
      }
    }
  )

  it("leaves chat links on the chat while sign-in is restored", () => {
    const original = window.location.pathname + window.location.search
    window.history.replaceState(null, "", "/chat/research-main")
    try {
      setMainSurface("chat")
      flush()
      setAuthPending(true)
      flush()
      render(() => <ViewUrlSync />)
      flush()
      expect(mainSurface()).toBe("chat")
      expect(threadId()).toBeNull()
    } finally {
      window.history.replaceState(null, "", original)
    }
  })

  it("only seeds plain page links before sign-in", () => {
    expect(preAuthPageView("/settings/workflows", "")?.surface).toBe("settings")
    expect(preAuthPageView("/files/memories", "")).not.toBeNull()
    expect(preAuthPageView("/", "")).toBeNull()
    expect(preAuthPageView("/chat", "")).toBeNull()
    expect(preAuthPageView("/chat/abc", "")).toBeNull()
    expect(preAuthPageView("/settings/apps/slack", "")).toBeNull()
    expect(preAuthPageView("/messages/telegram", "")).toBeNull()
    expect(preAuthPageView("/files", "?sidebar=open")).toBeNull()
    expect(preAuthPageView("/files/memories/topic", "")).toBeNull()
    expect(preAuthPageView("/not-a-page", "")).toBeNull()
  })

  it("does not turn later directory navigation into another launch, including remounts", () => {
    setSearch("")
    flush()
    setPathname("/")
    flush()
    let surfaces!: ReturnType<typeof useSurfaceCoordinator>
    const first = render(() => {
      surfaces = useSurfaceCoordinator()
      return <ViewUrlSync />
    })
    const pending = pendingAgentThread()
    first.unmount()
    const second = render(() => <ViewUrlSync />)
    flush()
    expect(pendingAgentThread()).toBe(pending)
    surfaces.openThread("existing")
    surfaces.openChatDirectory()
    flush()
    expect(pendingAgentThread()).toBeNull()
    second.unmount()
    render(() => <ViewUrlSync />)
    flush()
    expect(pendingAgentThread()).toBeNull()
    flush()
    expect(mainSurface()).toBe("new-chat")
  })

  it.each(["/", "/chat"])(
    "preserves an already chosen draft target and open notifications on %s",
    (path) => {
      setSearch("")
      flush()
      setPathname(path)
      flush()
      startNewAgentThread({ agentId: "research", agentName: "Research" })
      flush()
      showCards()
      flush()
      render(() => <ViewUrlSync />)
      flush()
      expect(pendingAgentThread()?.agentId).toBe("research")
      flush()
      expect(cardSurfaceView()).toBe("cards")
    }
  )

  it.each(["/"])("uses the same launch default for simulator %s", (path) => {
    vi.stubEnv("VITE_SIMULATOR", "true")
    setPathname(path)
    flush()
    setSearch("?shell=v2&snapshotTheme=light")
    flush()
    render(() => <ViewUrlSync />)
    flush()
    expect(pendingAgentThread()).toBeNull()
    expect(mainSurface()).toBe("chat")
    flush()
    expect(navigate).not.toHaveBeenCalled()
    setMainSurface("files")
    flush()
    expect(mainSurface()).toBe("files")
    flush()
    expect(navigate).not.toHaveBeenCalled()
  })

  it("leaves simulator snapshots to their controller", () => {
    vi.stubEnv("VITE_SIMULATOR", "true")
    setPathname("/")
    flush()
    setSearch("?snapshot=settings:general")
    flush()
    setMainSurface("settings")
    flush()
    render(() => <ViewUrlSync />)
    flush()
    expect(pendingAgentThread()).toBeNull()
    flush()
    expect(mainSurface()).toBe("settings")
    flush()
    expect(navigate).not.toHaveBeenCalled()
  })

  it.each([
    ["/chat/existing", "chat", "existing"],
    ["/chat/main", "chat", "main"],
    ["/settings/models", "settings", null],
    ["/files", "files", null],
    ["/files/graph", "files", null],
    ["/temporary", "temporary", null],
  ])("preserves explicit launch %s", (path, surface, id) => {
    setPathname(path!)
    flush()
    setSearch("")
    flush()
    render(() => <ViewUrlSync />)
    flush()
    expect(mainSurface()).toBe(surface)
    flush()
    expect(threadId()).toBe(id)
    flush()
    expect(pendingAgentThread()).toBeNull()
  })

  // Customize was folded into Settings (DITTO-2472). Every old link opens the
  // same page in Settings and replaces the URL with its /settings home, so
  // bookmarks keep working and Back does not bounce through the old path.
  it.each([
    ["/ai", "settings", "instructions", "/settings/instructions"],
    ["/ai/apps", "settings", "apps", "/settings/apps"],
    ["/ai/models", "settings", "models", "/settings/models"],
    ["/ai/agents", "settings", "agents", "/settings/agents"],
    ["/ai/workflows", "settings", "workflows", "/settings/workflows"],
    ["/ai/groups", "settings", "groups", "/settings/groups"],
    ["/connections", "settings", "apps", "/settings/apps"],
    ["/connections/models", "settings", "models", "/settings/models"],
    ["/connections/mcp", "settings", "mcp", "/settings/mcp"],
    ["/customize", "settings", "instructions", "/settings/instructions"],
    ["/customize/models", "settings", "models", "/settings/models"],
    ["/customize/mcp", "settings", "mcp", "/settings/mcp"],
    // An unknown page under a retired prefix still lands in Settings.
    ["/customize/nope", "settings", "instructions", "/settings/instructions"],
    // DITTO-2126
    ["/connections/secrets", "settings", "secrets", "/settings/secrets"],
    ["/connections/storage", "settings", "storage", "/settings/storage"],
    ["/connections/hippius", "settings", "storage", "/settings/storage"],
    // DITTO-2127
    ["/settings/api-keys", "settings", "models", "/settings/models"],
    // DITTO-2124
    [
      "/connections/ditto-code",
      "settings",
      "ditto-code",
      "/settings/ditto-code",
    ],
    ["/connections/teleport", "settings", "teleport", "/settings/teleport"],
    ["/ai/teleport", "settings", "teleport", "/settings/teleport"],
    // MCP split in two (DITTO-2524); /settings/mcp stays MCP servers.
    ["/settings/mcp-keys", "settings", "ditto-mcp", "/settings/ditto-mcp"],
    ["/settings/use-ditto", "settings", "ditto-mcp", "/settings/ditto-mcp"],
    ["/settings/mcp-servers", "settings", "mcp", "/settings/mcp"],
  ])("redirects %s to the page's home", (path, surface, tab, canonical) => {
    setPathname(path!)
    flush()
    setSearch("")
    flush()
    render(() => <ViewUrlSync />)
    flush()
    expect(mainSurface()).toBe(surface)
    expect(settingsSurfaceTab()).toBe(tab)
    expect(navigate).toHaveBeenCalledWith(canonical, { replace: true })
    expect(pathname()).toBe(canonical)
  })

  it("preserves the chosen agent when reflecting a new-chat URL", async () => {
    let surfaces!: ReturnType<typeof useSurfaceCoordinator>
    render(() => {
      surfaces = useSurfaceCoordinator()
      return <ViewUrlSync />
    })
    flush()
    expect(threadId()).toBe("research-main")

    surfaces.openNewChat({ agentId: "research", agentName: "Research" })
    await waitFor(() => expect(pathname()).toBe("/"))
    flush()
    expect(pendingAgentThread()).toEqual({
      agentId: "research",
      agentName: "Research",
    })
    flush()
    // A new entry, written to the address bar at once; the router follows
    // by replacing that same entry (DITTO-2997).
    expect(window.location.pathname + window.location.search).toBe(
      "/?graph=team-space"
    )
    expect(navigate).toHaveBeenLastCalledWith("/?graph=team-space", {
      replace: true,
    })
    flush()
    expect(mainSurface()).toBe("new-chat")
  })

  it("still applies incoming deep links and browser navigation after reflection", async () => {
    let surfaces!: ReturnType<typeof useSurfaceCoordinator>
    render(() => {
      surfaces = useSurfaceCoordinator()
      return <ViewUrlSync />
    })
    flush()
    expect(threadId()).toBe("research-main")
    surfaces.openNewChat({ agentId: "research", agentName: "Research" })
    await waitFor(() => expect(pathname()).toBe("/"))
    setPathname("/chat/other-chat")
    flush()
    await waitFor(() => expect(threadId()).toBe("other-chat"))
    flush()
    expect(pendingAgentThread()).toBeNull()
    setPathname("/")
    flush()
    await waitFor(() => expect(mainSurface()).toBe("new-chat"))
    flush()
    expect(pendingAgentThread()).toBeNull()
  })

  it("lets an empty-Main user return to Main without a draft taking over", async () => {
    setPathname("/chat")
    flush()
    let surfaces!: ReturnType<typeof useSurfaceCoordinator>
    // An empty personal Main opened on the chat surface.
    setMainSurface("chat")
    flush()
    render(() => {
      surfaces = useSurfaceCoordinator()
      return <ViewUrlSync />
    })
    flush()
    expect(mainSurface()).toBe("chat")
    surfaces.openChatDirectory()
    flush()
    expect(mainSurface()).toBe("new-chat")
    flush()
    expect(pendingAgentThread()).toBeNull()
    surfaces.openPrimary("chats")
    flush()
    expect(mainSurface()).toBe("chat")
    flush()
    expect(pendingAgentThread()).toBeNull()
  })
})

describe("To-dos", () => {
  const open = (search: string) => {
    let surfaces!: ReturnType<typeof useSurfaceCoordinator>
    setPathname("/todos")
    setSearch(search)
    flush()
    render(() => {
      surfaces = useSurfaceCoordinator()
      return <ViewUrlSync />
    })
    flush()
    return surfaces
  }

  it("opens a to-do link in the shell with its query intact", () => {
    open("?space=app_a_b&issue=ENG-2")
    expect(mainSurface()).toBe("todos")
    expect(navigate).not.toHaveBeenCalled()
  })

  it("drops the to-do query but keeps the Space when leaving", () => {
    const surfaces = open("?space=app_a_b&issue=ENG-2&graph=team")
    surfaces.openFriends()
    flush()
    expect(navigate.mock.lastCall?.[0]).toBe("/friends?graph=team")
  })
})

describe("Memory graph topic (DITTO-3164)", () => {
  it("keeps the open topic on the graph and drops it when leaving", () => {
    let surfaces!: ReturnType<typeof useSurfaceCoordinator>
    setPathname("/files/graph")
    setSearch("?topic=2&graph=team")
    flush()
    render(() => {
      surfaces = useSurfaceCoordinator()
      return <ViewUrlSync />
    })
    flush()
    expect(navigate).not.toHaveBeenCalled()
    surfaces.openFriends()
    flush()
    expect(navigate.mock.lastCall?.[0]).toBe("/friends?graph=team")
  })
})

describe("guarded router history", () => {
  // Review on #3934: while our own pop out of Settings is pending, only the
  // first Back (ours) skips the leave guard. A second Back the user presses
  // in that window must still be asked about unsaved changes.
  // Review on #3934: when another guard already prevented our own pop, the
  // one-shot bypass must be spent, not left for the user's next Back.
  it("spends the bypass when another guard prevented its own pop", async () => {
    setPathname("/settings/models")
    flush()
    setSearch("")
    flush()
    window.history.replaceState(
      { _depth: 1, dittoSettingsReturn: "/chat/research-main" },
      ""
    )
    render(() => <ViewUrlSync />)
    flush()
    setThreadId("research-main")
    flush()
    setMainSurface("chat")
    flush()
    await waitFor(() => expect(navigate).toHaveBeenCalledWith(-1))
    const asked = vi.fn(async () => true)
    const unregister = registerSurfaceLeaveGuard({
      shouldBlock: () => true,
      beforeLeave: asked,
    })
    const event = (prevented: boolean) => ({
      to: -1,
      from: {
        pathname: pathname(),
        search: search(),
        hash: "",
        state: null,
        key: "old",
        query: {},
      },
      options: {},
      defaultPrevented: prevented,
      preventDefault: vi.fn(),
      retry: vi.fn(),
    })
    try {
      // Our pop, already stopped by another handler.
      beforeLeave(event(true))
      flush()
      // The user's next Back must meet the guard.
      const users = event(false)
      beforeLeave(users)
      flush()
      expect(users.preventDefault).toHaveBeenCalledOnce()
      await waitFor(() => expect(asked).toHaveBeenCalledOnce())
    } finally {
      unregister()
      window.history.replaceState(null, "")
    }
  })

  it("lets only its own pending pop out of Settings skip the leave guard", async () => {
    setPathname("/settings/models")
    flush()
    setSearch("")
    flush()
    window.history.replaceState(
      { _depth: 1, dittoSettingsReturn: "/chat/research-main" },
      ""
    )
    render(() => <ViewUrlSync />)
    flush()
    expect(mainSurface()).toBe("settings")
    setThreadId("research-main")
    flush()
    setMainSurface("chat")
    flush()
    await waitFor(() => expect(navigate).toHaveBeenCalledWith(-1))
    const asked = vi.fn(async () => true)
    const unregister = registerSurfaceLeaveGuard({
      shouldBlock: () => true,
      beforeLeave: asked,
    })
    const event = () => ({
      to: -1,
      from: {
        pathname: pathname(),
        search: search(),
        hash: "",
        state: null,
        key: "old",
        query: {},
      },
      options: {},
      defaultPrevented: false,
      preventDefault: vi.fn(),
      retry: vi.fn(),
    })
    try {
      const ours = event()
      beforeLeave(ours)
      flush()
      expect(ours.preventDefault).not.toHaveBeenCalled()
      expect(asked).not.toHaveBeenCalled()
      const users = event()
      beforeLeave(users)
      flush()
      expect(users.preventDefault).toHaveBeenCalledOnce()
      await waitFor(() => expect(asked).toHaveBeenCalledOnce())
    } finally {
      unregister()
      window.history.replaceState(null, "")
    }
  })

  it.each([false, true])(
    "keeps URL and thread stable until browser Back is allowed (%s)",
    async (allowed) => {
      render(() => <ViewUrlSync />)
      let resolve!: (value: boolean) => void
      const pending = new Promise<boolean>((done) => {
        resolve = done
      })
      const unregister = registerSurfaceLeaveGuard({
        shouldBlock: () => true,
        beforeLeave: () => pending,
      })
      const retry = vi.fn(() => setPathname("/files"))
      const preventDefault = vi.fn()
      try {
        beforeLeave({
          to: -1,
          from: {
            pathname: pathname(),
            search: search(),
            hash: "",
            state: null,
            key: "old",
            query: {},
          },
          options: {},
          defaultPrevented: false,
          preventDefault,
          retry,
        })
        flush()
        expect(preventDefault).toHaveBeenCalledOnce()
        flush()
        expect(pathname()).toBe("/chat/research-main")
        flush()
        expect(threadId()).toBe("research-main")
        flush()
        expect(navigate).not.toHaveBeenCalled()
        resolve(allowed)
        await pending
        flush()
        expect(retry).toHaveBeenCalledTimes(allowed ? 1 : 0)
        if (allowed) {
          flush()
          expect(retry).toHaveBeenCalledWith(true)
          flush()
          expect(pathname()).toBe("/files")
          flush()
          expect(mainSurface()).toBe("files")
        } else {
          flush()
          expect(pathname()).toBe("/chat/research-main")
          flush()
          expect(threadId()).toBe("research-main")
          flush()
          expect(navigate).not.toHaveBeenCalled()
        }
      } finally {
        unregister()
      }
    }
  )

  it("replays only the latest Back or link intent after a pending save", async () => {
    render(() => <ViewUrlSync />)
    let resolve!: (value: boolean) => void
    const pending = new Promise<boolean>((done) => {
      resolve = done
    })
    const before = vi.fn(() => pending)
    const unregister = registerSurfaceLeaveGuard({
      shouldBlock: () => true,
      beforeLeave: before,
    })
    const first = vi.fn()
    const latest = vi.fn()
    const event = {
      from: {
        pathname: pathname(),
        search: search(),
        hash: "",
        state: null,
        key: "old",
        query: {},
      },
      options: {},
      defaultPrevented: false,
      preventDefault: vi.fn(),
    }
    try {
      beforeLeave({ ...event, to: -1, retry: first })
      beforeLeave({ ...event, to: "/settings/apps", retry: latest })
      flush()
      expect(before).toHaveBeenCalledOnce()
      resolve(true)
      await pending
      flush()
      expect(first).not.toHaveBeenCalled()
      flush()
      expect(latest).toHaveBeenCalledWith(true)
    } finally {
      unregister()
    }
  })
})
