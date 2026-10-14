import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@solidjs/testing-library"
import { QueryClient, QueryClientProvider } from "@tanstack/solid-query"
import { afterEach, beforeEach, expect, it, vi } from "vitest"
import MCPCleanupCard from "./MCPCleanupCard"

const mocks = vi.hoisted(() => ({
  enabled: true,
  kg: "app-team",
  decide: vi.fn(),
  scan: vi.fn(),
  rows: [] as unknown[],
}))
vi.mock("@/hooks/useFeatures", () => ({
  useFeature: () => () => mocks.enabled,
}))
vi.mock("@/hooks/useAuth", () => ({
  useAuth: () => ({ user: () => ({ uid: "owner" }) }),
}))
vi.mock("@/hooks/useActiveGraph", () => ({
  useActiveGraphKgID: () => () => mocks.kg,
}))
vi.mock("@/lib/useDittoQuery", () => ({
  useDittoQuery: () => ({
    isSuccess: true,
    data: { proposals: mocks.rows },
    isError: false,
  }),
}))
vi.mock("@/api/mcpCleanup", async (original) => ({
  ...(await original<typeof import("@/api/mcpCleanup")>()),
  decideMCPCleanup: (...args: unknown[]) => mocks.decide(...args),
  scanMCPCleanup: (...args: unknown[]) => mocks.scan(...args),
}))
vi.mock("@/lib/errors", () => ({ notifyError: vi.fn() }))
const proposal = {
  id: "proposal",
  sourceTitle: "Cursor",
  targetTitle: "Ditto",
  title: "MCP routing",
  action: "split",
  status: "pending",
  memoryCount: 2,
  memoryPreviews: ["Working on routing", "Fixed MCP save"],
}
const show = () =>
  render(() => (
    <QueryClientProvider client={new QueryClient()}>
      <MCPCleanupCard />
    </QueryClientProvider>
  ))
beforeEach(() => {
  mocks.enabled = true
  mocks.kg = "app-team"
  mocks.rows = [proposal]
  mocks.decide.mockReset().mockResolvedValue({ status: "ok" })
  mocks.scan.mockReset().mockResolvedValue({ nextCursor: "", proposals: [] })
})
afterEach(cleanup)
it("shows selected history before approval and scopes the decision to its graph", async () => {
  show()
  expect(screen.getByText("Working on routing")).toBeVisible()
  expect(screen.getByText("2 saved memories")).toBeVisible()
  expect(mocks.decide).not.toHaveBeenCalled()
  fireEvent.click(screen.getByRole("button", { name: "Approve" }))
  await waitFor(() =>
    expect(mocks.decide).toHaveBeenCalledWith("app-team", "proposal", "approve")
  )
})
it("dismisses a proposal and offers undo for an applied change", async () => {
  mocks.rows = [
    proposal,
    {
      ...proposal,
      id: "applied",
      status: "applied",
      sourceTitle: "Previous session",
    },
  ]
  show()
  fireEvent.click(screen.getByRole("button", { name: "Dismiss" }))
  await waitFor(() =>
    expect(mocks.decide).toHaveBeenCalledWith("app-team", "proposal", "dismiss")
  )
  await waitFor(() =>
    expect(screen.getByRole("button", { name: "Undo" })).toBeEnabled()
  )
  fireEvent.click(screen.getByRole("button", { name: "Undo" }))
  await waitFor(() =>
    expect(mocks.decide).toHaveBeenCalledWith("app-team", "applied", "undo")
  )
})
it("keeps the feature hidden outside rollout", () => {
  mocks.enabled = false
  show()
  expect(screen.queryByText("MCP thread cleanup")).toBeNull()
})
it("keeps a queued approval scoped to the graph shown when clicked", async () => {
  show()
  fireEvent.click(screen.getByRole("button", { name: "Approve" }))
  mocks.kg = "app-other"
  await waitFor(() =>
    expect(mocks.decide).toHaveBeenCalledWith("app-team", "proposal", "approve")
  )
})
