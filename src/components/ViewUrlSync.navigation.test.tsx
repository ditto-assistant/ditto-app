/// <reference lib="dom" />
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@solidjs/testing-library"
import { QueryClient, QueryClientProvider } from "@tanstack/solid-query"
import { Route, Router, useNavigate } from "@solidjs/router"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { ThreadProvider } from "@/hooks/useThreads"
import {
  mainSurface,
  setMainSurface,
  setSettingsSurfaceTab,
  settingsSurfaceTab,
} from "@/hooks/useHomeScreen"
import ViewUrlSync from "./ViewUrlSync"

vi.mock("@/hooks/useAuth", () => ({
  useAuth: () => ({
    user: () => ({ uid: "user-1", emailVerified: true, providerData: [] }),
    isLoading: () => false,
    accountScopedStateVersion: () => 0,
  }),
}))
vi.mock("@/hooks/useActiveGraph", () => ({
  useActiveGraphKgID: () => () => "",
}))
vi.mock("@/lib/fetch", () => ({ fetchWithDittoHeaders: vi.fn() }))
vi.mock("@/lib/fetchDittoAPI", () => ({ fetchDittoAPIOrThrow: vi.fn() }))

let queryClient: QueryClient
beforeEach(() => {
  vi.stubEnv("VITE_SIMULATOR", "")
  delete window.__dittoInitialViewHydrated
  localStorage.clear()
  setMainSurface("new-chat")
  setSettingsSurfaceTab("general")
  queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  })
})
afterEach(() => {
  cleanup()
  queryClient.clear()
  vi.unstubAllEnvs()
})

function mountAt(path: string) {
  window.history.replaceState({}, "", path)
  const Harness = () => {
    const navigate = useNavigate()
    return (
      <main id="route-owner">
        <ViewUrlSync />
        <button onClick={() => navigate("/connections/mcp?graph=team")}>
          Open tools link
        </button>
        <button onClick={() => navigate("/ai/workflows?graph=team")}>
          Open workflow link
        </button>
      </main>
    )
  }
  return render(() => (
    <QueryClientProvider client={queryClient}>
      <ThreadProvider>
        <Router>
          <Route path="*" component={Harness} />
        </Router>
      </ThreadProvider>
    </QueryClientProvider>
  ))
}

describe("navigation URL integration", () => {
  it.each([
    ["/settings/models", "/ai/models", "ai", "models"],
    ["/settings/apps", "/connections/apps", "connections", "apps"],
    ["/settings/friends", "/friends", "friends", "general"],
    ["/settings/archived", "/chat/archive", "archived", "general"],
    ["/agents", "/files/tasks", "agent-tasks", "general"],
  ] as const)(
    "hydrates %s before reflecting canonical ownership",
    async (legacy, canonical, surface, tab) => {
      mountAt(`${legacy}?graph=team`)
      await waitFor(() => expect(window.location.pathname).toBe(canonical))
      expect(window.location.search).toBe("?graph=team")
      expect(mainSurface()).toBe(surface)
      expect(settingsSurfaceTab()).toBe(tab)
    }
  )

  it("restores pushed links with Back and Forward without remounting the route", async () => {
    const { container } = mountAt("/ai/models?graph=team")
    await waitFor(() => expect(mainSurface()).toBe("ai"))
    const owner = container.querySelector("#route-owner")
    fireEvent.click(screen.getByText("Open tools link"))
    await waitFor(() => expect(mainSurface()).toBe("connections"))
    fireEvent.click(screen.getByText("Open workflow link"))
    await waitFor(() => expect(settingsSurfaceTab()).toBe("workflows"))
    window.history.back()
    await waitFor(() => expect(mainSurface()).toBe("connections"))
    expect(settingsSurfaceTab()).toBe("mcp")
    window.history.forward()
    await waitFor(() => expect(mainSurface()).toBe("ai"))
    expect(settingsSurfaceTab()).toBe("workflows")
    expect(window.location.search).toBe("?graph=team")
    expect(container.querySelector("#route-owner")).toBe(owner)
  })
})
