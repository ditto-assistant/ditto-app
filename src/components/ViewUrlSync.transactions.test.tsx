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
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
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
  vi.useRealTimers()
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
        <button onClick={() => surface.openSettings("models")}>Models</button>
        <button onClick={() => surface.openSettings("apps")}>Apps</button>
        <button onClick={() => surface.openSettings("preferences")}>
          Appearance
        </button>
        <button onClick={() => surface.openSettings("general")}>Account</button>
        <button onClick={() => surface.returnFromSettings()}>
          Back from Settings
        </button>
        <button onClick={() => setActiveGraphAlias("team-b")}>Memory B</button>
        <button onClick={() => navigate("/customize/models")}>
          Old Customize link
        </button>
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
  // A former Customize page is a Settings page (DITTO-2472).
  fireEvent.click(screen.getByText("Models"))
  await waitFor(() => expect(window.location.pathname).toBe("/settings/models"))
  expect(window.history.length).toBe(before + 2)
  window.history.back()
  await waitFor(() => expect(mainSurface()).toBe("files"))
  window.history.back()
  await waitFor(() => expect(mainSurface()).toBe("chat"))
  expect(thread()).toBe("starting-thread")
  window.history.forward()
  await waitFor(() => expect(mainSurface()).toBe("files"))
})

