import { cleanup, render, waitFor } from "@solidjs/testing-library"
import { batch, createEffect, createSignal } from "solid-js"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { mainSurface, setMainSurface } from "@/hooks/useHomeScreen"
import {
  clearPendingAgentThread,
  pendingAgentThread,
  startNewAgentThread,
} from "@/hooks/usePendingAgentThread"
import { useSurfaceCoordinator } from "@/hooks/useSurfaceCoordinator"
import ViewUrlSync from "./ViewUrlSync"
import { shouldActivateV2Onboarding } from "@/components/v2/v2OnboardingState"
import {
  showV2Cards,
  showV2Chat,
  v2CardSurfaceView,
} from "@/components/v2/v2CardSurfaceState"

const [pathname, setPathname] = createSignal("/chat/research-main")
const [search, setSearch] = createSignal("?graph=team-space")
const [hash, setHash] = createSignal("")
const [authPending, setAuthPending] = createSignal(false)
const [signedIn, setSignedIn] = createSignal(true)
const [emailVerified, setEmailVerified] = createSignal(true)
const [tokenRevision, setTokenRevision] = createSignal(0)
const [threadId, setThreadId] = createSignal<string | null>(null)
const navigate = vi.fn((path: string) => setPathname(path.split("?")[0]))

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
}))

vi.mock("@/hooks/useAuth", () => ({
  useAuth: () => ({
    isLoading: authPending,
    user: () =>
      signedIn()
        ? {
            uid: "user-1",
            emailVerified: emailVerified(),
            providerData: [],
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
      if (id !== null) clearPendingAgentThread()
    },
  }),
}))

vi.mock("@/hooks/useActiveGraph", () => ({
  useActiveGraphKgID: () => () => "",
}))

beforeEach(() => {
  vi.stubEnv("VITE_SIMULATOR", "")
  delete window.__dittoInitialViewHydrated
  batch(() => {
    setSearch("?graph=team-space")
    setHash("")
    setAuthPending(false)
    setSignedIn(true)
    setEmailVerified(true)
    showV2Chat()
    setMainSurface("new-chat")
    setThreadId(null)
    clearPendingAgentThread()
    setPathname("/chat/research-main")
  })
  navigate.mockClear()
})

afterEach(() => {
  cleanup()
  vi.unstubAllEnvs()
})

