import { render, waitFor } from "@solidjs/testing-library"
import { batch, createSignal } from "solid-js"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { mainSurface, setMainSurface } from "@/hooks/useHomeScreen"
import {
  clearPendingAgentThread,
  pendingAgentThread,
} from "@/hooks/usePendingAgentThread"
import { useSurfaceCoordinator } from "@/hooks/useSurfaceCoordinator"
import ViewUrlSync from "./ViewUrlSync"

const [pathname, setPathname] = createSignal("/chat/research-main")
const [threadId, setThreadId] = createSignal<string | null>(null)
const navigate = vi.fn((path: string) => setPathname(path.split("?")[0]))

vi.mock("@solidjs/router", () => ({
  useLocation: () => ({
    get pathname() {
      return pathname()
    },
    search: "?graph=team-space",
  }),
  useNavigate: () => navigate,
}))

vi.mock("@/hooks/useThreads", () => ({
  useThreads: () => ({
    activeThreadId: threadId,
    setActiveThreadId: (id: string | null) => {
      setThreadId(id)
      if (id !== null) clearPendingAgentThread()
    },
  }),
}))

beforeEach(() => {
  vi.stubEnv("VITE_SIMULATOR", "")
  batch(() => {
    setMainSurface("new-chat")
    setThreadId(null)
    clearPendingAgentThread()
    setPathname("/chat/research-main")
  })
  navigate.mockClear()
})

afterEach(() => vi.unstubAllEnvs())

describe("ViewUrlSync", () => {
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
    await waitFor(() => expect(pendingAgentThread()?.agentId).toBe("main"))
  })
})
