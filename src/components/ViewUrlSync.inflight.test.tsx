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
import ViewUrlSync from "./ViewUrlSync"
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
// The real router commits a navigation in a transition, after navigate()
// returns. Hold each one until the test lands it, so a second open can start
// while the first location is still on its way (DITTO-2997).
const inFlight: string[] = []
const navigate = vi.fn((path: string | number) => {
  if (typeof path === "string") inFlight.push(path.split("?")[0])
})
const landNext = () => {
  const next = inFlight.shift()
  if (next === undefined) return
  setPathname(next)
  flush()
}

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
  inFlight.length = 0
})

afterEach(() => {
  cleanup()
  vi.unstubAllEnvs()
})

describe("ViewUrlSync with navigations still in flight", () => {
  it("keeps the URL on the chat opened last when two opens overlap", async () => {
    let surfaces!: ReturnType<typeof useSurfaceCoordinator>
    render(() => {
      surfaces = useSurfaceCoordinator()
      return <ViewUrlSync />
    })
    flush()
    expect(threadId()).toBe("research-main")
    const seen: (string | null)[] = []
    // Taylor's Main, then Dana's before Taylor's URL has landed.
    surfaces.openThread("main~a7aee21c")
    flush()
    surfaces.openThread("main~6271f499")
    flush()
    seen.push(threadId())
    // The router now commits both, in order.
    landNext()
    seen.push(threadId())
    landNext()
    seen.push(threadId())
    // Anything the URL writer issues after that lands too.
    for (let i = 0; i < 5 && inFlight.length > 0; i++) {
      landNext()
      seen.push(threadId())
    }
    await waitFor(() => expect(pathname()).toBe("/chat/main~6271f499"))
    expect(threadId()).toBe("main~6271f499")
    // Landing the first, stale URL must not reopen the chat left behind.
    expect(seen).not.toContain("main~a7aee21c")
  })

  it("still follows Back to a chat after its own writes have landed", async () => {
    let surfaces!: ReturnType<typeof useSurfaceCoordinator>
    render(() => {
      surfaces = useSurfaceCoordinator()
      return <ViewUrlSync />
    })
    flush()
    // Three quick opens: Taylor, Dana, Alex.
    surfaces.openThread("main~a7aee21c")
    flush()
    surfaces.openThread("main~6271f499")
    flush()
    surfaces.openThread("main~d9cb8bbf")
    flush()
    for (let i = 0; i < 6 && inFlight.length > 0; i++) landNext()
    await waitFor(() => expect(pathname()).toBe("/chat/main~d9cb8bbf"))
    expect(threadId()).toBe("main~d9cb8bbf")
    // Back to Dana's URL is the person's own navigation and opens Dana.
    setPathname("/chat/main~6271f499")
    flush()
    await waitFor(() => expect(threadId()).toBe("main~6271f499"))
  })
})
