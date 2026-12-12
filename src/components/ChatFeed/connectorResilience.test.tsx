import { cleanup, render, waitFor } from "@solidjs/testing-library"
import { QueryClient, QueryClientProvider } from "@tanstack/solid-query"
import { createSignal, flush, Loading, Match, Show, Switch } from "solid-js"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import type { ComposioApp, ComposioAppsResponse } from "@/api/composio"
import { useAgentParticipants } from "@/hooks/useAgentShares"
import { useComposioApps } from "@/hooks/useComposioApps"
import { useConnectorConnections } from "@/hooks/useConnectorMessages"
import { useMCPServersList } from "@/hooks/useMCPServers"
import { useNativeApps } from "@/hooks/useNativeApps"
import { queryData } from "@/lib/queryData"

const authMock = vi.hoisted(() => ({
  uid: "user-test-1",
}))

const apiMocks = vi.hoisted(() => ({
  listComposioApps: vi.fn(),
  listNativeApps: vi.fn(),
  fetchDittoAPIOrThrow: vi.fn(),
}))

vi.mock("@/hooks/useAuth", () => ({
  useAuth: () => ({
    user: () => ({ uid: authMock.uid }),
    isLoading: () => false,
    accountScopedStateVersion: () => 0,
  }),
}))

vi.mock("@/hooks/useFeatures", () => ({
  useFeature: () => () => true,
  useCachedFeature: () => () => true,
}))

vi.mock("@/api/composio", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/api/composio")>()
  return {
    ...actual,
    listComposioApps: (...args: unknown[]) =>
      apiMocks.listComposioApps(...args),
  }
})

vi.mock("@/api/nativeApps", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/api/nativeApps")>()
  return {
    ...actual,
    listNativeApps: (...args: unknown[]) => apiMocks.listNativeApps(...args),
  }
})

vi.mock("@/lib/fetchDittoAPI", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/fetchDittoAPI")>()
  return {
    ...actual,
    fetchDittoAPIOrThrow: (...args: unknown[]) =>
      apiMocks.fetchDittoAPIOrThrow(...args),
  }
})

function makeComposioApp(
  slug: string,
  connectionStatus: ComposioApp["connectionStatus"]
): ComposioApp {
  return {
    slug,
    name: slug[0]!.toUpperCase() + slug.slice(1),
    description: `${slug} integration`,
    iconUrl: "",
    source: "composio",
    categories: ["social"],
    toolCount: 1,
    triggerCount: 0,
    authSchemes: ["OAUTH2"],
    noAuth: false,
    connectionStatus,
    connections: [],
    maxConnections: 10,
  }
}

function makeComposioResponse(apps: ComposioApp[]): {
  ok: ComposioAppsResponse
} {
  return {
    ok: {
      apps,
      total: apps.length,
      categories: ["social"],
    },
  }
}

const clients: QueryClient[] = []

function makeClient() {
  const client = new QueryClient({
    defaultOptions: {
      queries: {
        retry: false,
      },
    },
  })
  clients.push(client)
  return client
}

beforeEach(() => {
  apiMocks.listComposioApps.mockReset()
  apiMocks.listNativeApps.mockReset()
  apiMocks.fetchDittoAPIOrThrow.mockReset()
})

afterEach(() => {
  cleanup()
  for (const client of clients.splice(0)) client.clear()
})

