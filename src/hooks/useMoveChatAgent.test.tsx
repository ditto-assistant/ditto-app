/// <reference lib="dom" />
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@solidjs/testing-library"
import { QueryClient, QueryClientProvider } from "@tanstack/solid-query"
import { createSignal, flush } from "solid-js"
import { afterEach, describe, expect, it, vi } from "vitest"
import { BITTENSOR_DISCORD_QUERY_KEY } from "./useBittensorDiscord"
import {
  CHAT_AGENTS_QUERY_KEY,
  useChatAgents,
  useMoveChatAgent,
} from "./useChatAgents"

const mocks = vi.hoisted(() => ({
  moveChatAgent: vi.fn(),
  fetchDittoAPIOrThrow: vi.fn(),
  toastSuccess: vi.fn(),
  toastError: vi.fn(),
}))

vi.mock("@/hooks/useAuth", () => ({
  useAuth: () => ({ user: () => ({ uid: "user-peyton" }) }),
}))

vi.mock("@/api/chatAgents", async (original) => ({
  ...(await original<typeof import("@/api/chatAgents")>()),
  moveChatAgent: (...args: unknown[]) => mocks.moveChatAgent(...args),
}))

vi.mock("@/lib/fetchDittoAPI", () => ({
  fetchDittoAPIOrThrow: (url: string | (() => string), ...rest: unknown[]) =>
    mocks.fetchDittoAPIOrThrow(
      typeof url === "function" ? url() : url,
      ...rest
    ),
}))

vi.mock("@/lib/toast", () => ({
  toast: {
    success: (...args: unknown[]) => mocks.toastSuccess(...args),
    error: (...args: unknown[]) => mocks.toastError(...args),
  },
}))

afterEach(() => {
  cleanup()
  vi.clearAllMocks()
})

describe("useMoveChatAgent and space-scoped useChatAgents", () => {
  it("invalidates Bittensor Discord connections and chat agents after moving an agent to a company Space", async () => {
    mocks.moveChatAgent.mockResolvedValue({
      ok: {
        agent: {
          id: "agent-sn118",
          kind: "chat",
          name: "SN118 Bot",
          mainThreadId: "agent-sn118",
          kgId: "app_subnet-f9fe90_u1",
          status: "active",
          pinned: false,
          threadCount: 1,
          lastActivityAt: null,
          metadata: {},
          connections: [],
        },
        moved: {
          agents: 1,
          threads: 1,
          pairs: 3,
          artifacts: 0,
          jobs: 0,
          subjectsMoved: 0,
          subjectsCloned: 0,
          endpoints: 0,
          keys: 0,
        },
      },
    })

    const client = new QueryClient({
      defaultOptions: {
        queries: { retry: false },
        mutations: { retry: false },
      },
    })
    const invalidate = vi.spyOn(client, "invalidateQueries")

    function Probe() {
      const move = useMoveChatAgent()
      return (
        <button
          type="button"
          onClick={() =>
            void move.mutate({
              agentId: "agent-sn118",
              input: { targetKg: "app_subnet-f9fe90_u1" },
              destinationLabel: "Subnet",
            })
          }
        >
          Move
        </button>
      )
    }

    render(() => (
      <QueryClientProvider client={client}>
        <Probe />
      </QueryClientProvider>
    ))

    fireEvent.click(screen.getByRole("button", { name: "Move" }))
    await waitFor(() => expect(mocks.toastSuccess).toHaveBeenCalledOnce())
    flush()

    expect(mocks.moveChatAgent).toHaveBeenCalledWith(
      "agent-sn118",
      { targetKg: "app_subnet-f9fe90_u1" },
      undefined
    )
    expect(invalidate).toHaveBeenCalledWith({
      queryKey: [BITTENSOR_DISCORD_QUERY_KEY],
    })
    expect(invalidate).toHaveBeenCalledWith({
      queryKey: [CHAT_AGENTS_QUERY_KEY],
    })
  })

  it("queries chat agents for an explicit Space kg override and switches cleanly when kg changes", async () => {
    mocks.fetchDittoAPIOrThrow.mockImplementation(async (url: string) => {
      if (url.includes("kg=app_subnet-f9fe90_u1")) {
        return {
          agents: [
            {
              id: "1744000123456",
              kind: "chat",
              name: "SN118 Org Bot",
              mainThreadId: "1744000123456",
              kgId: "app_subnet-f9fe90_u1",
              status: "active",
              pinned: false,
              threadCount: 0,
              lastActivityAt: null,
              metadata: {},
              connections: [],
            },
          ],
        }
      }
      return {
        agents: [
          {
            id: "agent-personal",
            kind: "chat",
            name: "Personal Agent",
            mainThreadId: "agent-personal",
            kgId: "",
            status: "active",
            pinned: false,
            threadCount: 0,
            lastActivityAt: null,
            metadata: {},
            connections: [],
          },
        ],
      }
    })

    const client = new QueryClient({
      defaultOptions: { queries: { retry: false } },
    })
    const [selectedKg, setSelectedKg] = createSignal("")

    function Probe() {
      const agents = useChatAgents({
        kg: selectedKg,
        dittoAgentsOnly: true,
      })
      return (
        <div data-testid="agent-names">
          {agents.isSuccess
            ? (agents.data?.agents ?? []).map((a) => a.name).join(",")
            : "loading"}
        </div>
      )
    }

    render(() => (
      <QueryClientProvider client={client}>
        <Probe />
      </QueryClientProvider>
    ))

    await waitFor(() =>
      expect(screen.getByTestId("agent-names").textContent).toBe(
        "Personal Agent"
      )
    )
    expect(mocks.fetchDittoAPIOrThrow).toHaveBeenCalledWith(
      "/api/v5/chat-agents?ditto_agents_only=true",
      expect.anything(),
      expect.anything()
    )

    setSelectedKg("app_subnet-f9fe90_u1")
    flush()

    await waitFor(() =>
      expect(screen.getByTestId("agent-names").textContent).toBe(
        "SN118 Org Bot"
      )
    )
    expect(mocks.fetchDittoAPIOrThrow).toHaveBeenCalledWith(
      "/api/v5/chat-agents?kg=app_subnet-f9fe90_u1&ditto_agents_only=true",
      expect.anything(),
      expect.anything()
    )
  })
})
