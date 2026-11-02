import { flush } from "solid-js"
/// <reference lib="dom" />
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@solidjs/testing-library"
import { QueryClient, QueryClientProvider } from "@tanstack/solid-query"
import { Show } from "solid-js"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { readStarterRecord } from "@/lib/workflowRecommendations"
import { setTestFlags, WORKFLOW_FLAGS_ON } from "@/test/featureFlags"
import { useWorkflowStarter } from "./useWorkflowRecommendations"

const state = vi.hoisted(() => ({
  list: [] as unknown[],
  openTarget: vi.fn(),
  fetches: 0,
}))

vi.mock(
  "@/hooks/useFeatures",
  async () => (await import("@/test/featureFlags")).featuresMock
)

vi.mock("@/hooks/useAuth", () => ({
  useAuth: () => ({ user: () => ({ uid: "starter-user" }) }),
}))
vi.mock("@/lib/fetchDittoAPI", () => ({
  fetchDittoAPIOrThrow: () => {
    state.fetches += 1
    return Promise.resolve({ recommendations: state.list })
  },
}))
vi.mock("@/components/workflows/workflowNavigation", () => ({
  openWorkflowTarget: state.openTarget,
}))

const rec = (id: string, confidence: number) => ({
  id,
  title: `Suggestion ${id}`,
  confidence,
  occurrences: [],
  status: "open",
})

function Starter() {
  const starter = useWorkflowStarter()
  return (
    <Show when={starter.recommendation()} fallback={<p>No starter</p>}>
      {(r) => (
        <>
          <button type="button" onClick={() => starter.open(r())}>
            {r().title}
          </button>
          <button type="button" onClick={() => starter.dismiss(r())}>
            Close
          </button>
        </>
      )}
    </Show>
  )
}

function renderStarter() {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  })
  return render(() => (
    <QueryClientProvider client={client}>
      <Starter />
    </QueryClientProvider>
  ))
}

beforeEach(() => {
  window.localStorage.clear()
  state.openTarget.mockReset()
  state.fetches = 0
  setTestFlags(WORKFLOW_FLAGS_ON)
  flush()
})
afterEach(() => {
  cleanup()
  vi.useRealTimers()
})

describe("useWorkflowStarter", () => {
  it("offers the strongest sure suggestion, once a week", async () => {
    state.list = [rec("weak", 0.8), rec("strong", 0.93), rec("sure", 0.88)]
    renderStarter()
    fireEvent.click(
      await screen.findByRole("button", { name: "Suggestion strong" })
    )
    flush()
    expect(state.openTarget).toHaveBeenCalledWith({
      recommendationId: "strong",
      fromStarter: true,
    })
    flush()
    expect(await screen.findByText("No starter")).toBeVisible()
    flush()
    expect(readStarterRecord("starter-user")).toMatchObject({
      id: "strong",
      used: true,
    })
    cleanup()

    // The same week, even with another strong suggestion open: nothing.
    renderStarter()
    await new Promise((done) => setTimeout(done, 20))
    flush()
    expect(screen.getByText("No starter")).toBeVisible()
  })

  it("keeps offering the week's one until it is used", async () => {
    state.list = [rec("strong", 0.93)]
    renderStarter()
    await screen.findByRole("button", { name: "Suggestion strong" })
    cleanup()
    // A stronger one arrives mid-week; the week's offer stays the same.
    state.list = [rec("stronger", 0.99), rec("strong", 0.93)]
    renderStarter()
    flush()
    expect(
      await screen.findByRole("button", { name: "Suggestion strong" })
    ).toBeVisible()
  })

  it("starts a new week after seven days", async () => {
    window.localStorage.setItem(
      "ditto.workflowRecommendations.starter.starter-user",
      JSON.stringify({
        id: "old",
        at: Date.now() - 8 * 24 * 60 * 60 * 1000,
        used: true,
      })
    )
    state.list = [rec("fresh", 0.9)]
    renderStarter()
    flush()
    expect(
      await screen.findByRole("button", { name: "Suggestion fresh" })
    ).toBeVisible()
    await waitFor(() =>
      expect(readStarterRecord("starter-user")?.id).toBe("fresh")
    )
  })

  it("never offers a suggestion below 0.85", async () => {
    state.list = [rec("unsure", 0.84)]
    renderStarter()
    await new Promise((done) => setTimeout(done, 20))
    flush()
    expect(screen.getByText("No starter")).toBeVisible()
    flush()
    expect(readStarterRecord("starter-user")).toBeUndefined()
  })

  it("is closed for good by its ×, remembered for that suggestion", async () => {
    state.list = [rec("strong", 0.93), rec("next", 0.9)]
    renderStarter()
    await screen.findByRole("button", { name: "Suggestion strong" })
    fireEvent.click(screen.getByRole("button", { name: "Close" }))
    // Closing isn't using it, and nothing else takes its place this week.
    flush()
    expect(await screen.findByText("No starter")).toBeVisible()
    flush()
    expect(state.openTarget).not.toHaveBeenCalled()
    flush()
    expect(readStarterRecord("starter-user")?.used).toBeUndefined()
    cleanup()

    // A week later the closed one is never offered again; the next is.
    vi.useFakeTimers({ toFake: ["Date"] })
    vi.setSystemTime(Date.now() + 8 * 24 * 60 * 60 * 1000)
    renderStarter()
    flush()
    expect(
      await screen.findByRole("button", { name: "Suggestion next" })
    ).toBeVisible()
    flush()
    expect(
      screen.queryByRole("button", { name: "Suggestion strong" })
    ).toBeNull()
  })

  it("offers nothing, and asks for nothing, with workflow_recommendations off", async () => {
    setTestFlags({ ...WORKFLOW_FLAGS_ON, workflow_recommendations: false })
    flush()
    state.list = [rec("strong", 0.93)]
    renderStarter()
    await new Promise((done) => setTimeout(done, 20))
    flush()
    expect(screen.getByText("No starter")).toBeVisible()
    flush()
    expect(state.fetches).toBe(0)
    flush()
    expect(readStarterRecord("starter-user")).toBeUndefined()
    // Turned on (a rollout): it loads and offers, with no remount.
    setTestFlags(WORKFLOW_FLAGS_ON)
    flush()
    flush()
    expect(
      await screen.findByRole("button", { name: "Suggestion strong" })
    ).toBeVisible()
  })
})
