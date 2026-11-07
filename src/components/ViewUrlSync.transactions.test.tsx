/// <reference lib="dom" />
import type { RouteSectionProps } from "@solidjs/router"
import { TestRouter } from "@/test/renderWithRouter"
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@solidjs/testing-library"
import { QueryClient, QueryClientProvider } from "@tanstack/solid-query"
import { useNavigate } from "@solidjs/router"
import { onSettled } from "solid-js"
import { afterEach, beforeEach, expect, it, vi } from "vitest"
import { ThreadProvider, useThreads } from "@/hooks/useThreads"
import {
  filesMemoryView,
  filesRouteState,
  mainSurface,
  requestFriends,
  setFilesMemoryView,
  setFilesRouteState,
  setMainSurface,
  setSettingsSurfaceTab,
} from "@/hooks/useHomeScreen"
import { useSurfaceCoordinator } from "@/hooks/useSurfaceCoordinator"
import {
  activeGraphAlias,
  canonicalizeActiveGraphAlias,
  GraphParamProvider,
  setActiveGraphAlias,
} from "@/hooks/activeGraphParam"
import { parsePathToView } from "@/lib/viewRoutes"
import {
  captureWebPushLaunchTap,
  takeWebPushLaunchTap,
  WEB_PUSH_CLICK_PARAM,
} from "@/lib/webPush"
import { pendingAgentThread } from "@/hooks/usePendingAgentThread"
import ViewUrlSync from "@/components/ViewUrlSync"

const authLoading = vi.hoisted(() => ({ set: (_loading: boolean) => {} }))
vi.mock("@/hooks/useAuth", async () => {
  const { createSignal } = await import("solid-js")
  const [isLoading, setLoading] = createSignal(false)
  authLoading.set = setLoading
  return {
    useAuth: () => ({
      user: () => ({ uid: "audit", emailVerified: true, providerData: [] }),
      isLoading,
      accountScopedStateVersion: () => 0,
    }),
  }
})
vi.mock("@/hooks/useActiveGraph", () => ({
  useActiveGraphKgID: () => () => "",
}))
vi.mock("@/lib/fetch", () => ({ fetchWithDittoHeaders: vi.fn() }))
vi.mock("@/lib/fetchDittoAPI", () => ({
  fetchDittoAPIOrThrow: vi.fn(() => new Promise(() => {})),
}))

let client: QueryClient
let thread: () => string | null
beforeEach(() => {
  vi.stubEnv("VITE_SIMULATOR", "")
  delete window.__dittoInitialViewHydrated
  authLoading.set(false)
  localStorage.clear()
  setMainSurface("new-chat")
  setSettingsSurfaceTab("general")
  client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
})
afterEach(() => {
  cleanup()
  client.clear()
  vi.unstubAllEnvs()
})

// Stands in for WebPushLaunchTap: routes the launch tap on mount, after
// ViewUrlSync, the way a friend-request tap does.
const LaunchTap = () => {
  onSettled(() => {
    if (takeWebPushLaunchTap()) requestFriends()
  })
  return null
}

