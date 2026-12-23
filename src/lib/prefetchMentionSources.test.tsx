import { render, screen, waitFor } from "@solidjs/testing-library"
import { QueryClient, QueryClientProvider } from "@tanstack/solid-query"
import { createSignal, flush, Loading, Show } from "solid-js"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import {
  MENTION_ARTIFACTS_LIMIT,
  MENTION_COMPOSIO_APPS_LIMIT,
  prefetchMentionSources,
  scheduleIdleTask,
  scheduleMentionSourcesPrefetch,
} from "./prefetchMentionSources"
import { useComposioApps } from "@/hooks/useComposioApps"
import { useMCPServersList } from "@/hooks/useMCPServers"
import { useNativeApps } from "@/hooks/useNativeApps"
import { useThreadToolPolicy } from "@/hooks/useThreadToolPolicy"
import { untrackedQueryData } from "@/lib/untrackedQueryData"

const mocks = vi.hoisted(() => ({
  currentUid: "user-1" as string | null,
  fetchDittoAPIOrThrow: vi.fn(),
  listComposioApps: vi.fn(),
  getGitHubStatus: vi.fn(),
  listGitHubRepos: vi.fn(),
  listRecipes: vi.fn(),
  listAgentArtifactMentions: vi.fn(),
  listNativeApps: vi.fn(),
}))

vi.mock("@/lib/firebase", () => ({
  getActiveAuth: () => ({
    currentUser: mocks.currentUid ? { uid: mocks.currentUid } : null,
  }),
}))

vi.mock("@/hooks/useAuth", () => ({
  useAuth: () => ({
    user: () => (mocks.currentUid ? { uid: mocks.currentUid } : null),
  }),
}))

vi.mock("@/hooks/useActiveGraph", () => ({
  useActiveGraphKgID: () => () => "",
  useActiveGraphState: () => () => ({
    alias: "main",
    kgID: "",
    status: "main",
    label: "Personal Space",
    canWrite: true,
    canChat: true,
    ready: true,
  }),
}))

vi.mock("@/lib/fetchDittoAPI", () => ({
  fetchDittoAPIOrThrow: mocks.fetchDittoAPIOrThrow,
}))

vi.mock("@/api/composio", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/api/composio")>()),
  listComposioApps: mocks.listComposioApps,
}))

vi.mock("@/api/github", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/api/github")>()),
  getGitHubStatus: mocks.getGitHubStatus,
  listGitHubRepos: mocks.listGitHubRepos,
}))

vi.mock("@/api/recipes", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/api/recipes")>()),
  listRecipes: mocks.listRecipes,
}))

vi.mock("@/api/agentArtifacts", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/api/agentArtifacts")>()),
  listAgentArtifactMentions: mocks.listAgentArtifactMentions,
}))

vi.mock("@/api/nativeApps", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/api/nativeApps")>()),
  listNativeApps: mocks.listNativeApps,
}))

