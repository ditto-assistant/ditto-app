import { render, screen, waitFor } from "@solidjs/testing-library"
import { QueryClient, QueryClientProvider } from "@tanstack/solid-query"
import { beforeEach, describe, expect, it, vi } from "vitest"
import type { Session } from "@/api/sessions"
import { DittoHTTPError } from "@/types/errors"
import { useCloudDiscordDirectory } from "./useCloudDiscordDirectory"

const mocks = vi.hoisted(() => ({
  fetchDittoAPIOrThrow: vi.fn(),
  fallbackSessions: [] as Session[],
}))

vi.mock("@/hooks/useAuth", () => ({
  useAuth: () => ({
    user: () => ({ uid: "user-1" }),
  }),
}))

vi.mock("@/hooks/useActiveGraph", () => ({
  useActiveGraphKgID: () => () => "",
}))

vi.mock("@/lib/fetchDittoAPI", () => ({
  fetchDittoAPIOrThrow: mocks.fetchDittoAPIOrThrow,
}))

vi.mock("@/hooks/useAppScopedThreads", () => ({
  useAppScopedThreads: () => ({
    sessions: () => mocks.fallbackSessions,
    isPending: () => false,
    isFetching: () => false,
    isError: () => false,
    hasNextPage: () => false,
    fetchNextPage: () => Promise.resolve(),
    isSearchPending: () => false,
    refetch: () => Promise.resolve(),
  }),
}))

function Probe() {
  const dir = useCloudDiscordDirectory({ search: () => "" })
  return (
    <div>
      <span data-testid="count">{dir.sessions().length}</span>
      <span data-testid="accounts">
        {dir
          .accounts()
          .map((a) => a.handle)
          .join(",")}
      </span>
      <span data-testid="online">{String(dir.desktopOnline())}</span>
      <span data-testid="titles">
        {dir
          .sessions()
          .map((s) => s.title)
          .join("|")}
      </span>
    </div>
  )
}

describe("useCloudDiscordDirectory", () => {
  beforeEach(() => {
    mocks.fetchDittoAPIOrThrow.mockReset()
    mocks.fallbackSessions = []
  })

  it("fetches /chat-sidebar/discord-directory through a real QueryClientProvider", async () => {
    mocks.fetchDittoAPIOrThrow.mockResolvedValue({
      items: [
        {
          id: "external:discord-dm-1",
          title: "const",
          type: "external",
          status: "active",
          pinned: false,
          createdAt: "2026-12-01T00:00:00Z",
          updatedAt: "2026-12-01T00:00:00Z",
          lastActivityAt: "2026-12-01T00:00:00Z",
          metadata: {
            provider: "discord",
            source: "desktop-local",
            threadKind: "dm",
            desktopAccountId: "acct-1",
            desktopChannelId: "dm-1",
          },
        },
        {
          id: "external:discord-ch-1",
          title: "118 · ditto · Bittensor",
          type: "external",
          status: "active",
          pinned: false,
          createdAt: "2026-12-01T00:00:00Z",
          updatedAt: "2026-12-01T00:00:00Z",
          lastActivityAt: "2026-12-01T00:00:00Z",
          metadata: {
            provider: "discord",
            source: "desktop-local",
            threadKind: "channel",
            desktopAccountId: "acct-1",
            desktopChannelId: "ch-1",
            guildId: "guild-bt",
            guildName: "Bittensor",
          },
        },
      ],
      accounts: [
        {
          accountId: "acct-1",
          displayName: "Peyton",
          handle: "futuretrees",
          connected: true,
        },
      ],
      desktopOnline: true,
      truncated: false,
    })

    const client = new QueryClient({
      defaultOptions: { queries: { retry: false } },
    })
    render(() => (
      <QueryClientProvider client={client}>
        <Probe />
      </QueryClientProvider>
    ))

    await waitFor(() => {
      expect(screen.getByTestId("count").textContent).toBe("2")
    })
    expect(screen.getByTestId("accounts").textContent).toBe("futuretrees")
    expect(screen.getByTestId("online").textContent).toBe("true")
    expect(screen.getByTestId("titles").textContent).toBe(
      "const|118 · ditto · Bittensor"
    )
    const [urlBuilder] = mocks.fetchDittoAPIOrThrow.mock.calls[0] as [
      () => string,
    ]
    expect(urlBuilder()).toContain(
      "/api/v3/users/user-1/chat-sidebar/discord-directory"
    )
  })

  it("falls back to useAppScopedThreads when /discord-directory returns 404", async () => {
    mocks.fetchDittoAPIOrThrow.mockRejectedValue(
      new DittoHTTPError(404, "Not found")
    )
    mocks.fallbackSessions = [
      {
        id: "external:discord-legacy",
        title: "fallback-dm",
        type: "external",
        status: "active",
        pinned: false,
        createdAt: "2026-12-01T00:00:00Z",
        updatedAt: "2026-12-01T00:00:00Z",
        lastActivityAt: "2026-12-01T00:00:00Z",
        metadata: { provider: "discord", source: "desktop-local" },
      } as Session,
    ]

    const client = new QueryClient({
      defaultOptions: { queries: { retry: false } },
    })
    render(() => (
      <QueryClientProvider client={client}>
        <Probe />
      </QueryClientProvider>
    ))

    await waitFor(() => {
      expect(screen.getByTestId("titles").textContent).toBe("fallback-dm")
    })
    expect(screen.getByTestId("count").textContent).toBe("1")
    expect(screen.getByTestId("online").textContent).toBe("undefined")
  })

  it("preserves omitted desktopOnline as undefined so the pane can fall back to connector status", async () => {
    mocks.fetchDittoAPIOrThrow.mockResolvedValue({
      items: [],
      accounts: [],
      truncated: false,
    })

    const client = new QueryClient({
      defaultOptions: { queries: { retry: false } },
    })
    render(() => (
      <QueryClientProvider client={client}>
        <Probe />
      </QueryClientProvider>
    ))

    await waitFor(() => {
      expect(mocks.fetchDittoAPIOrThrow).toHaveBeenCalledTimes(1)
    })
    expect(screen.getByTestId("online").textContent).toBe("undefined")
  })
})