function mount(path: string, launchTap = false) {
  window.history.replaceState({ _depth: window.history.length - 1 }, "", path)
  // What src/index.jsx does before the app renders.
  if (launchTap) captureWebPushLaunchTap()
  const Harness = () => {
    const surface = useSurfaceCoordinator()
    const navigate = useNavigate()
    thread = useThreads().activeThreadId
    return (
      <>
        <ViewUrlSync />
        {launchTap && <LaunchTap />}
        <button
          onClick={() =>
            surface.openNewChat({ agentId: "research", agentName: "Research" })
          }
        >
          New research chat
        </button>
        <button onClick={() => surface.openPrimary("files")}>Folders</button>
        <button onClick={() => surface.openPrimary("ai")}>AI</button>
        <button onClick={() => setActiveGraphAlias("team-b")}>Memory B</button>
        <button onClick={() => navigate("/chat/shared-thread?graph=team-b")}>
          Other graph same thread URL
        </button>
        <button onClick={() => navigate("/chat/different-thread?graph=team-b")}>
          Other graph different thread URL
        </button>
        <button onClick={() => setFilesMemoryView("list")}>
          Memory folder
        </button>
        <button
          onClick={() =>
            setFilesRouteState({
              category: "images",
              artifactId: "image/1",
              ownerAgentId: "agent-a",
            })
          }
        >
          Open image
        </button>
        <button
          onClick={() => canonicalizeActiveGraphAlias("team-new", "team-a")}
        >
          Rename alias
        </button>
      </>
    )
  }
  render(() => (
    <QueryClientProvider client={client}>
      <ThreadProvider>
        <TestRouter
          routes={[
            {
              path: "/",
              component: (props: RouteSectionProps) => (
                <GraphParamProvider>{props.children}</GraphParamProvider>
              ),
              children: [{ path: "*", component: Harness }],
            },
          ]}
        />
      </ThreadProvider>
    </QueryClientProvider>
  ))
}

it("pushes deliberate coordinator destinations and restores them with browser history", async () => {
  mount("/chat/starting-thread?graph=team-a")
  await waitFor(() => expect(thread()).toBe("starting-thread"))
  const before = window.history.length
  fireEvent.click(screen.getByText("Folders"))
  await waitFor(() => expect(window.location.pathname).toBe("/files"))
  fireEvent.click(screen.getByText("AI"))
  // Customize opens on Instructions, the first tab of its Ditto group
  // (DITTO-2122).
  await waitFor(() => expect(window.location.pathname).toBe("/ai/instructions"))
  expect(window.history.length).toBe(before + 2)
  window.history.back()
  await waitFor(() => expect(mainSurface()).toBe("files"))
  window.history.back()
  await waitFor(() => expect(mainSurface()).toBe("chat"))
  expect(thread()).toBe("starting-thread")
  window.history.forward()
  await waitFor(() => expect(mainSurface()).toBe("files"))
})

it("lets a tapped web push route a cold launch and keeps the tap out of the URL", async () => {
  const tap = { id: "n-1", data: { type: "friend_request" } }
  // In the app the tap routes on mount, before auth settles and the startup
  // path is hydrated; that hydration must not put the launch surface back.
  authLoading.set(true)
  mount(
    `/?${WEB_PUSH_CLICK_PARAM}=${encodeURIComponent(JSON.stringify(tap))}`,
    true
  )
  expect(window.location.search).toBe("")
  expect(mainSurface()).toBe("friends")
  authLoading.set(false)
  await waitFor(() => expect(window.location.pathname).toBe("/friends"))
  expect(mainSurface()).toBe("friends")
  // Neither the launch view nor a later reflection puts the tap back.
  await new Promise((resolve) => setTimeout(resolve, 50))
  expect(window.location.search).toBe("")
  expect(mainSurface()).toBe("friends")
})

it("preserves Archive when changing Memory", async () => {
  mount("/chat/archive?graph=team-a")
  await waitFor(() => expect(mainSurface()).toBe("archived"))
  fireEvent.click(screen.getByText("Memory B"))
  await waitFor(() => expect(activeGraphAlias()).toBe("team-b"))
  expect(window.location.pathname).toBe("/chat/archive")
  expect(mainSurface()).toBe("archived")
})

it("hydrates the requested thread on query-only graph navigation", async () => {
  mount("/chat/shared-thread?graph=team-a")
  await waitFor(() => expect(thread()).toBe("shared-thread"))
  fireEvent.click(screen.getByText("Other graph same thread URL"))
  await waitFor(() => expect(activeGraphAlias()).toBe("team-b"))
  expect(thread()).toBe("shared-thread")
  expect(window.location.pathname).toBe("/chat/shared-thread")
  window.history.back()
  await waitFor(() => expect(activeGraphAlias()).toBe("team-a"))
  expect(thread()).toBe("shared-thread")
  window.history.forward()
  await waitFor(() => expect(activeGraphAlias()).toBe("team-b"))
  expect(thread()).toBe("shared-thread")
})

