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
// Solid Router commits a navigation to history only when its transition
// settles. Hold every one until the test lands it: a tab whose frames are
// throttled, or whose data is slow, holds them just as long (DITTO-2997).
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
  window.history.replaceState(null, "", "/chat/research-main?graph=team-space")
})

afterEach(() => {
  cleanup()
  vi.unstubAllEnvs()
})

const TAYLOR = "main~a7aee21c"
const DANA = "main~6271f499"
const ALEX = "main~d9cb8bbf"
const addressBar = () => window.location.pathname

function mount() {
  let surfaces!: ReturnType<typeof useSurfaceCoordinator>
  render(() => {
    surfaces = useSurfaceCoordinator()
    return <ViewUrlSync />
  })
  flush()
  return surfaces
}

describe("ViewUrlSync writes the selected chat to the address bar at once", () => {
  it("follows rapid switching right after load while the router holds every commit", () => {
    const surfaces = mount()
    for (const agent of [TAYLOR, DANA, ALEX, DANA]) {
      surfaces.openThread(agent)
      flush()
      // Never a click behind: the bar names the agent on screen.
      expect(threadId()).toBe(agent)
      expect(addressBar()).toBe(`/chat/${agent}`)
    }
    // The router follows each one by replacing that entry, adding none.
    expect(navigate).toHaveBeenLastCalledWith(
      `/chat/${DANA}?graph=team-space`,
      {
        replace: true,
      }
    )
  })

  it("writes a switch back to a chat whose own write is still held", () => {
    const surfaces = mount()
    surfaces.openThread(TAYLOR)
    flush()
    surfaces.openThread(DANA)
    flush()
    surfaces.openThread(TAYLOR)
    flush()
    expect(addressBar()).toBe(`/chat/${TAYLOR}`)
    expect(threadId()).toBe(TAYLOR)
  })

  it("opens the agent a cold deep link names, and moves the bar on the first switch", () => {
    setPathname(`/chat/${DANA}`)
    flush()
    window.history.replaceState(null, "", `/chat/${DANA}?graph=team-space`)
    const surfaces = mount()
    expect(threadId()).toBe(DANA)
    surfaces.openThread(ALEX)
    flush()
    expect(addressBar()).toBe(`/chat/${ALEX}`)
  })

  it.each([TAYLOR, DANA, ALEX])(
    "reloading /chat/%s opens that agent",
    (agent) => {
      setPathname(`/chat/${agent}`)
      flush()
      window.history.replaceState(null, "", `/chat/${agent}?graph=team-space`)
      mount()
      expect(threadId()).toBe(agent)
      expect(navigate).not.toHaveBeenCalled()
    }
  )

  it("opens the chat Back returns to, though its own write never landed", async () => {
    const surfaces = mount()
    surfaces.openThread(TAYLOR)
    flush()
    surfaces.openThread(DANA)
    flush()
    expect(addressBar()).toBe(`/chat/${DANA}`)
    // Back: the browser moves first; the router then reports the entry.
    const popped = new Promise((resolve) =>
      window.addEventListener("popstate", resolve, { once: true })
    )
    window.history.back()
    await popped
    expect(addressBar()).toBe(`/chat/${TAYLOR}`)
    setPathname(addressBar())
    flush()
    await waitFor(() => expect(threadId()).toBe(TAYLOR))
  })

  it("does not let a hash-only Back misread a later write as a traversal", () => {
    const surfaces = mount()
    surfaces.openThread(TAYLOR)
    flush()
    landNext()
    // Back/Forward between entries that differ only by hash: the path
    // effect never sees it.
    window.dispatchEvent(new PopStateEvent("popstate"))
    surfaces.openThread(DANA)
    flush()
    surfaces.openThread(ALEX)
    flush()
    // Dana's write lands after Alex was chosen: it is stale, not a link.
    landNext()
    expect(threadId()).toBe(ALEX)
    expect(addressBar()).toBe(`/chat/${ALEX}`)
  })

  it("lets the router push when the immediate write fails", () => {
    const surfaces = mount()
    surfaces.openThread(TAYLOR)
    flush()
    landNext()
    navigate.mockClear()
    const push = vi
      .spyOn(window.history, "pushState")
      .mockImplementationOnce(() => {
        throw new DOMException("too many calls", "SecurityError")
      })
    surfaces.openThread(DANA)
    flush()
    push.mockRestore()
    expect(threadId()).toBe(DANA)
    // Nothing was written, so the router must add the entry, not replace
    // Taylor's: Back still returns to Taylor.
    expect(navigate).toHaveBeenLastCalledWith(
      `/chat/${DANA}?graph=team-space`,
      { replace: false }
    )
  })
})
