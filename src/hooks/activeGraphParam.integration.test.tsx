/// <reference lib="dom" />
import { TestRouter } from "@/test/renderWithRouter"
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@solidjs/testing-library"
import { QueryClient, QueryClientProvider } from "@tanstack/solid-query"

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import type { ChatAgent } from "@/api/chatAgents"
import ViewUrlSync from "@/components/ViewUrlSync"
import { setSidebarDrill, sidebarDrill } from "@/components/shell/agentPane"
import { ThreadProvider, useThreads } from "@/hooks/useThreads"
import {
  activeGraphAlias,
  GraphParamProvider,
  setActiveGraphAlias,
} from "./activeGraphParam"

vi.mock("@/hooks/useAuth", () => ({
  useAuth: () => ({
    user: () => ({
      uid: "routing-test-user",
      emailVerified: true,
      providerData: [],
    }),
    isLoading: () => false,
    accountScopedStateVersion: () => 0,
  }),
}))

vi.mock("@/hooks/useActiveGraph", () => ({
  useActiveGraphKgID: () => () => "",
}))

vi.mock("@/lib/fetch", () => ({
  fetchWithDittoHeaders: vi.fn(),
}))

vi.mock("@/lib/fetchDittoAPI", () => ({
  fetchDittoAPIOrThrow: vi.fn(() => new Promise(() => {})),
}))