it("recovers from malformed percent encoding without throwing", () => {
  expect(parsePathToView("/chat/%E0%A4%A").threadId).toBeNull()
})

it("checks a pushed link changing both graph and thread", async () => {
  mount("/chat/shared-thread?graph=team-a")
  await waitFor(() => expect(thread()).toBe("shared-thread"))
  fireEvent.click(screen.getByText("Other graph different thread URL"))
  await waitFor(() => expect(activeGraphAlias()).toBe("team-b"))
  await waitFor(() =>
    expect({
      thread: thread(),
      path: window.location.pathname,
      graph: activeGraphAlias(),
    }).toEqual({
      thread: "different-thread",
      path: "/chat/different-thread",
      graph: "team-b",
    })
  )
})

it("canonicalizes an authorized alias rename without clearing the thread or adding history", async () => {
  mount("/chat/research?graph=team-a")
  await waitFor(() => expect(thread()).toBe("research"))
  const before = window.history.length
  fireEvent.click(screen.getByText("Rename alias"))
  await waitFor(() => expect(activeGraphAlias()).toBe("team-new"))
  expect(thread()).toBe("research")
  expect(window.location.pathname).toBe("/chat/research")
  expect(window.history.length).toBe(before)
})

it("does not canonicalize a stale resolver result after the graph changed", async () => {
  mount("/chat/research?graph=team-b")
  await waitFor(() => expect(thread()).toBe("research"))
  fireEvent.click(screen.getByText("Rename alias"))
  expect(activeGraphAlias()).toBe("team-b")
  expect(thread()).toBe("research")
})

it("keeps graph, thread and URL when incoming navigation is cancelled", async () => {
  mount("/chat/shared-thread?graph=team-a")
  await waitFor(() => expect(thread()).toBe("shared-thread"))
  const { registerSurfaceLeaveGuard } = await import("@/lib/surfaceLeaveGuard")
  let finish!: (allow: boolean) => void
  const decision = new Promise<boolean>((resolve) => {
    finish = resolve
  })
  const unregister = registerSurfaceLeaveGuard({
    shouldBlock: () => true,
    beforeLeave: () => decision,
  })
  try {
    fireEvent.click(screen.getByText("Other graph different thread URL"))
    expect(thread()).toBe("shared-thread")
    expect(activeGraphAlias()).toBe("team-a")
    finish(false)
    await decision
    expect(window.location.pathname).toBe("/chat/shared-thread")
    expect(activeGraphAlias()).toBe("team-a")
    expect(thread()).toBe("shared-thread")
  } finally {
    unregister()
  }
})

it("preserves file category and owner-qualified artifact through history and incoming links", async () => {
  mount("/files/audio?artifact=recording&owner=agent-b&graph=team-a")
  await waitFor(() =>
    expect(filesRouteState()).toEqual({
      category: "audio",
      artifactId: "recording",
      ownerAgentId: "agent-b",
    })
  )
  fireEvent.click(screen.getByText("Open image"))
  await waitFor(() => expect(window.location.pathname).toBe("/files/images"))
  expect(new URLSearchParams(window.location.search).get("artifact")).toBe(
    "image/1"
  )
  window.history.back()
  await waitFor(() => expect(filesRouteState().category).toBe("audio"))
  expect(filesRouteState().artifactId).toBe("recording")
  fireEvent.click(screen.getByText("Memory B"))
  await waitFor(() => expect(activeGraphAlias()).toBe("team-b"))
  expect(filesRouteState()).toEqual({
    category: "audio",
    artifactId: null,
    ownerAgentId: null,
  })
})

