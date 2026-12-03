import { cleanup, render, screen } from "@solidjs/testing-library"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { type ChatAgent, ChatAgentSchema } from "@/api/chatAgents"
import type { Session } from "@/api/sessions"
import { useAgentPaneDirectory } from "./agentPane"

const mocks = vi.hoisted(() => ({
  agents: [] as ChatAgent[],
  firstPartyApps: [] as ChatAgent[],
  sessions: [] as Session[],
  providers: [] as { provider: string; total: number; unread?: number }[],
}))

vi.mock("@/hooks/useActiveGraph", () => ({
  useActiveGraphState: () => () => ({
    alias: "main",
    kgID: "",
    status: "main" as const,
    label: "Personal Space",
    canWrite: true,
    canAdminister: true,
    owned: true,
    mode: "personal" as const,
    ready: true,
  }),
}))
vi.mock("@/hooks/useChatAgentDirectory", () => ({
  useChatAgentDirectory: () => ({
    agents: () => mocks.agents,
    firstPartyApps: () => mocks.firstPartyApps,
    isPending: () => false,
    isFetching: () => false,
    isError: () => false,
    hasNextPage: () => false,
    fetchNextPage: vi.fn(),
    refetch: vi.fn(),
  }),
}))
vi.mock("@/hooks/useThreads", () => ({
  useThreads: () => ({
    sessions: () => mocks.sessions,
    activeThreadId: () => null,
    sidebarCounts: () => ({
      total: 0,
      pinnedTotal: 0,
      unreadTotal: 0,
      unreadMessages: 0,
      agentsTotal: 0,
      providers: mocks.providers,
    }),
  }),
}))

const agent = (id: string, extra: Partial<ChatAgent> = {}): ChatAgent =>
  ChatAgentSchema.parse({
    id,
    kind: "chat",
    name: id,
    mainThreadId: `${id}-main`,
    status: "active",
    ...extra,
  })

function Harness() {
  const pane = useAgentPaneDirectory()
  return (
    <div>
      <div data-testid="ai-apps">
        {pane
          .aiApps()
          .map((a) => a.id)
          .join(",")}
      </div>
      <div data-testid="agents">
        {pane
          .others()
          .map((a) => a.id)
          .join(",")}
      </div>
      <div data-testid="clients">
        {pane
          .clients()
          .map((a) => a.id)
          .join(",")}
      </div>
      <div data-testid="routers">
        {pane
          .routers()
          .map((a) => a.id)
          .join(",")}
      </div>
      <div data-testid="apps">
        {pane
          .apps()
          .map((a) => a.provider)
          .join(",")}
      </div>
    </div>
  )
}

beforeEach(() => {
  mocks.agents = []
  mocks.firstPartyApps = []
  mocks.sessions = []
  mocks.providers = []
})

afterEach(() => {
  cleanup()
})

describe("useAgentPaneDirectory Router placement", () => {
  it("removes inference: Router entries from Apps and Agents and moves them into routers even when returned via firstPartyApps", () => {
    const claude = agent("ai-claude", {
      name: "Claude",
      metadata: {
        mcpAutoCreated: true,
        logoKey: "claude",
        sidebarApp: {
          placement: "apps",
          category: "ai",
          slug: "claude",
          displayName: "Claude",
          logoKey: "claude",
        },
      },
    })
    const routerOnlyInFirstPartyApps = agent("inference:laptop", {
      name: "inference:laptop",
      mainThreadId: "inference:laptop",
      metadata: {
        mcpAutoCreated: true,
        sidebarApp: {
          placement: "apps",
          category: "ai",
          slug: "inference:laptop",
        },
      },
    })
    const routerExternalId = agent("external:inference-0b16c0000000", {
      name: "inference:work",
      mainThreadId: "external:inference-0b16c0000000",
      metadata: {
        sidebarApp: {
          placement: "apps",
          category: "ai",
          slug: "work",
        },
      },
    })
    const routerByConnection = agent("router-conn-1", {
      name: "CI Router",
      connections: [
        {
          id: "conn-1",
          agentId: "router-conn-1",
          kind: "inference_endpoint",
          refId: "ep-ci",
          name: "CI Router",
          sessionCooldownSeconds: 600,
          createdAt: new Date("2026-01-01T00:00:00Z"),
          lastUsedAt: null,
          expiresAt: null,
          revokedAt: null,
        },
      ],
    })
    const dittoCodeEndpoint = agent("inference:ditto-code", {
      name: "inference:ditto-code",
      metadata: {
        inference: { endpointId: "ep-code", systemKind: "ditto-code" },
      },
    })
    const opsAgent = agent("ops", { name: "Ops agent" })

    mocks.providers = [{ provider: "telegram", total: 5 }]
    mocks.firstPartyApps = [claude, routerOnlyInFirstPartyApps]
    mocks.agents = [
      opsAgent,
      claude,
      routerExternalId,
      routerByConnection,
      dittoCodeEndpoint,
    ]

    render(() => <Harness />)

    expect(screen.getByTestId("apps").textContent).toBe("telegram")
    expect(screen.getByTestId("ai-apps").textContent).toBe("ai-claude")
    expect(screen.getByTestId("agents").textContent).toBe("ops")
    expect(screen.getByTestId("clients").textContent).toBe("")
    expect(screen.getByTestId("routers").textContent).toBe(
      "external:inference-0b16c0000000,router-conn-1,inference:laptop"
    )
  })
})
