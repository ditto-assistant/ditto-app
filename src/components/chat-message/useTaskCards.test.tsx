import { flush } from "solid-js"
import { cleanup, render, screen, waitFor } from "@solidjs/testing-library"
import {
  QueryClient,
  QueryClientProvider,
  useQuery,
} from "@tanstack/solid-query"
import { createSignal, Loading } from "solid-js"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { clearCardProviders, provideCard } from "@/a2ui/providers/live"
import { AgentJobSchema } from "@/api/agentJobs"
import { useTaskCards } from "./useTaskCards"

const [uid, setUID] = createSignal("user-a")
const [kg, setKG] = createSignal("graph-a")
const api = vi.hoisted(() => ({ list: vi.fn() }))
const key = () => ["agent-jobs", "all", kg(), uid()]

vi.mock("@/api/agentJobs", async (original) => ({
  ...(await original<typeof import("@/api/agentJobs")>()),
  getAgentJobArtifacts: vi.fn(async () => ({ manifest: [] })),
  listAgentJobEvents: vi.fn(async () => ({ events: [] })),
}))

vi.mock("@/hooks/useAuth", () => ({
  useAuth: () => ({ user: () => ({ uid: uid() }) }),
}))
vi.mock("@/hooks/useActiveGraph", () => ({ useActiveGraphKgID: () => kg }))
vi.mock("@/hooks/useAgentJobs", () => ({
  useAgentJobsList: () =>
    useQuery(() => ({
      queryKey: key(),
      queryFn: () => api.list(uid(), kg()),
      staleTime: Infinity,
    })),
}))

const list = (title: string) => ({
  jobs: [
    AgentJobSchema.parse({
      id: "job",
      userId: uid(),
      kgId: kg(),
      workspaceId: "workspace",
      title,
      prompt: title,
      status: "completed",
      model: "model",
      billingMode: "credits",
      timeoutSeconds: 600,
      tools: [],
      modelCalls: 0,
      inputTokens: 0,
      outputTokens: 0,
      totalTokens: 0,
      estimatedCostMillicents: 0,
      runtimeSeconds: 0,
      createdAt: "2026-09-15T00:00:00Z",
      updatedAt: "2026-09-15T00:00:00Z",
    }),
  ],
  total: 1,
})

beforeEach(() => {
  setUID("user-a")
  flush()
  setKG("graph-a")
  flush()
  api.list.mockReset()
  api.list.mockImplementation(async () => list("Cached task"))
})
afterEach(() => {
  cleanup()
  clearCardProviders()
})

const mount = (client: QueryClient) => {
  const Composer = () => {
    const cards = useTaskCards()
    return (
      <div>
        <textarea aria-label="Message" />
        <output>
          {cards
            .tasks()
            .map((task) => task.title)
            .join(", ")}
        </output>
      </div>
    )
  }
  render(() => (
    <QueryClientProvider client={client}>
      <Loading fallback={<p>Composer fallback</p>}>
        <Composer />
      </Loading>
    </QueryClientProvider>
  ))
}

describe("useTaskCards", () => {
  it("finds title-less tasks using distinctive words beyond their display label", async () => {
    const client = new QueryClient({
      defaultOptions: { queries: { retry: false } },
    })
    const rows = list("")
    rows.jobs[0].prompt = "# Workflow context\nInspect the billing webhook"
    rows.jobs[0].subjobLabel = "Audit backend"
    client.setQueryData(key(), rows)
    api.list.mockResolvedValue(rows)
    mount(client)
    await screen.findByText("Audit backend")
    const result = await provideCard("show details for task billing webhook")
    expect(result?.card.title).toBe("Audit backend")
  })

  it("keeps the composer attached and focused when a warm job query refreshes", async () => {
    const client = new QueryClient({
      defaultOptions: { queries: { retry: false } },
    })
    client.setQueryData(key(), list("Cached task"))
    flush()
    mount(client)
    const input = await screen.findByRole("textbox", { name: "Message" })
    await screen.findByText("Cached task")
    input.focus()
    const removals: Node[] = []
    const observer = new MutationObserver((records) => {
      for (const record of records)
        for (const node of record.removedNodes)
          if (node === input || node.contains(input)) removals.push(node)
    })
    observer.observe(document.body, { childList: true, subtree: true })
    for (let attempt = 0; attempt < 3; attempt += 1) {
      await client.refetchQueries({ queryKey: key(), exact: true })
      await new Promise((resolve) => setTimeout(resolve, 5))
    }
    expect(removals).toEqual([])
    expect(document.activeElement).toBe(input)
    expect(screen.queryByText("Composer fallback")).toBeNull()
    observer.disconnect()
    client.clear()
  })

  it("follows account and graph keys even when their cached timestamps match", async () => {
    const client = new QueryClient({
      defaultOptions: { queries: { retry: false } },
    })
    client.setQueryData(key(), list("First graph"), { updatedAt: 100 })
    flush()
    client.setQueryData(
      ["agent-jobs", "all", "graph-b", "user-a"],
      list("Second graph"),
      { updatedAt: 100 }
    )
    flush()
    client.setQueryData(
      ["agent-jobs", "all", "graph-b", "user-b"],
      list("Other account"),
      { updatedAt: 100 }
    )
    flush()
    mount(client)
    await screen.findByText("First graph")
    setKG("graph-b")
    flush()
    await screen.findByText("Second graph")
    setUID("user-b")
    flush()
    await screen.findByText("Other account")
    client.clear()
  })

  it("updates cards for multiple writes with the same query timestamp", async () => {
    const client = new QueryClient({
      defaultOptions: { queries: { retry: false } },
    })
    client.setQueryData(key(), list("Original"), { updatedAt: 100 })
    flush()
    mount(client)
    await screen.findByText("Original")
    client.setQueryData(key(), list("Latest task"), { updatedAt: 100 })
    flush()
    await waitFor(() =>
      expect(screen.getByText("Latest task")).toBeInTheDocument()
    )
    client.clear()
  })

  it("reads the jobs again when a message asks about them", async () => {
    const client = new QueryClient({
      defaultOptions: { queries: { retry: false } },
    })
    client.setQueryData(key(), list("Old task"))
    api.list.mockResolvedValue(list("New task"))
    mount(client)
    await screen.findByText("Old task")

    await provideCard("show dark mode settings")
    expect(api.list).not.toHaveBeenCalled()

    const result = await provideCard("show my tasks")
    expect(api.list).toHaveBeenCalledTimes(1)
    expect(JSON.stringify(result?.card)).toContain("New task")
    client.clear()
  })

  it("answers from the last known jobs when the refresh hangs", async () => {
    const client = new QueryClient({
      defaultOptions: { queries: { retry: false } },
    })
    client.setQueryData(key(), list("Known task"))
    api.list.mockImplementation(() => new Promise(() => {}))
    mount(client)
    await screen.findByText("Known task")
    vi.useFakeTimers()
    try {
      const answer = provideCard("show my tasks")
      await vi.advanceTimersByTimeAsync(3_000)
      expect(JSON.stringify((await answer)?.card)).toContain("Known task")
    } finally {
      vi.useRealTimers()
    }
    client.clear()
  })
})