it("cancels browser Back without changing the current destination", async () => {
  mount("/chat/shared-thread?graph=team-a")
  await waitFor(() => expect(thread()).toBe("shared-thread"))
  fireEvent.click(screen.getByText("Other graph different thread URL"))
  await waitFor(() => expect(thread()).toBe("different-thread"))
  const { registerSurfaceLeaveGuard } = await import("@/lib/surfaceLeaveGuard")
  let finish!: (allow: boolean) => void
  const decision = new Promise<boolean>((resolve) => {
    finish = resolve
  })
  const asked = vi.fn(() => decision)
  const unregister = registerSurfaceLeaveGuard({
    shouldBlock: () => true,
    beforeLeave: asked,
  })
  try {
    window.history.back()
    await waitFor(() => expect(asked).toHaveBeenCalled())
    finish(false)
    await decision
    await waitFor(() =>
      expect(window.location.pathname).toBe("/chat/different-thread")
    )
    expect(activeGraphAlias()).toBe("team-b")
    expect(thread()).toBe("different-thread")
  } finally {
    unregister()
  }
})

it("gives the embedded Memory folder a stable URL and restores its graph subview", async () => {
  mount("/files/graph?graph=team-a")
  await waitFor(() => expect(mainSurface()).toBe("files"))
  expect(filesMemoryView()).toBe("graph")
  setFilesMemoryView("list")
  await waitFor(() => expect(window.location.pathname).toBe("/files/memories"))
  window.history.back()
  await waitFor(() => expect(filesMemoryView()).toBe("graph"))
})

it("hydrates an approved incoming link without asking the editor twice", async () => {
  mount("/chat/shared-thread?graph=team-a")
  await waitFor(() => expect(thread()).toBe("shared-thread"))
  const { registerSurfaceLeaveGuard } = await import("@/lib/surfaceLeaveGuard")
  const asked = vi.fn(async () => true)
  const unregister = registerSurfaceLeaveGuard({
    shouldBlock: () => true,
    beforeLeave: asked,
  })
  try {
    fireEvent.click(screen.getByText("Other graph different thread URL"))
    await waitFor(() => expect(thread()).toBe("different-thread"))
    expect(window.location.pathname).toBe("/chat/different-thread")
    expect(activeGraphAlias()).toBe("team-b")
    expect(asked).toHaveBeenCalledTimes(1)
  } finally {
    unregister()
  }
})

it("preserves the unsent agent target during an authorized graph alias rename", async () => {
  mount("/chat/research?graph=team-a")
  await waitFor(() => expect(thread()).toBe("research"))
  fireEvent.click(screen.getByText("New research chat"))
  await waitFor(() => expect(window.location.pathname).toBe("/"))
  const draft = pendingAgentThread()
  expect(draft?.agentId).toBe("research")
  fireEvent.click(screen.getByText("Rename alias"))
  await waitFor(() => expect(activeGraphAlias()).toBe("team-new"))
  expect(pendingAgentThread()).toBe(draft)
})

it("canonicalizes the same graph without prompting a dirty editor", async () => {
  mount("/chat/research?graph=team-a")
  await waitFor(() => expect(thread()).toBe("research"))
  const { registerSurfaceLeaveGuard } = await import("@/lib/surfaceLeaveGuard")
  const asked = vi.fn(async () => false)
  const unregister = registerSurfaceLeaveGuard({
    shouldBlock: () => true,
    beforeLeave: asked,
  })
  try {
    fireEvent.click(screen.getByText("Rename alias"))
    await waitFor(() => expect(activeGraphAlias()).toBe("team-new"))
    await waitFor(() =>
      expect(new URLSearchParams(window.location.search).get("graph")).toBe(
        "team-new"
      )
    )
    expect(thread()).toBe("research")
    expect(asked).not.toHaveBeenCalled()
  } finally {
    unregister()
  }
})