// DITTO-2472: during a demo, Back bounced between Settings and Customize and
// never reached the chat. A Settings visit is now one history entry, and the
// in-app way out pops it, so neither Back can land on Settings again.
describe("Settings is one history entry", () => {
  // jsdom keeps one session history across tests, so pushing from the middle
  // truncates forward entries and `history.length` is not comparable. The
  // router stamps every entry with its `_depth`, which is.
  const depth = (): number => window.history.state?._depth
  // `mount` stamps the depth from `history.length`, which is only the current
  // index when nothing is ahead of it. Drop whatever an earlier test left
  // ahead so the stamp matches what the router computes on its own pushes.
  beforeEach(() => {
    window.history.pushState(null, "", window.location.href)
  })

  const openChatThenSettingsPages = async () => {
    mount("/chat/demo-thread?graph=team-a")
    await waitFor(() => expect(thread()).toBe("demo-thread"))
    const chatDepth = depth()
    fireEvent.click(screen.getByText("Models"))
    await waitFor(() =>
      expect(window.location.pathname).toBe("/settings/models")
    )
    // Repeated hops between what used to be Settings and Customize pages.
    for (const [label, path] of [
      ["Apps", "/settings/apps"],
      ["Appearance", "/settings/preferences"],
      ["Models", "/settings/models"],
      ["Appearance", "/settings/preferences"],
    ] as const) {
      fireEvent.click(screen.getByText(label))
      await waitFor(() => expect(window.location.pathname).toBe(path))
    }
    // Five Settings pages, one entry above the chat.
    expect(depth()).toBe(chatDepth + 1)
    return chatDepth
  }

  it("browser Back from any Settings page returns to the chat", async () => {
    const chatDepth = await openChatThenSettingsPages()
    window.history.back()
    await waitFor(() => expect(mainSurface()).toBe("chat"))
    expect(thread()).toBe("demo-thread")
    expect(window.location.pathname).toBe("/chat/demo-thread")
    expect(window.location.search).toBe("?graph=team-a")
    expect(depth()).toBe(chatDepth)
  })

  it("in-app Back pops the Settings entry, so browser Back does not reopen Settings", async () => {
    const chatDepth = await openChatThenSettingsPages()
    fireEvent.click(screen.getByText("Back from Settings"))
    await waitFor(() => expect(mainSurface()).toBe("chat"))
    await waitFor(() =>
      expect(window.location.pathname).toBe("/chat/demo-thread")
    )
    expect(thread()).toBe("demo-thread")
    // Popped, not pushed: we are on the chat's own entry again.
    expect(depth()).toBe(chatDepth)
    expect(window.history.state?.dittoSettingsReturn).toBeUndefined()
    // Forward is the only way back into Settings now.
    window.history.forward()
    await waitFor(() => expect(mainSurface()).toBe("settings"))
    expect(depth()).toBe(chatDepth + 1)
    fireEvent.click(screen.getByText("Back from Settings"))
    await waitFor(() => expect(mainSurface()).toBe("chat"))
    await waitFor(() => expect(depth()).toBe(chatDepth))
    expect(window.location.pathname).toBe("/chat/demo-thread")
  })

  it("survives many Settings visits without growing history or looping", async () => {
    const chatDepth = await openChatThenSettingsPages()
    for (let round = 0; round < 5; round++) {
      fireEvent.click(screen.getByText("Back from Settings"))
      await waitFor(() =>
        expect(window.location.pathname).toBe("/chat/demo-thread")
      )
      expect(depth()).toBe(chatDepth)
      fireEvent.click(screen.getByText(round % 2 ? "Apps" : "Models"))
      await waitFor(() => expect(mainSurface()).toBe("settings"))
      fireEvent.click(screen.getByText("Appearance"))
      await waitFor(() =>
        expect(window.location.pathname).toBe("/settings/preferences")
      )
      expect(depth()).toBe(chatDepth + 1)
    }
    window.history.back()
    await waitFor(() => expect(mainSurface()).toBe("chat"))
    expect(thread()).toBe("demo-thread")
    expect(depth()).toBe(chatDepth)
  })

  it("a pop that never lands replaces the Settings entry, so Back cannot reopen Settings", async () => {
    const chatDepth = await openChatThenSettingsPages()
    // The browser refuses the traversal (blocked, or the entry is gone).
    const go = vi.spyOn(window.history, "go").mockImplementation(() => {})
    try {
      fireEvent.click(screen.getByText("Back from Settings"))
      await waitFor(() => expect(mainSurface()).toBe("chat"))
      await waitFor(
        () => expect(window.location.pathname).toBe("/chat/demo-thread"),
        { timeout: 4000 }
      )
      expect(go).toHaveBeenCalledWith(-1)
      // Written over the Settings entry, not pushed above it.
      expect(depth()).toBe(chatDepth + 1)
    } finally {
      go.mockRestore()
    }
    window.history.back()
    await waitFor(() => expect(depth()).toBe(chatDepth))
    expect(mainSurface()).toBe("chat")
    expect(window.location.pathname).toBe("/chat/demo-thread")
  })

  // Review on #3934: the fallback write is a navigation of its own, so a
  // guard holding unsaved state meanwhile must be asked and waited for.
  it("a pop that never lands waits for a pending leave guard before writing", async () => {
    await openChatThenSettingsPages()
    const go = vi.spyOn(window.history, "go").mockImplementation(() => {})
    const { registerSurfaceLeaveGuard } =
      await import("@/lib/surfaceLeaveGuard")
    let approve!: (value: boolean) => void
    const decision = new Promise<boolean>((done) => {
      approve = done
    })
    const asked = vi.fn(() => decision)
    let unregister: (() => void) | undefined
    try {
      fireEvent.click(screen.getByText("Back from Settings"))
      await waitFor(() => expect(go).toHaveBeenCalledWith(-1))
      // Unsaved state appears while our pop is pending.
      unregister = registerSurfaceLeaveGuard({
        shouldBlock: () => true,
        beforeLeave: asked,
      })
      await waitFor(() => expect(asked).toHaveBeenCalled(), { timeout: 4000 })
      // Held: the fallback has not written the URL yet.
      expect(window.location.pathname).toMatch(/^\/settings/)
      // Approve with the guard still mounted (unmounting it cancels the
      // pending intent by design).
      approve(true)
      await waitFor(() =>
        expect(window.location.pathname).toBe("/chat/demo-thread")
      )
    } finally {
      unregister?.()
      go.mockRestore()
    }
  })

  it("a pending pop out of Settings does not skip the leave guard for other navigation", async () => {
    await openChatThenSettingsPages()
    const go = vi.spyOn(window.history, "go").mockImplementation(() => {})
    const { registerSurfaceLeaveGuard } =
      await import("@/lib/surfaceLeaveGuard")
    const asked = vi.fn(async () => true)
    let unregister: (() => void) | undefined
    try {
      fireEvent.click(screen.getByText("Back from Settings"))
      await waitFor(() => expect(mainSurface()).toBe("chat"))
      expect(go).toHaveBeenCalledWith(-1)
      // The pop is still pending. An unrelated navigation must still ask.
      unregister = registerSurfaceLeaveGuard({
        shouldBlock: () => true,
        beforeLeave: asked,
      })
      fireEvent.click(screen.getByText("Other graph different thread URL"))
      await waitFor(() => expect(asked).toHaveBeenCalled())
    } finally {
      unregister?.()
      go.mockRestore()
    }
  })

  it("a Memory space switch inside Settings keeps one entry and Back never reopens Settings", async () => {
    mount("/chat/demo-thread?graph=team-a")
    await waitFor(() => expect(thread()).toBe("demo-thread"))
    const chatDepth = depth()
    fireEvent.click(screen.getByText("Models"))
    await waitFor(() =>
      expect(window.location.pathname).toBe("/settings/models")
    )
    expect(depth()).toBe(chatDepth + 1)
    // Switch space from the Settings top bar.
    fireEvent.click(screen.getByText("Memory B"))
    await waitFor(() => expect(window.location.search).toBe("?graph=team-b"))
    expect(window.location.pathname).toBe("/settings/models")
    // Rewritten, not stacked, and still knows where it returns to.
    expect(depth()).toBe(chatDepth + 1)
    expect(window.history.state?.dittoSettingsReturn).toBe(
      "/chat/demo-thread?graph=team-a"
    )
    fireEvent.click(screen.getByText("Back from Settings"))
    await waitFor(() => expect(mainSurface()).not.toBe("settings"))
    await waitFor(() =>
      expect(window.location.pathname).not.toMatch(/^\/settings/)
    )
    expect(window.location.search).toBe("?graph=team-b")
    // Written over the Settings entry: one Back reaches the opener.
    expect(depth()).toBe(chatDepth + 1)
    window.history.back()
    await waitFor(() => expect(depth()).toBe(chatDepth))
    expect(window.location.pathname).toBe("/chat/demo-thread")
    expect(window.location.search).toBe("?graph=team-a")
    expect(mainSurface()).not.toBe("settings")
  })

  it("an alias rename while in Settings keeps where Settings returns to", async () => {
    mount("/chat/demo-thread?graph=team-a")
    await waitFor(() => expect(thread()).toBe("demo-thread"))
    const chatDepth = depth()
    fireEvent.click(screen.getByText("Models"))
    await waitFor(() =>
      expect(window.location.pathname).toBe("/settings/models")
    )
    fireEvent.click(screen.getByText("Rename alias"))
    await waitFor(() => expect(window.location.search).toBe("?graph=team-new"))
    expect(window.location.pathname).toBe("/settings/models")
    expect(depth()).toBe(chatDepth + 1)
    expect(window.history.state?.dittoSettingsReturn).toBe(
      "/chat/demo-thread?graph=team-a"
    )
    fireEvent.click(screen.getByText("Back from Settings"))
    await waitFor(() =>
      expect(window.location.pathname).not.toMatch(/^\/settings/)
    )
    // The alias changed, so the exit writes over the Settings entry: one
    // Back reaches the opener, never Settings.
    expect(depth()).toBe(chatDepth + 1)
    window.history.back()
    await waitFor(() => expect(depth()).toBe(chatDepth))
    expect(mainSurface()).not.toBe("settings")
  })

  it("a direct link to Settings has nothing to pop and pushes the way out", async () => {
    mount("/settings/models")
    await waitFor(() => expect(mainSurface()).toBe("settings"))
    const settingsDepth = depth()
    fireEvent.click(screen.getByText("Back from Settings"))
    await waitFor(() => expect(mainSurface()).not.toBe("settings"))
    await waitFor(() =>
      expect(window.location.pathname).not.toMatch(/^\/settings/)
    )
    expect(depth()).toBe(settingsDepth + 1)
  })

  it("an old Customize link redirects in place, without a Back entry of its own", async () => {
    mount("/chat/demo-thread")
    await waitFor(() => expect(thread()).toBe("demo-thread"))
    const chatDepth = depth()
    fireEvent.click(screen.getByText("Old Customize link"))
    await waitFor(() =>
      expect(window.location.pathname).toBe("/settings/models")
    )
    expect(mainSurface()).toBe("settings")
    expect(depth()).toBe(chatDepth + 1)
    window.history.back()
    await waitFor(() => expect(mainSurface()).toBe("chat"))
    expect(window.location.pathname).toBe("/chat/demo-thread")
  })

  it("keeps Account on /settings/account and General on /settings/preferences (DITTO-2859)", async () => {
    mount("/settings/account")
    await waitFor(() => expect(mainSurface()).toBe("settings"))
    expect(window.location.pathname).toBe("/settings/account")

    fireEvent.click(screen.getByText("Appearance"))
    await waitFor(() =>
      expect(window.location.pathname).toBe("/settings/preferences")
    )

    fireEvent.click(screen.getByText("Account"))
    await waitFor(() =>
      expect(window.location.pathname).toBe("/settings/account")
    )
  })
})