describe("ViewUrlSync", () => {
  it("keeps the same pending draft through token refresh and transient auth loading", () => {
    setPathname("/")
    setSearch("")
    render(() => <ViewUrlSync />)
    const initial = pendingAgentThread()
    setTokenRevision(1)
    expect(pendingAgentThread()).toBe(initial)
    startNewAgentThread({ agentId: "research", agentName: "Research" })
    const chosen = pendingAgentThread()
    setTokenRevision(2)
    setAuthPending(true)
    setAuthPending(false)
    expect(pendingAgentThread()).toBe(chosen)
    expect(mainSurface()).toBe("new-chat")
    expect(navigate).not.toHaveBeenCalled()
  })

  it.each(["/", "/chat", "/chat/"])(
    "opens %s as a local Main child draft on launch",
    (path) => {
      setPathname(path)
      setSearch("")
      render(() => <ViewUrlSync />)
      expect(pendingAgentThread()).toEqual({
        agentId: "main",
        agentName: "Main Ditto",
      })
      expect(threadId()).toBeNull()
      expect(mainSurface()).toBe("new-chat")
      expect(pathname()).toBe("/")
    }
  )

  it.each(["?graph=team-space", "?graph=main", "?graph="])(
    "keeps explicit /chat%s on its existing Main",
    (query) => {
      setPathname("/chat")
      setSearch(query)
      render(() => <ViewUrlSync />)
      expect(pendingAgentThread()).toBeNull()
      expect(mainSurface()).toBe("chat")
    }
  )

  it("waits for verified auth before choosing a default", () => {
    setPathname("/")
    setSearch("")
    setAuthPending(true)
    render(() => <ViewUrlSync />)
    expect(pendingAgentThread()).toBeNull()
    setSignedIn(false)
    setAuthPending(false)
    expect(pendingAgentThread()).toBeNull()
    setEmailVerified(false)
    setSignedIn(true)
    expect(pendingAgentThread()).toBeNull()
    setEmailVerified(true)
    expect(pendingAgentThread()?.agentId).toBe("main")
  })

  it("does not turn later directory navigation into another launch, including remounts", () => {
    setSearch("")
    setPathname("/")
    let surfaces!: ReturnType<typeof useSurfaceCoordinator>
    const first = render(() => {
      surfaces = useSurfaceCoordinator()
      return <ViewUrlSync />
    })
    const pending = pendingAgentThread()
    first.unmount()
    const second = render(() => <ViewUrlSync />)
    expect(pendingAgentThread()).toBe(pending)
    surfaces.openThread("existing")
    surfaces.openChatDirectory()
    expect(pendingAgentThread()).toBeNull()
    second.unmount()
    render(() => <ViewUrlSync />)
    expect(pendingAgentThread()).toBeNull()
    expect(mainSurface()).toBe("new-chat")
  })

  it("preserves an already chosen draft target and open notifications", () => {
    setSearch("")
    setPathname("/")
    startNewAgentThread({ agentId: "research", agentName: "Research" })
    showV2Cards()
    render(() => <ViewUrlSync />)
    expect(pendingAgentThread()?.agentId).toBe("research")
    expect(v2CardSurfaceView()).toBe("cards")
  })

  it.each(["/", "/chat"])(
    "uses the same launch default for simulator %s",
    (path) => {
      vi.stubEnv("VITE_SIMULATOR", "true")
      setPathname(path)
      setSearch("?shell=v2&snapshotTheme=light")
      render(() => <ViewUrlSync />)
      expect(pendingAgentThread()?.agentId).toBe("main")
      expect(navigate).not.toHaveBeenCalled()
      setMainSurface("files")
      expect(mainSurface()).toBe("files")
      expect(navigate).not.toHaveBeenCalled()
    }
  )

  it("leaves simulator snapshots to their controller", () => {
    vi.stubEnv("VITE_SIMULATOR", "true")
    setPathname("/")
    setSearch("?snapshot=settings:general")
    setMainSurface("settings")
    render(() => <ViewUrlSync />)
    expect(pendingAgentThread()).toBeNull()
    expect(mainSurface()).toBe("settings")
    expect(navigate).not.toHaveBeenCalled()
  })

  it.each([
    ["/chat/existing", "chat", "existing"],
    ["/chat/main", "chat", "main"],
    ["/settings/models", "settings", null],
    ["/files", "files", null],
    ["/files/graph", "memories", null],
    ["/temporary", "temporary", null],
  ])("preserves explicit launch %s", (path, surface, id) => {
    setPathname(path!)
    setSearch("")
    render(() => <ViewUrlSync />)
    expect(mainSurface()).toBe(surface)
    expect(threadId()).toBe(id)
    expect(pendingAgentThread()).toBeNull()
  })

  it("preserves the chosen agent when reflecting a new-chat URL", async () => {
    let surfaces!: ReturnType<typeof useSurfaceCoordinator>
    render(() => {
      surfaces = useSurfaceCoordinator()
      return <ViewUrlSync />
    })
    expect(threadId()).toBe("research-main")

    surfaces.openNewChat({ agentId: "research", agentName: "Research" })
    await waitFor(() => expect(pathname()).toBe("/"))
    expect(pendingAgentThread()).toEqual({
      agentId: "research",
      agentName: "Research",
    })
    expect(navigate).toHaveBeenLastCalledWith("/?graph=team-space", {
      replace: true,
    })
    expect(mainSurface()).toBe("new-chat")
  })

  it("still applies incoming deep links and browser navigation after reflection", async () => {
    let surfaces!: ReturnType<typeof useSurfaceCoordinator>
    render(() => {
      surfaces = useSurfaceCoordinator()
      return <ViewUrlSync />
    })
    expect(threadId()).toBe("research-main")
    surfaces.openNewChat({ agentId: "research", agentName: "Research" })
    await waitFor(() => expect(pathname()).toBe("/"))
    setPathname("/chat/other-chat")
    await waitFor(() => expect(threadId()).toBe("other-chat"))
    expect(pendingAgentThread()).toBeNull()
    setPathname("/")
    await waitFor(() => expect(mainSurface()).toBe("new-chat"))
    expect(pendingAgentThread()).toBeNull()
  })

  it("lets an empty-Main user return to the agent directory without onboarding or a draft taking over", async () => {
    setPathname("/chat")
    let surfaces!: ReturnType<typeof useSurfaceCoordinator>
    render(() => {
      surfaces = useSurfaceCoordinator()
      createEffect(() => {
        if (
          shouldActivateV2Onboarding({
            uid: "fresh-user",
            isPersonalMain: !threadId() && !pendingAgentThread(),
            surface: mainSurface(),
            authPending: false,
            historyPending: false,
            historyError: false,
            messageCount: 0,
          })
        ) {
          setMainSurface("chat")
        }
      })
      return <ViewUrlSync />
    })
    expect(mainSurface()).toBe("chat")
    surfaces.openChatDirectory()
    await waitFor(() => expect(pathname()).toBe("/"))
    expect(mainSurface()).toBe("new-chat")
    expect(pendingAgentThread()).toBeNull()
    surfaces.openPrimary("chats")
    expect(mainSurface()).toBe("new-chat")
    expect(pendingAgentThread()).toBeNull()
  })
})
