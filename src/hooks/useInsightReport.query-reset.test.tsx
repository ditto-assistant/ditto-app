import { flush } from "solid-js"
/// <reference lib="dom" />
import { cleanup, render, screen, waitFor } from "@solidjs/testing-library"
import { QueryClient, QueryClientProvider } from "@tanstack/solid-query"
import { createSignal, Loading, Show } from "solid-js"
import { afterEach, beforeEach, expect, it, vi } from "vitest"
import { useInsightReport } from "./useInsightReport"

const api = vi.hoisted(() => ({ latest: vi.fn() }))
const [uid, setUID] = createSignal<string | undefined>("a")
const [kg, setKG] = createSignal<string | undefined>("graph-a")
vi.mock("@/hooks/useAuth", () => ({
  useAuth: () => ({ user: () => (uid() ? { uid: uid() } : null) }),
}))
vi.mock("@/hooks/useActiveGraph", () => ({ useActiveGraphKgID: () => kg }))
vi.mock("@/api/insights", () => ({
  DAILY_ON_DEMAND_INSIGHT_LIMIT: 3,
  getLatestInsight: api.latest,
  generateInsight: vi.fn(),
  getInsight: vi.fn(),
}))
const report = { id: "report-a", summary: "A report", status: "ready" }
beforeEach(() => {
  setUID("a")
  setKG("graph-a")
  api.latest.mockReset()
  api.latest.mockResolvedValue({ ok: report })
})
afterEach(cleanup)
function mount() {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  })
  function Panel() {
    const insight = useInsightReport()
    return (
      <Show when={!insight.isLoading()} fallback={<span>Initial loading</span>}>
        <Show when={insight.report()} fallback={<span>Analyzing</span>}>
          {(value) => (
            <div>
              <span>{value().summary}</span>
              <button>Open Insights</button>
            </div>
          )}
        </Show>
      </Show>
    )
  }
  render(() => (
    <QueryClientProvider client={client}>
      <Loading fallback={<span>Shell fallback</span>}>
        <Panel />
      </Loading>
    </QueryClientProvider>
  ))
  return client
}
it("retains completed report DOM and focus through a real delayed reset, then adopts fresh and empty results", async () => {
  const client = mount()
  const text = await screen.findByText("A report")
  const button = screen.getByRole("button", { name: "Open Insights" })
  button.focus()
  let resolve!: (value: unknown) => void
  api.latest.mockImplementationOnce(
    () =>
      new Promise((r) => {
        resolve = r
      })
  )
  const reset = client.resetQueries({
    queryKey: ["insight-latest", "a", "graph-a"],
  })
  await waitFor(() =>
    expect(
      client.getQueryState(["insight-latest", "a", "graph-a"])?.fetchStatus
    ).toBe("fetching")
  )
  flush()
  expect(client.getQueryState(["insight-latest", "a", "graph-a"])?.status).toBe(
    "pending"
  )
  flush()
  expect(text.isConnected).toBe(true)
  flush()
  expect(document.activeElement).toBe(button)
  flush()
  expect(screen.queryByText("Analyzing")).toBeNull()
  flush()
  expect(screen.queryByText("Shell fallback")).toBeNull()
  resolve({ ok: { ...report, summary: "Updated report" } })
  await reset
  await screen.findByText("Updated report")
  flush()
  expect(screen.getByRole("button", { name: "Open Insights" })).toBe(button)
  flush()
  expect(document.activeElement).toBe(button)
  client.setQueryData(["insight-latest", "a", "graph-a"], null, {
    updatedAt: Date.now() + 1,
  })
  await screen.findByText("Analyzing")
  flush()
  expect(button.isConnected).toBe(false)
})
it("clears the report on graph, account and logout boundaries", async () => {
  const client = mount()
  await screen.findByText("A report")
  api.latest.mockImplementation(() => new Promise(() => {}))
  setKG("graph-b")
  await screen.findByText("Initial loading")
  flush()
  expect(screen.queryByText("A report")).toBeNull()
  client.setQueryData(["insight-latest", "b", "graph-b"], {
    ...report,
    summary: "B report",
  })
  setUID("b")
  await screen.findByText("B report")
  setUID(undefined)
  await screen.findByText("Initial loading")
  flush()
  expect(screen.queryByText("B report")).toBeNull()
})
it("retains warm data on transient errors but clears it on access denial", async () => {
  const client = mount()
  await screen.findByText("A report")
  api.latest.mockResolvedValue({ err: new Error("HTTP 503 temporary") })
  await client.refetchQueries({ queryKey: ["insight-latest"] })
  flush()
  expect(screen.getByText("A report")).toBeTruthy()
  api.latest.mockResolvedValue({ err: new Error("403 Forbidden") })
  await client.refetchQueries({ queryKey: ["insight-latest"] })
  await screen.findByText("Analyzing")
  flush()
  expect(screen.queryByText("A report")).toBeNull()
})
