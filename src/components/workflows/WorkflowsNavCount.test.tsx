import { flush } from "solid-js"
/// <reference lib="dom" />
import { cleanup, render, screen, waitFor } from "@solidjs/testing-library"
import { QueryClient, QueryClientProvider } from "@tanstack/solid-query"
import { Loading } from "solid-js"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

import { markRecommendationsSeen } from "@/lib/workflowRecommendations"
import { setTestFlags, WORKFLOW_FLAGS_ON } from "@/test/featureFlags"
import { SettingsNavCount } from "./WorkflowsNavCount"

const state = vi.hoisted(() => ({ list: [] as unknown[] }))

vi.mock(
  "@/hooks/useFeatures",
  async () => (await import("@/test/featureFlags")).featuresMock
)

vi.mock("@/hooks/useAuth", () => ({
  useAuth: () => ({ user: () => ({ uid: "nav-user" }) }),
}))
vi.mock("@/lib/fetchDittoAPI", () => ({
  fetchDittoAPIOrThrow: () => Promise.resolve({ recommendations: state.list }),
}))

const open = (id: string) => ({
  id,
  title: `Suggestion ${id}`,
  confidence: 0.9,
  occurrences: [],
  status: "open",
})

function renderNav(tab: "workflows" | "models" = "workflows") {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  })
  return render(() => (
    <QueryClientProvider client={client}>
      <Loading fallback={<p data-testid="suspended" />}>
        <button type="button">
          Workflows
          <SettingsNavCount tab={tab} />
        </button>
      </Loading>
    </QueryClientProvider>
  ))
}

beforeEach(() => {
  window.localStorage.clear()
  state.list = []
  setTestFlags(WORKFLOW_FLAGS_ON)
  flush()
})
afterEach(cleanup)

describe("SettingsNavCount", () => {
  it("counts new suggestions on Workflows and clears once they are seen", async () => {
    state.list = [open("a"), open("b")]
    const { container } = renderNav()

    flush()
    expect(screen.queryByTestId("suspended")).not.toBeInTheDocument()
    await waitFor(() =>
      expect(
        container.querySelector("[data-workflows-nav-count]")
      ).toHaveTextContent("2")
    )

    flush()
    expect(
      screen.getByRole("button", { name: /2 suggested workflows/ })
    ).toBeInTheDocument()

    // Opening the Workflows page marks them seen.
    markRecommendationsSeen("nav-user", ["a", "b"])
    await waitFor(() =>
      expect(container.querySelector("[data-workflows-nav-count]")).toBeNull()
    )
  })

  it("shows nothing when there are no open suggestions", async () => {
    const { container } = renderNav()
    await new Promise((done) => setTimeout(done, 20))

    flush()
    expect(container.querySelector("[data-workflows-nav-count]")).toBeNull()
  })

  it("belongs to the Workflows item only", async () => {
    state.list = [open("a")]
    const { container } = renderNav("models")
    await new Promise((done) => setTimeout(done, 20))

    flush()
    expect(container.querySelector("[data-workflows-nav-count]")).toBeNull()
  })

  it("shows no count with workflow_recommendations off, and never suspends", async () => {
    setTestFlags({ ...WORKFLOW_FLAGS_ON, workflow_recommendations: false })
    flush()
    state.list = [open("a"), open("b")]
    const { container } = renderNav()
    await new Promise((done) => setTimeout(done, 20))

    flush()
    expect(screen.queryByTestId("suspended")).not.toBeInTheDocument()

    flush()
    expect(container.querySelector("[data-workflows-nav-count]")).toBeNull()

    flush()
    expect(screen.getByRole("button").textContent).toBe("Workflows")
  })
})
