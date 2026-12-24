import { cleanup, render, renderHook } from "@solidjs/testing-library"
import {
  focusManager,
  QueryClient,
  QueryClientProvider,
} from "@tanstack/solid-query"
import { flush, For, type ParentProps } from "solid-js"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

/**
 * What an open, idle app asks the backend for, minute by minute. Real query
 * hooks and a real QueryClient; only the network and the clock are fake.
 */
const mocks = vi.hoisted(() => ({
  get: vi.fn(),
  listAutomations: vi.fn(),
  listRecipes: vi.fn(),
}))

vi.mock("@/hooks/useAuth", () => ({
  useAuth: () => ({ user: () => ({ uid: "user-1" }) }),
}))
vi.mock("@/hooks/useActiveGraph", () => {
  const graph = { ready: true, kgID: "", alias: "main", canWrite: true }
  return {
    useActiveGraphKgID: () => () => "",
    useActiveGraphState: () => () => graph,
  }
})
vi.mock("@/lib/fetchDittoAPI", async (original) => ({
  ...(await original<typeof import("@/lib/fetchDittoAPI")>()),
  fetchDittoAPIOrThrow: (url: string) => mocks.get(url),
}))
vi.mock("@/api/automations", async (original) => ({
  ...(await original<typeof import("@/api/automations")>()),
  listAutomations: mocks.listAutomations,
}))
vi.mock("@/api/recipes", async (original) => ({
  ...(await original<typeof import("@/api/recipes")>()),
  listRecipes: mocks.listRecipes,
}))

import { provideCard } from "@/a2ui/providers/live"
import { useTaskCards } from "@/components/chat-message/useTaskCards"
import { WorkflowActionProposalCard } from "@/components/chat-message/WorkflowActionProposalCard"
import { WorkflowActionProposalSchema } from "@/components/chat-message/workflowActionProposalCardProtocol"
import { WorkflowCard } from "@/components/chat-message/WorkflowCard"
import { useAgentJobsList, useRunningJobCount } from "./useAgentJobs"
import { useAgentTools } from "./useAgentTools"

const MINUTE = 60_000
let client: QueryClient
const Provider = (props: ParentProps) => (
  <QueryClientProvider client={client}>{props.children}</QueryClientProvider>
)

async function pass(ms: number) {
  await vi.advanceTimersByTimeAsync(ms)
  flush()
}

const listCalls = () =>
  mocks.listAutomations.mock.calls.length + mocks.listRecipes.mock.calls.length

beforeEach(() => {
  vi.useFakeTimers()
  focusManager.setFocused(true)
  client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  mocks.get.mockReset().mockResolvedValue({ jobs: [], total: 0 })
  mocks.listAutomations.mockReset().mockResolvedValue({
    ok: { automations: [{ id: "a1", enabled: true }] },
  })
  mocks.listRecipes.mockReset().mockResolvedValue({
    ok: { recipes: [{ id: "r1", name: "Digest", inputSchema: [] }] },
  })
})

afterEach(() => {
  cleanup()
  client.clear()
  focusManager.setFocused(undefined)
  vi.useRealTimers()
})

