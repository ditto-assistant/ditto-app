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
import { useWorkflowStarter } from "./useWorkflowRecommendations"

const state = vi.hoisted(() => ({
  list: [] as unknown[],
  openTarget: vi.fn(),
}))

vi.mock("@/hooks/useAuth", () => ({
  useAuth: () => ({ user: () => ({ uid: "starter-user" }) }),
}))
vi.mock("@/lib/fetchDittoAPI", () => ({
  fetchDittoAPIOrThrow: () => Promise.resolve({ recommendations: state.list }),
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
        <button type="button" onClick={() => starter.open(r())}>
          {r().title}
        </button>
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
    expect(state.openTarget).toHaveBeenCalledWith({
      recommendationId: "strong",
    })
    expect(await screen.findByText("No starter")).toBeVisible()
    expect(readStarterRecord("starter-user")).toMatchObject({
      id: "strong",
      used: true,
    })
    cleanup()

    // The same week, even with another strong suggestion open: nothing.
    renderStarter()
    await new Promise((done) => setTimeout(done, 20))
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
    expect(screen.getByText("No starter")).toBeVisible()
    expect(readStarterRecord("starter-user")).toBeUndefined()
  })
})
