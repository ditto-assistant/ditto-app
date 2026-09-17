/// <reference lib="dom" />
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@solidjs/testing-library"
import { QueryClient, QueryClientProvider } from "@tanstack/solid-query"
import { Route, Router } from "@solidjs/router"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import ViewUrlSync from "@/components/ViewUrlSync"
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
  fetchDittoAPIOrThrow: vi.fn(),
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
          <Router>
            <Route
              path="*"
              component={() => (
                <GraphParamProvider>
                  <Harness />
                </GraphParamProvider>
              )}
            />
          </Router>
        </ThreadProvider>
      </QueryClientProvider>
    ))

    await waitFor(() => {
      expect(activeGraphAlias()).toBe("omniaura/feedback-triager-51e1d2")
      expect(activeThreadId?.()).toBe("external:feedback-triage-946a6b9b")
    })

    fireEvent.click(screen.getByRole("button", { name: "Switch to main" }))

    // The reset must happen in the same event as the graph navigation. If the
    // stale id survives until router effects run, ViewUrlSync can reflect it
    // back into `/chat/:threadId` before the new pathname hydrates.
    expect(activeThreadId?.()).toBeNull()
    await waitFor(() => expect(activeGraphAlias()).toBe("main"))
    expect(window.location.pathname).toBe("/chat")
    expect(window.location.search).toBe("")
  })

  it("redirects the legacy Graphs settings path to Groups", async () => {
    window.history.replaceState({}, "", "/settings/graphs?graph=main")

    render(() => (
      <QueryClientProvider client={queryClient}>
        <ThreadProvider>
          <Router>
            <Route path="*" component={() => <ViewUrlSync />} />
          </Router>
        </ThreadProvider>
      </QueryClientProvider>
    ))

    await waitFor(() =>
      expect(window.location.pathname).toBe("/settings/dittos")
    )
    expect(window.location.search).toBe("?graph=main")
  })
})