describe("idle polling", () => {
  it("never asks for a running-task count that no badge draws", async () => {
    renderHook(() => useRunningJobCount(() => false), { wrapper: Provider })
    await pass(5 * MINUTE)
    expect(mocks.get).not.toHaveBeenCalled()
  })

  it("keeps a drawn running-task count fresh", async () => {
    renderHook(() => useRunningJobCount(() => true), { wrapper: Provider })
    await pass(0)
    expect(mocks.get).toHaveBeenCalledTimes(2)
    await pass(MINUTE)
    // Socket down in this test: both statuses every 15 s.
    expect(mocks.get).toHaveBeenCalledTimes(10)
  })

  it("loads the composer's job list once, while a visible list keeps polling", async () => {
    const composer = renderHook(
      () => useAgentJobsList(undefined, { poll: false }),
      { wrapper: Provider }
    )
    await pass(5 * MINUTE)
    expect(mocks.get).toHaveBeenCalledTimes(1)
    composer.cleanup()

    mocks.get.mockClear()
    renderHook(() => useAgentJobsList(), { wrapper: Provider })
    await pass(0)
    mocks.get.mockClear()
    await pass(MINUTE)
    expect(mocks.get).toHaveBeenCalledTimes(4)
  })

  it("answers a task question from known jobs when the refresh hangs", async () => {
    client.setQueryData(["agent-jobs", "all", "", "user-1"], {
      jobs: [
        {
          id: "job",
          title: "Known task",
          prompt: "Known task",
          status: "running",
          modelCalls: 0,
          totalTokens: 0,
        },
      ],
      total: 1,
    })
    mocks.get.mockReturnValue(new Promise(() => {}))
    renderHook(() => useTaskCards(), { wrapper: Provider })
    let card: unknown
    void provideCard("show my tasks").then((answer) => {
      card = answer?.card
    })
    await pass(2_900)
    expect(card).toBeUndefined()
    await pass(200)
    expect(JSON.stringify(card)).toContain("Known task")
  })

  it("polls the tool catalog only while an access request is waiting", async () => {
    const catalog = (accessStatus: string) => ({
      tools: [],
      connections: [{ id: "c1", name: "CRM", group: "mcp", accessStatus }],
    })
    mocks.get.mockResolvedValue(catalog("pending"))
    renderHook(() => useAgentTools(), { wrapper: Provider })
    await pass(0)
    expect(mocks.get).toHaveBeenCalledTimes(1)
    await pass(30_000)
    expect(mocks.get).toHaveBeenCalledTimes(3)

    mocks.get.mockResolvedValue(catalog("approved"))
    await pass(15_000)
    expect(mocks.get).toHaveBeenCalledTimes(4)
    await pass(5 * MINUTE)
    expect(mocks.get).toHaveBeenCalledTimes(4)
  })

  it("leaves saved workflow cards idle and refreshes them on focus", async () => {
    render(() => (
      <Provider>
        <For each={["r1", "r1", "r1"]}>
          {(id) => (
            <WorkflowCard
              card={{ recipeId: id, name: "Digest", state: "active" } as never}
            />
          )}
        </For>
      </Provider>
    ))
    await pass(1_000)
    const loaded = listCalls()
    expect(loaded).toBeGreaterThan(0)
    await pass(5 * MINUTE)
    expect(listCalls()).toBe(loaded)

    focusManager.setFocused(false)
    focusManager.setFocused(true)
    await pass(0)
    expect(listCalls()).toBe(loaded + 2)
  })

  it("watches an undecided workflow action until another device decides it", async () => {
    const proposal = WorkflowActionProposalSchema.parse({
      kind: "workflow_action_proposal",
      status: "pending",
      action: "pause",
      recipeId: "r1",
      automationId: "a1",
      name: "Digest",
      schedule: "every day at 8:00 AM",
      summary: "It will stop.",
    })
    const view = render(() => (
      <Provider>
        <WorkflowActionProposalCard proposal={proposal} />
      </Provider>
    ))
    await pass(1_000)
    expect(mocks.listAutomations).toHaveBeenCalledTimes(1)
    expect(view.queryByText("Paused")).toBeNull()

    mocks.listAutomations.mockResolvedValue({
      ok: { automations: [{ id: "a1", enabled: false }] },
    })
    await pass(30_000)
    expect(view.getByText("Paused")).toBeInTheDocument()
    expect(mocks.listAutomations).toHaveBeenCalledTimes(2)
    await pass(5 * MINUTE)
    expect(mocks.listAutomations).toHaveBeenCalledTimes(2)
    // A pause is never settled by the workflow list.
    expect(mocks.listRecipes).toHaveBeenCalledTimes(1)
  })
})