describe("prefetchMentionSources", () => {
  let client: QueryClient
  const originalRequestIdleCallback = window.requestIdleCallback
  const originalCancelIdleCallback = window.cancelIdleCallback

  beforeEach(() => {
    client = new QueryClient({
      defaultOptions: {
        queries: { retry: false, gcTime: Infinity },
      },
    })
    mocks.currentUid = "user-1"
    mocks.fetchDittoAPIOrThrow.mockReset()
    mocks.listComposioApps.mockReset()
    mocks.getGitHubStatus.mockReset()
    mocks.listGitHubRepos.mockReset()
    mocks.listRecipes.mockReset()
    mocks.listAgentArtifactMentions.mockReset()
    mocks.listNativeApps.mockReset()

    mocks.listComposioApps.mockResolvedValue({
      ok: {
        apps: [
          {
            slug: "notion",
            name: "Notion",
            description: "Workspace docs",
            categories: ["productivity"],
            toolCount: 12,
            triggerCount: 0,
            authSchemes: ["oauth2"],
            noAuth: false,
            iconUrl: "https://example.com/notion.png",
            source: "composio",
            connections: [],
            connectionStatus: "connected",
            maxConnections: 10,
          },
        ],
        total: 1,
        categories: ["productivity"],
      },
    })
    mocks.getGitHubStatus.mockResolvedValue({
      connected: true,
      reauthorizationRequired: false,
      connection: null,
      dittoAccounts: [],
    })
    mocks.listGitHubRepos.mockResolvedValue([
      {
        id: 1,
        name: "ditto-app",
        fullName: "omniaura/ditto-app",
        private: false,
        description: "Ditto frontend",
        htmlUrl: "https://github.com/omniaura/ditto-app",
        cloneUrl: "https://github.com/omniaura/ditto-app.git",
        language: "TypeScript",
        defaultBranch: "main",
      },
    ])
    mocks.listRecipes.mockResolvedValue({
      ok: {
        recipes: [{ id: "recipe-1", name: "Morning brief", status: "active" }],
      },
    })
    mocks.listAgentArtifactMentions.mockResolvedValue({
      items: [
        {
          id: "art-1",
          path: "notes/plan.md",
          title: "Plan",
          fileType: "markdown",
          artifactType: "markdown",
        },
      ],
    })
    mocks.fetchDittoAPIOrThrow.mockImplementation(async (url: string) => {
      if (url === "/api/v5/connected-apps") {
        return {
          apps: [
            {
              id: "groupme",
              name: "GroupMe",
              description: "Native messaging",
              enabled: true,
              connectionStatus: "connected",
              capabilities: [{ enabled: true }],
              iconUrl: "",
            },
          ],
        }
      }
      if (url === "/api/v2/mcp/servers") {
        return {
          servers: [
            {
              id: "srv-1",
              name: "Linear",
              description: "Issue tracker",
              enabled: true,
            },
          ],
        }
      }
      if (url.endsWith("/google/status")) {
        return {
          isConnected: true,
          gmailEnabled: true,
          calendarEnabled: true,
          docsEnabled: false,
          sheetsEnabled: false,
          driveEnabled: false,
          accounts: [],
        }
      }
      if (url.includes("/sessions/")) {
        return {
          id: "thread-restricted",
          metadata: { allowed_tools: ["linear_list_issues"] },
        }
      }
      if (url.includes("/agent-tools")) {
        return {
          tools: [
            {
              name: "linear_list_issues",
              label: "List issues",
              group: "mcp",
              connectionId: "srv-1",
              available: true,
            },
          ],
          connections: [],
          workspaceKind: "personal",
          personalConnectionPolicy: "allow_all",
        }
      }
      return {}
    })
  })

  afterEach(() => {
    window.requestIdleCallback = originalRequestIdleCallback
    window.cancelIdleCallback = originalCancelIdleCallback
    vi.useRealTimers()
  })

  it("warms all account and scoped mention cache entries and chains GitHub repos and restricted agent-tools", async () => {
    prefetchMentionSources(
      {
        uid: "user-1",
        kgID: "app_space_1",
        threadId: "thread-restricted",
        canWrite: true,
        includeWorkflows: true,
        includeFiles: true,
      },
      client
    )

    await waitFor(() => {
      expect(
        client.getQueryData([
          "composio-apps",
          "user-1",
          "",
          "connected",
          "",
          false,
          "popular",
          MENTION_COMPOSIO_APPS_LIMIT,
          "",
        ])
      ).toEqual({
        pages: [
          expect.objectContaining({
            apps: [expect.objectContaining({ slug: "notion" })],
          }),
        ],
        pageParams: [""],
      })
      expect(client.getQueryData(["native-apps", "user-1"])).toMatchObject({
        apps: [expect.objectContaining({ id: "groupme" })],
      })
      expect(client.getQueryData(["mcpServers", "user-1"])).toMatchObject({
        servers: [expect.objectContaining({ id: "srv-1" })],
      })
      expect(client.getQueryData(["google-status", "user-1"])).toMatchObject({
        isConnected: true,
      })
      expect(client.getQueryData(["github-status", "user-1"])).toMatchObject({
        connected: true,
      })
      expect(client.getQueryData(["github-repos", "user-1"])).toEqual([
        expect.objectContaining({ fullName: "omniaura/ditto-app" }),
      ])
      expect(
        client.getQueryData(["recipes", "app_space_1", "user-1"])
      ).toMatchObject({
        recipes: [expect.objectContaining({ id: "recipe-1" })],
      })
      expect(
        client.getQueryData([
          "agent-artifacts",
          "mentions",
          "thread-restricted",
          "user-1",
          "app_space_1",
          MENTION_ARTIFACTS_LIMIT,
          "",
        ])
      ).toEqual([expect.objectContaining({ id: "art-1" })])
      expect(
        client.getQueryData([
          "thread-tool-policy",
          "user-1",
          "app_space_1",
          "thread-restricted",
        ])
      ).toEqual(["linear_list_issues"])
      expect(
        client.getQueryData(["agent-tools", "app_space_1", "user-1"])
      ).toMatchObject({
        tools: [expect.objectContaining({ name: "linear_list_issues" })],
      })
    })
  })

  it("skips GitHub repos when GitHub is disconnected and skips agent-tools when thread policy is unrestricted", async () => {
    mocks.getGitHubStatus.mockResolvedValue({
      connected: false,
      reauthorizationRequired: false,
      connection: null,
      dittoAccounts: [],
    })
    mocks.fetchDittoAPIOrThrow.mockImplementation(async (url: string) => {
      if (url.includes("/sessions/")) {
        return { id: "thread-open", metadata: {} }
      }
      if (url === "/api/v5/connected-apps") return { apps: [] }
      if (url === "/api/v2/mcp/servers") return { servers: [] }
      if (url.endsWith("/google/status")) {
        return {
          isConnected: false,
          gmailEnabled: false,
          calendarEnabled: false,
          docsEnabled: false,
          sheetsEnabled: false,
          driveEnabled: false,
          accounts: [],
        }
      }
      return {}
    })

    prefetchMentionSources(
      {
        uid: "user-1",
        kgID: "",
        threadId: "thread-open",
        canWrite: true,
        includeWorkflows: false,
        includeFiles: false,
      },
      client
    )

    await waitFor(() => {
      expect(client.getQueryData(["github-status", "user-1"])).toMatchObject({
        connected: false,
      })
      expect(
        client.getQueryData(["thread-tool-policy", "user-1", "", "thread-open"])
      ).toBeNull()
    })
    expect(mocks.listGitHubRepos).not.toHaveBeenCalled()
    expect(mocks.listRecipes).not.toHaveBeenCalled()
    expect(mocks.listAgentArtifactMentions).not.toHaveBeenCalled()
    expect(client.getQueryData(["agent-tools", "", "user-1"])).toBeUndefined()
  })

  it("does not write cached data or chain follow-up fetches if the active account changes mid-flight", async () => {
    const githubDeferred = Promise.withResolvers<{
      connected: boolean
      reauthorizationRequired: boolean
      connection: null
      dittoAccounts: never[]
    }>()
    mocks.getGitHubStatus.mockReturnValue(githubDeferred.promise)

    const composioDeferred = Promise.withResolvers<{
      ok: { apps: never[]; total: number; categories: never[] }
    }>()
    mocks.listComposioApps.mockReturnValue(composioDeferred.promise)

    prefetchMentionSources(
      {
        uid: "user-1",
        kgID: "",
        threadId: null,
        canWrite: true,
        includeWorkflows: true,
        includeFiles: true,
      },
      client
    )

    // Switch account before the in-flight responses return.
    mocks.currentUid = "user-2"
    githubDeferred.resolve({
      connected: true,
      reauthorizationRequired: false,
      connection: null,
      dittoAccounts: [],
    })
    composioDeferred.resolve({
      ok: { apps: [], total: 0, categories: [] },
    })

    await Promise.resolve()
    await Promise.resolve()

    expect(client.getQueryData(["github-status", "user-1"])).toBeUndefined()
    expect(mocks.listGitHubRepos).not.toHaveBeenCalled()
    expect(
      client.getQueryData([
        "composio-apps",
        "user-1",
        "",
        "connected",
        "",
        false,
        "popular",
        MENTION_COMPOSIO_APPS_LIMIT,
        "",
      ])
    ).toBeUndefined()
  })

  it("defers scheduling via requestIdleCallback and cancels cleanly before idle fires", () => {
    const callbacks = new Map<number, IdleRequestCallback>()
    let nextId = 1
    window.requestIdleCallback = vi.fn((cb: IdleRequestCallback) => {
      const id = nextId++
      callbacks.set(id, cb)
      return id
    }) as typeof window.requestIdleCallback
    window.cancelIdleCallback = vi.fn((id: number) => {
      callbacks.delete(id)
    })

    const cancel = scheduleMentionSourcesPrefetch(
      {
        uid: "user-1",
        kgID: "",
        threadId: null,
        canWrite: true,
        includeWorkflows: true,
        includeFiles: true,
      },
      client
    )

    // Non-blocking: nothing fired synchronously during render/scheduling.
    expect(mocks.listComposioApps).not.toHaveBeenCalled()
    expect(mocks.fetchDittoAPIOrThrow).not.toHaveBeenCalled()

    cancel()
    expect(window.cancelIdleCallback).toHaveBeenCalledWith(1)
    expect(callbacks.size).toBe(0)
  })

  it("falls back to setTimeout when requestIdleCallback is unavailable and cancels cleanly", () => {
    vi.useFakeTimers()
    Reflect.deleteProperty(window, "requestIdleCallback")
    const spy = vi.fn()
    const cancel = scheduleIdleTask(spy, { fallbackDelayMs: 120 })

    vi.advanceTimersByTime(100)
    expect(spy).not.toHaveBeenCalled()
    cancel()
    vi.advanceTimersByTime(100)
    expect(spy).not.toHaveBeenCalled()

    scheduleIdleTask(spy, { fallbackDelayMs: 120 })
    vi.advanceTimersByTime(120)
    expect(spy).toHaveBeenCalledTimes(1)
  })

  it("populates real Solid Query hooks without suspending the shell and serves tools immediately on @ open", async () => {
    const [mentionOpen, setMentionOpen] = createSignal(false)
    let fallbackRenders = 0

    function Probe() {
      const composio = useComposioApps(() => ({
        enabled: mentionOpen(),
        status: "connected",
        limit: MENTION_COMPOSIO_APPS_LIMIT,
      }))
      const mcp = useMCPServersList(mentionOpen)
      const nativeApps = useNativeApps(mentionOpen)
      const policy = useThreadToolPolicy(
        () => "thread-restricted",
        () => mentionOpen()
      )

      const appLabel = () => {
        if (!mentionOpen()) return "closed"
        const apps = untrackedQueryData(composio)?.pages[0]?.apps ?? []
        const servers = untrackedQueryData(mcp)?.servers ?? []
        const native = untrackedQueryData(nativeApps)?.apps ?? []
        const p = policy()
        return [
          apps.map((a) => a.name).join(","),
          servers.map((s) => s.name).join(","),
          native.map((n) => n.name).join(","),
          p.status,
        ].join("|")
      }

      return (
        <div data-testid="composer-shell">
          <Show when={mentionOpen()}>
            <div data-testid="mention-result">{appLabel()}</div>
          </Show>
        </div>
      )
    }

    render(() => (
      <QueryClientProvider client={client}>
        <Loading
          fallback={(() => {
            fallbackRenders += 1
            return <div data-testid="root-fallback">loading</div>
          })()}
        >
          <Probe />
        </Loading>
      </QueryClientProvider>
    ))

    const shellNode = screen.getByTestId("composer-shell")
    expect(fallbackRenders).toBe(0)
    // Lazy observers do not fetch on mount.
    expect(mocks.listComposioApps).not.toHaveBeenCalled()

    // Proactive idle prefetch warms the exact same cache keys.
    prefetchMentionSources(
      {
        uid: "user-1",
        kgID: "",
        threadId: "thread-restricted",
        canWrite: true,
        includeWorkflows: false,
        includeFiles: false,
      },
      client
    )

    await waitFor(() => {
      expect(
        client.getQueryData([
          "thread-tool-policy",
          "user-1",
          "",
          "thread-restricted",
        ])
      ).toEqual(["linear_list_issues"])
      expect(client.getQueryData(["mcpServers", "user-1"])).toBeDefined()
      expect(client.getQueryData(["native-apps", "user-1"])).toBeDefined()
    })

    // Shell stayed mounted and never suspended during background warming.
    expect(screen.getByTestId("composer-shell")).toBe(shellNode)
    expect(fallbackRenders).toBe(0)

    const composioCallsBeforeOpen = mocks.listComposioApps.mock.calls.length
    const nativeCallsBeforeOpen = mocks.listNativeApps.mock.calls.length

    // Opening @ reads warmed data synchronously on the very first flush with
    // zero extra network calls.
    setMentionOpen(true)
    flush()

    expect(screen.getByTestId("mention-result")).toHaveTextContent(
      "Notion|Linear|GroupMe|known"
    )
    expect(mocks.listComposioApps.mock.calls.length).toBe(
      composioCallsBeforeOpen
    )
    expect(mocks.listNativeApps.mock.calls.length).toBe(nativeCallsBeforeOpen)
    expect(screen.getByTestId("composer-shell")).toBe(shellNode)
    expect(fallbackRenders).toBe(0)
  })
})
