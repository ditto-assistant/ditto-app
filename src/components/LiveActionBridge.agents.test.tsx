import { cleanup, render, waitFor } from "@solidjs/testing-library"
import { QueryClient, QueryClientProvider } from "@tanstack/solid-query"
import { flush, onCleanup } from "solid-js"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import LiveActionBridge from "@/components/LiveActionBridge"
import { connectDesktopLiveActions } from "@/desktop/desktopLiveActions"
import { setDesktopLiveActive } from "@/desktop/liveLauncherState"
import { useChatAgents } from "@/hooks/useChatAgents"
import { executeLiveAction, liveActionDriver } from "@/lib/liveClientActions"

const mocks = vi.hoisted(() => ({
  setUID: (_uid: string) => {},
  setLiveActive: (_active: boolean) => {},
  requests: [] as string[],
  openNewChat: vi.fn(),
  holdUID: "",
  hold: undefined as Promise<void> | undefined,
}))

vi.mock("@solidjs/router", () => ({
  useLocation: () => ({ pathname: "/", key: "" }),
  useNavigate: () => vi.fn(),
}))
vi.mock("@/hooks/useAuth", async () => {
  const { createSignal } = await import("solid-js")
  const [uid, setUID] = createSignal("account-a")
  const [version, setVersion] = createSignal(0)
  mocks.setUID = (next) => {
    setUID(next)
    setVersion((current) => current + 1)
  }
  return {
    useAuth: () => ({
      user: () => ({ uid: uid() }),
      accountScopedStateVersion: version,
    }),
  }
})
vi.mock("@/hooks/useActiveGraph", () => ({
  useActiveGraphKgID: () => () => "",
}))
vi.mock("@/hooks/useSurfaceCoordinator", () => ({
  useSurfaceCoordinator: () => ({
    surface: () => "chat",
    settingsTab: () => "general",
    memoriesTab: () => "map",
    openNewChat: mocks.openNewChat,
  }),
}))
vi.mock("@/hooks/useThreads", () => ({
  useThreads: () => ({
    activeThreadId: () => null,
    sessions: () => [],
    sidebarAgents: () => [],
    registerThreadMetadata: vi.fn(),
  }),
}))
vi.mock("@/contexts/ChatSocketContext", () => ({
  useChatSocket: () => ({ client: () => null }),
}))
vi.mock("@/contexts/LiveModeContext", async () => {
  const { createSignal } = await import("solid-js")
  const [isActive, setActive] = createSignal(false)
  mocks.setLiveActive = setActive
  return { useOptionalLiveMode: () => ({ isActive }) }
})
vi.mock("@/hooks/useConversationHistory", () => ({
  UNRESOLVED_GRAPH_SCOPE: "__unresolved_graph_scope__",
  useConversationHistory: () => ({
    messages: () => [],
    isSessionStreaming: () => false,
  }),
}))
vi.mock("@/lib/fetchDittoAPI", () => ({
  fetchDittoAPIOrThrow: async (
    _url: unknown,
    _schema: unknown,
    options: { user?: { uid: string } }
  ) => {
    const uid = options.user?.uid
    if (!uid) throw new Error("missing account scope")
    mocks.requests.push(uid)
    if (uid === mocks.holdUID) await mocks.hold
    return {
      agents: [
        {
          id: "private-agent",
          name: uid === "account-a" ? "Atlas" : "Boreal",
          mainThreadId: "",
          kind: "chat",
        },
      ],
    }
  },
}))

let client: QueryClient
function DesktopLiveHarness() {
  onCleanup(connectDesktopLiveActions({ liveClientContext: vi.fn() }))
  return null
}
function ActiveRosterObserver() {
  useChatAgents()
  return null
}
beforeEach(() => {
  mocks.setUID("account-a")
  mocks.setLiveActive(false)
  setDesktopLiveActive(false)
  mocks.requests.length = 0
  mocks.openNewChat.mockReset()
  mocks.holdUID = ""
  mocks.hold = undefined
  client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  history.replaceState({ _depth: 0 }, "", "/")
})
afterEach(() => {
  cleanup()
  client.clear()
})

