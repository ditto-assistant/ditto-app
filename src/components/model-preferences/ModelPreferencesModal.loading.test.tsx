import { cleanup, render, screen } from "@solidjs/testing-library"
import { afterEach, expect, it, vi } from "vitest"
import { ModelPreferencesModal } from "./ModelPreferencesModal"

const state = vi.hoisted(() => ({ pending: true }))
vi.mock("@/hooks/useAuth", () => ({
  useAuth: () => ({ user: () => ({ uid: "qa" }), isLoading: () => false }),
}))
vi.mock("@/hooks/useActiveGraph", () => ({
  useActiveGraphState: () => () => ({ ready: true }),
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
  state.pending = true
  render(() => <ModelPreferencesModal />)
  expect(screen.getByText("Checking model access…")).toBeVisible()
  expect(screen.queryByRole("button", { name: "Retry" })).toBeNull()
})
it("shows retry after a settled model-access failure", () => {
  state.pending = false
  render(() => <ModelPreferencesModal />)
  expect(screen.getByRole("button", { name: "Retry" })).toBeEnabled()
  expect(screen.queryByText("Checking model access…")).toBeNull()
})