describe("ChatFeed connector resilience", () => {
  it("loads existing chats immediately on a fresh account with no Instagram connection", async () => {
    const client = makeClient()
    apiMocks.listComposioApps.mockResolvedValue(
      makeComposioResponse([makeComposioApp("instagram", "available")])
    )
    apiMocks.listNativeApps.mockResolvedValue({ apps: [] })
    apiMocks.fetchDittoAPIOrThrow.mockImplementation(async (url: string) => {
      if (url.includes("/participants")) {
        return {
          participants: [
            {
              uid: authMock.uid,
              handle: "owner",
              name: "Owner",
              isOwner: true,
            },
          ],
        }
      }
      if (url.includes("/mcp/servers")) return { servers: [] }
      if (url.includes("/connections")) return { connections: [] }
      return {}
    })

    const Feed = () => {
      const catalog = useComposioApps(() => ({
        slugs: ["instagram"],
        limit: 5,
      }))
      const nativeApps = useNativeApps(() => true)
      const mcpServers = useMCPServersList(() => true)
      const connections = useConnectorConnections(() => true)
      const participants = useAgentParticipants(
        () => "social",
        () => "",
        () => true
      )
      const igStatus = () =>
        queryData(catalog)?.pages[0]?.apps.find((a) => a.slug === "instagram")
          ?.connectionStatus ?? "available"
      return (
        <Loading
          fallback={<div data-testid="skeleton">ConversationSkeleton</div>}
        >
          <div data-testid="messages">
            <span data-testid="existing-chat">
              Existing social chat message
            </span>
            <span data-testid="ig-status">{igStatus()}</span>
            <span data-testid="native-count">
              {queryData(nativeApps)?.apps.length ?? 0}
            </span>
            <span data-testid="mcp-count">
              {queryData(mcpServers)?.servers.length ?? 0}
            </span>
            <span data-testid="conn-count">
              {queryData(connections)?.length ?? 0}
            </span>
            <span data-testid="participants-count">
              {participants.participants().length}
            </span>
          </div>
        </Loading>
      )
    }

    const view = render(() => (
      <QueryClientProvider client={client}>
        <Feed />
      </QueryClientProvider>
    ))

    expect(view.queryByTestId("skeleton")).toBeNull()
    expect(view.queryByTestId("existing-chat")?.textContent).toBe(
      "Existing social chat message"
    )
    await waitFor(() =>
      expect(view.queryByTestId("participants-count")?.textContent).toBe("1")
    )
    expect(view.queryByTestId("ig-status")?.textContent).toBe("available")
  })

  it("keeps existing chats loading when Instagram or another connector is pending/connecting with a slow refetch", async () => {
    const client = makeClient()
    let composioCalls = 0
    let releaseSlowComposio: () => void = () => {}
    let nativeCalls = 0
    let releaseSlowNative: () => void = () => {}
    let participantCalls = 0
    let releaseSlowParticipants: () => void = () => {}

    apiMocks.listComposioApps.mockImplementation(async () => {
      composioCalls += 1
      if (composioCalls === 1) {
        return makeComposioResponse([
          makeComposioApp("instagram", "connecting"),
        ])
      }
      await new Promise<void>((resolve) => {
        releaseSlowComposio = resolve
      })
      return makeComposioResponse([makeComposioApp("instagram", "connected")])
    })

    apiMocks.listNativeApps.mockImplementation(async () => {
      nativeCalls += 1
      if (nativeCalls === 1) return { apps: [] }
      await new Promise<void>((resolve) => {
        releaseSlowNative = resolve
      })
      return { apps: [] }
    })

    apiMocks.fetchDittoAPIOrThrow.mockImplementation(async (url: string) => {
      if (url.includes("/participants")) {
        participantCalls += 1
        if (participantCalls === 1) {
          return {
            participants: [
              {
                uid: authMock.uid,
                handle: "owner",
                name: "Owner",
                isOwner: true,
              },
            ],
          }
        }
        await new Promise<void>((resolve) => {
          releaseSlowParticipants = resolve
        })
        return {
          participants: [
            {
              uid: authMock.uid,
              handle: "owner",
              name: "Owner",
              isOwner: true,
            },
          ],
        }
      }
      if (url.includes("/mcp/servers")) return { servers: [] }
      if (url.includes("/connections")) return { connections: [] }
      return {}
    })

    const [surface, setSurface] = createSignal<"chat" | "settings">("chat")
    const [loadingHistory, setLoadingHistory] = createSignal(false)

    const ChatSurface = () => {
      // Mirrors ChatFeed mounting useSenderTagResolver -> useAgentParticipants
      // above the Settings/chat Switch and connector queries under Loading.
      const participants = useAgentParticipants(
        () => "social",
        () => "",
        () => true
      )
      const catalog = useComposioApps(() => ({
        slugs: ["instagram"],
        limit: 5,
      }))
      const nativeApps = useNativeApps(() => true)

      const igStatus = () => {
        if (catalog.isPending || catalog.isPlaceholderData) return "pending"
        return (
          queryData(catalog)?.pages[0]?.apps.find((a) => a.slug === "instagram")
            ?.connectionStatus ?? "pending"
        )
      }

      return (
        <Switch>
          <Match when={surface() === "settings"}>
            <div data-testid="settings-apps">Settings / Apps</div>
          </Match>
          <Match when={true}>
            <Loading
              fallback={<div data-testid="skeleton">ConversationSkeleton</div>}
            >
              <Show
                when={!loadingHistory()}
                fallback={
                  <div data-testid="history-skeleton">ConversationSkeleton</div>
                }
              >
                <div data-testid="messages">
                  <span data-testid="existing-chat">
                    Existing social chat message
                  </span>
                  <span data-testid="ig-status">{igStatus()}</span>
                  <span data-testid="native-count">
                    {queryData(nativeApps)?.apps.length ?? 0}
                  </span>
                  <span data-testid="participants-count">
                    {participants.participants().length}
                  </span>
                </div>
              </Show>
            </Loading>
          </Match>
        </Switch>
      )
    }

    const view = render(() => (
      <QueryClientProvider client={client}>
        <ChatSurface />
      </QueryClientProvider>
    ))

    await waitFor(() =>
      expect(view.queryByTestId("ig-status")?.textContent).toBe("connecting")
    )
    await waitFor(() =>
      expect(view.queryByTestId("participants-count")?.textContent).toBe("1")
    )

    // User opens Settings -> Apps to connect Instagram.
    setSurface("settings")
    flush()
    expect(view.queryByTestId("settings-apps")).not.toBeNull()

    // Window focus / connecting poll triggers slow refetches across connector
    // and participant queries while Settings is open.
    void client.invalidateQueries({ queryKey: ["composio-apps"] })
    void client.invalidateQueries({ queryKey: ["native-apps"] })
    void client.invalidateQueries({ queryKey: ["agentParticipants"] })
    flush()
    await Promise.resolve()

    // User returns to the "social" chat; history transitions from skeleton to loaded.
    setLoadingHistory(true)
    setSurface("chat")
    flush()
    setLoadingHistory(false)
    flush()
    await Promise.resolve()

    // Existing chat messages must render immediately while connector refetches
    // are still pending, rather than freezing on ConversationSkeleton.
    expect(view.queryByTestId("skeleton")).toBeNull()
    expect(view.queryByTestId("history-skeleton")).toBeNull()
    expect(view.queryByTestId("existing-chat")?.textContent).toBe(
      "Existing social chat message"
    )
    expect(view.queryByTestId("ig-status")?.textContent).toBe("connecting")

    releaseSlowComposio()
    releaseSlowNative()
    releaseSlowParticipants()
    await waitFor(() =>
      expect(view.queryByTestId("ig-status")?.textContent).toBe("connected")
    )
  })

  it("loads existing chats even when a connector is in an errored state on initial load and refetch", async () => {
    const client = makeClient()
    let composioCalls = 0
    apiMocks.listComposioApps.mockImplementation(async () => {
      composioCalls += 1
      if (composioCalls === 1) {
        return { err: new Error("Instagram connector sync failed (502)") }
      }
      return { err: new Error("Instagram connector still failing") }
    })
    apiMocks.listNativeApps.mockRejectedValue(
      new Error("Connected apps lookup failed")
    )
    apiMocks.fetchDittoAPIOrThrow.mockImplementation(async (url: string) => {
      if (url.includes("/participants")) {
        throw new Error("Participants service unavailable")
      }
      if (url.includes("/mcp/servers")) {
        throw new Error("MCP servers timeout")
      }
      if (url.includes("/connections")) {
        throw new Error("Connector list unavailable")
      }
      return {}
    })

    const ChatWithErroredConnectors = () => {
      const catalog = useComposioApps(() => ({
        slugs: ["instagram"],
        limit: 5,
      }))
      const nativeApps = useNativeApps(() => true)
      const mcpServers = useMCPServersList(() => true)
      const connections = useConnectorConnections(() => true)
      const participants = useAgentParticipants(
        () => "social",
        () => "",
        () => true
      )

      return (
        <Loading
          fallback={<div data-testid="skeleton">ConversationSkeleton</div>}
        >
          <div data-testid="messages">
            <span data-testid="existing-chat">
              Existing social chat still renders
            </span>
            <span data-testid="ig-error">
              {catalog.isError ? "errored" : "ok"}
            </span>
            <span data-testid="ig-status">
              {queryData(catalog)?.pages[0]?.apps[0]?.connectionStatus ??
                "unavailable"}
            </span>
            <span data-testid="native-count">
              {queryData(nativeApps)?.apps.length ?? 0}
            </span>
            <span data-testid="mcp-count">
              {queryData(mcpServers)?.servers.length ?? 0}
            </span>
            <span data-testid="conn-count">
              {queryData(connections)?.length ?? 0}
            </span>
            <span data-testid="participants-count">
              {participants.participants().length}
            </span>
          </div>
        </Loading>
      )
    }

    const view = render(() => (
      <QueryClientProvider client={client}>
        <ChatWithErroredConnectors />
      </QueryClientProvider>
    ))

    await waitFor(() =>
      expect(view.queryByTestId("ig-error")?.textContent).toBe("errored")
    )

    // Existing chat remains visible and never stalls on skeleton or crashes.
    expect(view.queryByTestId("skeleton")).toBeNull()
    expect(view.queryByTestId("existing-chat")?.textContent).toBe(
      "Existing social chat still renders"
    )
    expect(view.queryByTestId("ig-status")?.textContent).toBe("unavailable")
    expect(view.queryByTestId("native-count")?.textContent).toBe("0")
    expect(view.queryByTestId("mcp-count")?.textContent).toBe("0")
    expect(view.queryByTestId("participants-count")?.textContent).toBe("0")

    // Trigger another failing refetch and ensure chats still stay loaded.
    void client.invalidateQueries({ queryKey: ["composio-apps"] })
    flush()
    await waitFor(() => expect(composioCalls).toBeGreaterThanOrEqual(2))
    expect(view.queryByTestId("skeleton")).toBeNull()
    expect(view.queryByTestId("existing-chat")?.textContent).toBe(
      "Existing social chat still renders"
    )
  })
})