describe("Live action agent lookup", () => {
  it.each(["web", "desktop"])(
    "warms the roster when %s Live starts and rekeys when the account changes",
    async (surface) => {
      render(() => (
        <QueryClientProvider client={client}>
          <LiveActionBridge />
        </QueryClientProvider>
      ))
      await waitFor(() => expect(liveActionDriver()).not.toBeNull())
      expect(mocks.requests).toEqual([])
      if (surface === "web") mocks.setLiveActive(true)
      else setDesktopLiveActive(true)
      await waitFor(() => expect(mocks.requests).toEqual(["account-a"]))
      mocks.setUID("account-b")
      await waitFor(() =>
        expect(mocks.requests).toEqual(["account-a", "account-b"])
      )
      if (surface === "web") mocks.setLiveActive(false)
      else setDesktopLiveActive(false)
      mocks.setUID("account-c")
      await waitFor(() =>
        expect(
          client.getQueryState(["chatAgents", "", "account-c"])
        ).toBeDefined()
      )
      flush()
      expect(
        client
          .getQueryCache()
          .find({ queryKey: ["chatAgents", "", "account-c"], exact: true })
          ?.isDisabled()
      ).toBe(true)
      expect(mocks.requests).toEqual(["account-a", "account-b"])
    }
  )

  it("joins the refresh started by another active roster observer", async () => {
    render(() => (
      <QueryClientProvider client={client}>
        <LiveActionBridge />
        <ActiveRosterObserver />
      </QueryClientProvider>
    ))
    await waitFor(() => expect(mocks.requests).toEqual(["account-a"]))
    await waitFor(() =>
      expect(
        client.getQueryState(["chatAgents", "", "account-a"])?.status
      ).toBe("success")
    )
    await liveActionDriver()!.refreshAgents()
    expect(mocks.requests).toEqual(["account-a", "account-a"])
  })

  it("fetches only on demand and resolves each account's roster independently", async () => {
    render(() => (
      <QueryClientProvider client={client}>
        <LiveActionBridge />
      </QueryClientProvider>
    ))
    await waitFor(() => expect(liveActionDriver()).not.toBeNull())
    flush()
    expect(
      client
        .getQueryCache()
        .find({ queryKey: ["chatAgents", "", "account-a"], exact: true })
        ?.isDisabled()
    ).toBe(true)
    expect(mocks.requests).toEqual([])

    const run = () =>
      executeLiveAction(
        { kind: "open_agent", agentId: "private-agent", newChat: true },
        { driver: liveActionDriver },
        { promptInFlight: false }
      )
    await expect(run()).resolves.toMatchObject({
      ok: true,
      summary: "Started a new chat with Atlas.",
    })
    expect(mocks.requests).toEqual(["account-a"])
    expect(mocks.openNewChat).toHaveBeenLastCalledWith({
      agentId: "private-agent",
      agentName: "Atlas",
    })

    mocks.setUID("account-b")
    await waitFor(() =>
      expect(
        client.getQueryState(["chatAgents", "", "account-b"])
      ).toBeDefined()
    )
    expect(mocks.requests).toEqual(["account-a"])
    await expect(run()).resolves.toMatchObject({
      ok: true,
      summary: "Started a new chat with Boreal.",
    })
    expect(mocks.requests).toEqual(["account-a", "account-b"])
    expect(mocks.openNewChat).toHaveBeenLastCalledWith({
      agentId: "private-agent",
      agentName: "Boreal",
    })
  })

  it.each(["account-b", "account-a"])(
    "does not open an agent when a lookup crosses an account switch ending on %s",
    async (finalAccount) => {
      render(() => (
        <QueryClientProvider client={client}>
          <LiveActionBridge />
        </QueryClientProvider>
      ))
      await waitFor(() => expect(liveActionDriver()).not.toBeNull())
      const run = () =>
        executeLiveAction(
          { kind: "open_agent", agentId: "private-agent", newChat: true },
          { driver: liveActionDriver },
          { promptInFlight: false }
        )

      mocks.setUID("account-b")
      await waitFor(() =>
        expect(
          client.getQueryState(["chatAgents", "", "account-b"])
        ).toBeDefined()
      )
      await expect(run()).resolves.toMatchObject({ ok: true })
      mocks.openNewChat.mockClear()

      mocks.setUID("account-a")
      await waitFor(() =>
        expect(
          client.getQueryState(["chatAgents", "", "account-a"])
        ).toBeDefined()
      )
      let release!: () => void
      mocks.holdUID = "account-a"
      mocks.hold = new Promise<void>((resolve) => {
        release = resolve
      })
      const pending = run()
      await waitFor(() => expect(mocks.requests).toContain("account-a"))
      mocks.setUID("account-b")
      await waitFor(() =>
        expect(liveActionDriver()?.resolveAgent("private-agent")?.name).toBe(
          "Boreal"
        )
      )
      if (finalAccount === "account-a") mocks.setUID("account-a")
      release()
      await expect(pending).resolves.toMatchObject({
        ok: false,
        error: "unknown_agent",
      })
      expect(mocks.openNewChat).not.toHaveBeenCalled()
    }
  )

  it("resolves a desktop Live action without relying on web voice being active", async () => {
    render(() => (
      <QueryClientProvider client={client}>
        <LiveActionBridge />
        <DesktopLiveHarness />
      </QueryClientProvider>
    ))
    await waitFor(() => expect(window.__dittoDesktopLive).toBeDefined())
    expect(mocks.requests).toEqual([])
    await window.__dittoDesktopLive!.setReady(true)
    const response = await window.__dittoDesktopLive!.handle({
      id: "desktop-open-agent",
      action: { kind: "open_agent", agentId: "private-agent", newChat: true },
    })
    expect(response?.result).toMatchObject({
      ok: true,
      summary: "Started a new chat with Atlas.",
    })
    expect(mocks.requests).toEqual(["account-a"])
    expect(mocks.openNewChat).toHaveBeenCalledWith({
      agentId: "private-agent",
      agentName: "Atlas",
    })
  })
})