it("lets a tapped web push route a cold launch and keeps the tap out of the URL", async () => {
  // In the app the tap routes on mount, before auth settles and the startup
  // path is hydrated; that hydration must not put the launch surface back.
  authLoading.set(true)
  vi.useFakeTimers({ shouldAdvanceTime: true })
  mount(`/?${WEB_PUSH_CLICK_PARAM}=n-1`, true)
  expect(window.location.search).toBe("")
  expect(mainSurface()).toBe("friends")
  authLoading.set(false)
  await waitFor(() => expect(window.location.pathname).toBe("/friends"))
  expect(mainSurface()).toBe("friends")
  // Neither the launch view nor a later reflection puts the tap back.
  await vi.runOnlyPendingTimersAsync()
  vi.useRealTimers()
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

it("opens another Space's graph map in one click from the Memories list (DITTO-4176)", async () => {
  mount("/files/memories?graph=team-a")
  await waitFor(() => expect(mainSurface()).toBe("files"))
  expect(filesMemoryView()).toBe("list")
  // MemoryGraphFiles.openGraph: switch Space, then open the map.
  setActiveGraphAlias("team-b")
  setFilesMemoryView("graph")
  await waitFor(() => expect(activeGraphAlias()).toBe("team-b"))
  await waitFor(() => expect(window.location.pathname).toBe("/files/graph"))
  expect(filesMemoryView()).toBe("graph")
  expect(new URLSearchParams(window.location.search).get("graph")).toBe(
    "team-b"
  )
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

it("keeps the open Library folder in the address until it is left (DITTO-5359)", async () => {
  mount("/files/folders?folder=Work%2F2026&graph=team-a")
  await waitFor(() => expect(filesRouteState().folder).toBe("Work/2026"))
  const folder = () => new URLSearchParams(window.location.search).get("folder")
  expect(folder()).toBe("Work/2026")
  fireEvent.click(screen.getByText("Open image"))
  await waitFor(() => expect(window.location.pathname).toBe("/files/images"))
  expect(folder()).toBeNull()
  window.history.back()
  await waitFor(() => expect(filesRouteState().folder).toBe("Work/2026"))
})
