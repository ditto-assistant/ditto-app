import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@solidjs/testing-library"
import { QueryClient, QueryClientProvider } from "@tanstack/solid-query"
import { afterEach, beforeEach, expect, it, vi } from "vitest"
import { notifyError } from "@/lib/errors"
import { DittoBackendError } from "@/types/errors"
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
const show = (client = new QueryClient()) =>
  render(() => (
    <QueryClientProvider client={client}>
      <MCPCleanupCard />
    </QueryClientProvider>
  ))
beforeEach(() => {
  mocks.enabled = true
  mocks.kg = "app-team"
  mocks.rows = [proposal]
  mocks.decide.mockReset().mockResolvedValue({ status: "ok" })
  mocks.scan.mockReset().mockResolvedValue({ nextCursor: "", proposals: [] })
  vi.mocked(notifyError).mockClear()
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

it("refreshes a stale approval and restarts review without reapplying it", async () => {
  const client = new QueryClient()
  const invalidate = vi.spyOn(client, "invalidateQueries")
  mocks.scan.mockResolvedValueOnce({
    nextCursor: "later-session",
    proposals: [],
  })
  mocks.decide.mockRejectedValueOnce(
    new DittoBackendError({
      status: 409,
      code: "mcp_cleanup_stale",
      message: "private detail",
    })
  )
  show(client)
  fireEvent.click(screen.getByRole("button", { name: "Review MCP history" }))
  await screen.findByRole("button", { name: "Continue reviewing history" })
  invalidate.mockClear()
  fireEvent.click(screen.getByRole("button", { name: "Approve" }))
  await screen.findByText(/This suggestion is out of date and was removed/)
  await waitFor(() =>
    expect(invalidate).toHaveBeenCalledWith({ queryKey: ["mcpCleanup"] })
  )
  expect(notifyError).not.toHaveBeenCalled()
  expect(mocks.decide).toHaveBeenCalledTimes(1)
  fireEvent.click(screen.getByRole("button", { name: "Review MCP history" }))
  await waitFor(() =>
    expect(mocks.scan).toHaveBeenLastCalledWith("app-team", "")
  )
  await waitFor(() => expect(screen.queryByRole("alert")).toBeNull())
})

it("preserves review progress when an approval is temporarily busy", async () => {
  mocks.scan.mockResolvedValueOnce({
    nextCursor: "later-session",
    proposals: [],
  })
  mocks.decide.mockRejectedValueOnce(
    new DittoBackendError({ status: 409, message: "conflict" })
  )
  show()
  fireEvent.click(screen.getByRole("button", { name: "Review MCP history" }))
  await screen.findByRole("button", { name: "Continue reviewing history" })
  fireEvent.click(screen.getByRole("button", { name: "Approve" }))
  await screen.findByText(/A session changed or is busy/)
  expect(notifyError).not.toHaveBeenCalled()
  fireEvent.click(
    screen.getByRole("button", { name: "Continue reviewing history" })
  )
  await waitFor(() =>
    expect(mocks.scan).toHaveBeenLastCalledWith("app-team", "later-session")
  )
})

it("keeps undo conflicts distinct and reports unexpected errors", async () => {
  mocks.rows = [{ ...proposal, status: "applied" }]
  mocks.decide.mockRejectedValueOnce(
    new DittoBackendError({ status: 409, message: "conflict" })
  )
  show()
  fireEvent.click(screen.getByRole("button", { name: "Undo" }))
  await screen.findByText(/Undo is available only/)
  expect(notifyError).not.toHaveBeenCalled()
  mocks.decide.mockRejectedValueOnce(
    new DittoBackendError({ status: 500, message: "private" })
  )
  fireEvent.click(screen.getByRole("button", { name: "Undo" }))
  await waitFor(() => expect(notifyError).toHaveBeenCalledTimes(1))
})