describe("graph switch routing", () => {
  let queryClient: QueryClient

  beforeEach(() => {
    delete window.__dittoInitialViewHydrated
    window.history.replaceState(
      {},
      "",
      "/chat/external%3Afeedback-triage-946a6b9b?graph=omniaura%2Ffeedback-triager-51e1d2"
    )
    queryClient = new QueryClient({
      defaultOptions: {
        queries: { retry: false },
        mutations: { retry: false },
      },
    })
  })

  afterEach(() => {
    cleanup()
    queryClient.clear()
  })

  it("does not restore the previous graph's thread after switching graphs", async () => {
    let activeThreadId: (() => string | null) | undefined

    const Harness = () => {
      activeThreadId = useThreads().activeThreadId
      return (
        <>
          <ViewUrlSync />
          <button type="button" onClick={() => setActiveGraphAlias("main")}>
            Switch to main
          </button>
        </>
      )
    }

    render(() => (
      <QueryClientProvider client={queryClient}>
        <ThreadProvider>
          <TestRouter
            routes={[
              {
                path: "*",
                component: () => (
                  <GraphParamProvider>
                    <Harness />
                  </GraphParamProvider>
                ),
              },
            ]}
          />
        </ThreadProvider>
      </QueryClientProvider>
    ))

    await waitFor(() => {
      expect(activeGraphAlias()).toBe("omniaura/feedback-triager-51e1d2")
      expect(activeThreadId?.()).toBe("external:feedback-triage-946a6b9b")
    })

    fireEvent.click(screen.getByRole("button", { name: "Switch to main" }))

    // Router navigation may commit asynchronously. Graph projection and the
    // destination selection must agree as soon as the new graph is applied.
    await waitFor(() => expect(activeGraphAlias()).toBe("main"))
    expect(activeThreadId?.()).toBeNull()
    expect(window.location.pathname).toBe("/chat")
    expect(window.location.search).toBe("")
  })

  it.each([false, true])(
    "keeps graph and thread intact while guarded switch waits (%s)",
    async (allowed) => {
      let activeThreadId: (() => string | null) | undefined

      const Harness = () => {
        activeThreadId = useThreads().activeThreadId
        return (
          <>
            <ViewUrlSync />
            <button type="button" onClick={() => setActiveGraphAlias("main")}>
              Switch to main
            </button>
          </>
        )
      }

      render(() => (
        <QueryClientProvider client={queryClient}>
          <ThreadProvider>
            <TestRouter
              routes={[
                {
                  path: "*",
                  component: () => (
                    <GraphParamProvider>
                      <Harness />
                    </GraphParamProvider>
                  ),
                },
              ]}
            />
          </ThreadProvider>
        </QueryClientProvider>
      ))

      await waitFor(() => {
        expect(activeGraphAlias()).toBe("omniaura/feedback-triager-51e1d2")
        expect(activeThreadId?.()).toBe("external:feedback-triage-946a6b9b")
      })

      const { registerSurfaceLeaveGuard } =
        await import("@/lib/surfaceLeaveGuard")
      let resolve!: (value: boolean) => void
      const pending = new Promise<boolean>((done) => {
        resolve = done
      })
      const unregister = registerSurfaceLeaveGuard({
        shouldBlock: () => true,
        beforeLeave: () => pending,
      })
      try {
        fireEvent.click(screen.getByRole("button", { name: "Switch to main" }))
        expect(activeThreadId?.()).toBe("external:feedback-triage-946a6b9b")
        expect(activeGraphAlias()).toBe("omniaura/feedback-triager-51e1d2")
        expect(window.location.pathname).toContain("external")
        resolve(allowed)
        await pending
        if (allowed) {
          await waitFor(() => expect(activeGraphAlias()).toBe("main"))
          expect(activeThreadId?.()).toBeNull()
          expect(window.location.pathname).toBe("/chat")
        } else {
          expect(activeThreadId?.()).toBe("external:feedback-triage-946a6b9b")
          expect(activeGraphAlias()).toBe("omniaura/feedback-triager-51e1d2")
        }
      } finally {
        unregister()
      }
    }
  )

  it("redirects the legacy Graphs settings path to Groups", async () => {
    window.history.replaceState({}, "", "/settings/graphs?graph=main")

    render(() => (
      <QueryClientProvider client={queryClient}>
        <ThreadProvider>
          <TestRouter
            routes={[{ path: "*", component: () => <ViewUrlSync /> }]}
          />
        </ThreadProvider>
      </QueryClientProvider>
    ))

    await waitFor(() =>
      expect(window.location.pathname).toBe("/settings/groups")
    )
    expect(window.location.search).toBe("?graph=main")
  })

  it("closes an agent's drill-in on a switch, but not an app's (DITTO-2802)", async () => {
    const Harness = () => (
      <>
        <ViewUrlSync />
        <button type="button" onClick={() => setActiveGraphAlias("main")}>
          Switch to main
        </button>
        <button
          type="button"
          onClick={() =>
            setActiveGraphAlias("omniaura/feedback-triager-51e1d2")
          }
        >
          Switch back
        </button>
      </>
    )
    render(() => (
      <QueryClientProvider client={queryClient}>
        <ThreadProvider>
          <TestRouter
            routes={[
              {
                path: "*",
                component: () => (
                  <GraphParamProvider>
                    <Harness />
                  </GraphParamProvider>
                ),
              },
            ]}
          />
        </ThreadProvider>
      </QueryClientProvider>
    ))
    await waitFor(() =>
      expect(activeGraphAlias()).toBe("omniaura/feedback-triager-51e1d2")
    )
    const agent: ChatAgent = {
      id: "external:feedback-triage-946a6b9b",
      kind: "chat",
      name: "Feedback triage",
      mainThreadId: "external:feedback-triage-946a6b9b",
      kgId: "app_feedback_triager",
      status: "active",
      pinned: false,
      threadCount: 3,
      lastActivityAt: null,
      metadata: {},
      connections: [],
    }
    try {
      setSidebarDrill({ kind: "agent", agent })
      fireEvent.click(screen.getByRole("button", { name: "Switch to main" }))
      await waitFor(() => expect(activeGraphAlias()).toBe("main"))
      // The pane is back on the new space's agents, not the old agent's chats.
      expect(sidebarDrill()).toBeNull()

      setSidebarDrill({ kind: "app", provider: "telegram" })
      fireEvent.click(screen.getByRole("button", { name: "Switch back" }))
      await waitFor(() =>
        expect(activeGraphAlias()).toBe("omniaura/feedback-triager-51e1d2")
      )
      expect(sidebarDrill()).toEqual({ kind: "app", provider: "telegram" })
    } finally {
      setSidebarDrill(null)
    }
  })

  it("preserves mobile nav history state and replaces in place on mobile space switch", async () => {
    const {
      markMobileHomeHistoryEntry,
      mobileNavRoleFromState,
      setMobileNavDisabledForDesktop,
    } = await import("@/lib/mobileHomeHistory")
    setMobileNavDisabledForDesktop(false)
    window.history.replaceState({}, "", "/chat")
    markMobileHomeHistoryEntry()
    const startLength = window.history.length

    render(() => (
      <QueryClientProvider client={queryClient}>
        <ThreadProvider>
          <TestRouter
            routes={[
              {
                path: "*",
                component: () => (
                  <GraphParamProvider>
                    <ViewUrlSync />
                    <button
                      type="button"
                      onClick={() => setActiveGraphAlias("legal-a1b2c3")}
                    >
                      Switch to legal
                    </button>
                  </GraphParamProvider>
                ),
              },
            ]}
          />
        </ThreadProvider>
      </QueryClientProvider>
    ))

    await waitFor(() => expect(activeGraphAlias()).toBe("main"))
    fireEvent.click(screen.getByRole("button", { name: "Switch to legal" }))
    await waitFor(() => expect(activeGraphAlias()).toBe("legal-a1b2c3"))
    expect(mobileNavRoleFromState(window.history.state)).toBe("home")
    expect(window.history.length).toBe(startLength)
  })

  it("does not reflect optimistic agent ids into history and normalizes stale optimistic URLs", async () => {
    window.history.replaceState({}, "", "/chat/optimistic-agent%3Astale-123")
    let activeThreadId: (() => string | null) | undefined
    let setActiveThreadId: ((id: string | null) => void) | undefined
    const Harness = () => {
      const threads = useThreads()
      activeThreadId = threads.activeThreadId
      setActiveThreadId = threads.setActiveThreadId
      return <ViewUrlSync />
    }

    render(() => (
      <QueryClientProvider client={queryClient}>
        <ThreadProvider>
          <TestRouter
            routes={[
              {
                path: "*",
                component: () => (
                  <GraphParamProvider>
                    <Harness />
                  </GraphParamProvider>
                ),
              },
            ]}
          />
        </ThreadProvider>
      </QueryClientProvider>
    ))

    // Stale optimistic URL normalizes back to /chat with null activeThreadId.
    await waitFor(() => expect(window.location.pathname).toBe("/chat"))
    expect(activeThreadId?.()).toBeNull()

    // Setting an optimistic id in-app does not push an optimistic URL.
    setActiveThreadId?.("optimistic-agent:in-flight-456")
    await Promise.resolve()
    expect(window.location.pathname).toBe("/chat")
  })
})
