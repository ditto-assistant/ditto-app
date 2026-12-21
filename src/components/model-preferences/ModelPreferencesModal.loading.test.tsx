import { flush } from "solid-js"
import { cleanup, render, screen } from "@solidjs/testing-library"
import { afterEach, expect, it, vi } from "vitest"
import { ModelPreferencesModal } from "./ModelPreferencesModal"

const state = vi.hoisted(() => ({ pending: true, graphStatus: "main" }))
vi.mock("@/hooks/useAuth", () => ({
  useAuth: () => ({ user: () => ({ uid: "qa" }), isLoading: () => false }),
}))
vi.mock("@/hooks/useKeyStorage", () => ({
  useSavedKeys: () => () => undefined,
  useUserKeyStorage: () => ({ isPending: true }),
}))
vi.mock("@/hooks/useChatGPT", () => ({
  useChatGPTConnected: () => () => false,
}))
vi.mock("@/hooks/useActiveGraph", () => ({
  useActiveGraphKgID: () => () => "main",
  useActiveGraphState: () => () => ({
    ready: state.graphStatus === "main",
    status: state.graphStatus,
  }),
}))
vi.mock("@/hooks/useResourceBilling", () => ({
  useResourceBilling: () => ({
    snapshot: () => undefined,
    query: {
      get isPending() {
        return state.pending
      },
      isFetching: false,
      refetch: vi.fn(),
    },
  }),
}))
afterEach(cleanup)
it("keeps pending idle model-access queries in loading instead of failure", () => {
  state.graphStatus = "main"
  state.pending = true
  render(() => <ModelPreferencesModal />)
  flush()
  expect(screen.getByText("Checking model access…")).toBeVisible()
  expect(screen.queryByRole("button", { name: "Retry" })).toBeNull()
})
it("shows retry after a settled model-access failure", () => {
  state.graphStatus = "main"
  state.pending = false
  render(() => <ModelPreferencesModal />)
  flush()
  expect(screen.getByRole("button", { name: "Retry" })).toBeEnabled()
  expect(screen.queryByText("Checking model access…")).toBeNull()
})

it.each(["loading", "missing"])(
  "distinguishes %s workspace from billing failure",
  (status) => {
    state.graphStatus = status
    state.pending = true
    render(() => <ModelPreferencesModal />)
    flush()
    expect(screen.getByRole("status")).toHaveTextContent(
      status === "missing"
        ? "This workspace is unavailable. Choose another workspace."
        : "Checking model access…"
    )
    expect(screen.queryByRole("button", { name: "Retry" })).toBeNull()
  }
)
