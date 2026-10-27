import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@solidjs/testing-library"
import { QueryClient, QueryClientProvider } from "@tanstack/solid-query"
import { afterEach, beforeEach, expect, it, vi } from "vitest"
import { createSignal, flush } from "solid-js"
import { notifyError } from "@/lib/errors"
import { DittoBackendError } from "@/types/errors"
import MCPCleanupCard from "./MCPCleanupCard"

const mocks = vi.hoisted(() => ({
  enabled: true,
  kg: "app-team",
  reactiveKg: undefined as (() => string) | undefined,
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
  useActiveGraphKgID: () => () => mocks.reactiveKg?.() ?? mocks.kg,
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
  mocks.reactiveKg = undefined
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
  await fireEvent.click(screen.getByRole("button", { name: "Approve" }))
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
  await fireEvent.click(screen.getByRole("button", { name: "Dismiss" }))
  await waitFor(() =>
    expect(mocks.decide).toHaveBeenCalledWith("app-team", "proposal", "dismiss")
  )
  await waitFor(() =>
    expect(screen.getByRole("button", { name: "Undo" })).toBeEnabled()
  )
  await fireEvent.click(screen.getByRole("button", { name: "Undo" }))
  await waitFor(() =>
    expect(mocks.decide).toHaveBeenCalledWith("app-team", "applied", "undo")
  )
})
it("keeps the feature hidden outside rollout", async () => {
  mocks.enabled = false
  show()
  expect(screen.queryByText("MCP thread cleanup")).toBeNull()
})
it("keeps a queued approval scoped to the graph shown when clicked", async () => {
  show()
  await fireEvent.click(screen.getByRole("button", { name: "Approve" }))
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
  await fireEvent.click(
    screen.getByRole("button", { name: "Review MCP history" })
  )
  await screen.findByRole("button", { name: "Continue reviewing history" })
  invalidate.mockClear()
  await fireEvent.click(screen.getByRole("button", { name: "Approve" }))
  await screen.findByText(/This suggestion is out of date and was removed/)
  await waitFor(() =>
    expect(invalidate).toHaveBeenCalledWith({ queryKey: ["mcpCleanup"] })
  )
  expect(notifyError).not.toHaveBeenCalled()
  expect(mocks.decide).toHaveBeenCalledTimes(1)
  await waitFor(() =>
    expect(
      screen.getByRole("button", { name: "Review MCP history" })
    ).toBeEnabled()
  )
  await fireEvent.click(
    screen.getByRole("button", { name: "Review MCP history" })
  )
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
  await fireEvent.click(
    screen.getByRole("button", { name: "Review MCP history" })
  )
  await screen.findByRole("button", { name: "Continue reviewing history" })
  await fireEvent.click(screen.getByRole("button", { name: "Approve" }))
  await screen.findByText(/A session changed or is busy/)
  expect(notifyError).not.toHaveBeenCalled()
  await waitFor(() =>
    expect(
      screen.getByRole("button", { name: "Continue reviewing history" })
    ).toBeEnabled()
  )
  await fireEvent.click(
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
  await fireEvent.click(screen.getByRole("button", { name: "Undo" }))
  await screen.findByText(/Undo is available only/)
  expect(notifyError).not.toHaveBeenCalled()
  mocks.decide.mockRejectedValueOnce(
    new DittoBackendError({ status: 500, message: "private" })
  )
  await waitFor(() =>
    expect(screen.getByRole("button", { name: "Undo" })).toBeEnabled()
  )
  await fireEvent.click(screen.getByRole("button", { name: "Undo" }))
  await waitFor(() => expect(notifyError).toHaveBeenCalledTimes(1))
})

function deferred() {
  let resolve!: (value: { status: string }) => void
  let reject!: (error: unknown) => void
  const promise = new Promise<{ status: string }>((yes, no) => {
    resolve = yes
    reject = no
  })
  return { promise, resolve, reject }
}

it("keeps each decision loading independently through out-of-order completion", async () => {
  const first = deferred()
  const second = deferred()
  const undo = deferred()
  mocks.rows = [
    proposal,
    { ...proposal, id: "second", sourceTitle: "Second" },
    { ...proposal, id: "applied", status: "applied", sourceTitle: "Applied" },
  ]
  mocks.decide.mockImplementation((_kg, id) =>
    id === "proposal"
      ? first.promise
      : id === "second"
        ? second.promise
        : undo.promise
  )
  const client = new QueryClient()
  const refresh = deferred()
  vi.spyOn(client, "invalidateQueries").mockImplementation(() =>
    refresh.promise.then(() => undefined)
  )
  show(client)
  const [a, b] = screen.getAllByTestId("mcp-cleanup-proposal")
  await fireEvent.click(within(a).getByRole("button", { name: "Approve" }))
  expect(within(a).getByRole("button", { name: "Approving…" })).toBeDisabled()
  expect(within(a).getByRole("button", { name: "Dismiss" })).toBeDisabled()
  expect(within(b).getByRole("button", { name: "Dismiss" })).toBeEnabled()
  expect(screen.getByRole("button", { name: "Undo" })).toBeEnabled()
  await fireEvent.click(within(b).getByRole("button", { name: "Dismiss" }))
  await fireEvent.click(screen.getByRole("button", { name: "Undo" }))
  await waitFor(() => expect(mocks.decide).toHaveBeenCalledTimes(3))
  second.resolve({ status: "ok" })
  // A row remains blocked until its reconciliation completes, even after POST.
  await waitFor(() =>
    expect(
      within(b).getByRole("button", { name: "Dismissing…" })
    ).toBeDisabled()
  )
  refresh.resolve({ status: "ok" })
  await waitFor(() =>
    expect(within(b).getByRole("button", { name: "Dismiss" })).toBeEnabled()
  )
  expect(within(a).getByRole("button", { name: "Approving…" })).toBeDisabled()
  expect(screen.getByRole("button", { name: "Undoing…" })).toBeDisabled()
  first.reject(
    new DittoBackendError({
      status: 409,
      code: "mcp_cleanup_stale",
      message: "stale",
    })
  )
  await screen.findByText(/This suggestion is out of date and was removed/)
  undo.resolve({ status: "ok" })
  await waitFor(() =>
    expect(screen.getByRole("button", { name: "Undo" })).toBeEnabled()
  )
  // A different row succeeding must not erase this row's recovery notice.
  expect(
    screen.getByText(/This suggestion is out of date and was removed/)
  ).toBeVisible()
  expect(notifyError).not.toHaveBeenCalled()
})

it("blocks duplicate decisions on one row and releases only a failed row", async () => {
  const first = deferred()
  const second = deferred()
  mocks.rows = [proposal, { ...proposal, id: "second", sourceTitle: "Second" }]
  mocks.decide.mockImplementation((_kg, id) =>
    id === "proposal" ? first.promise : second.promise
  )
  show()
  const [a, b] = screen.getAllByTestId("mcp-cleanup-proposal")
  const approve = within(a).getByRole("button", { name: "Approve" })
  await fireEvent.click(approve)
  await fireEvent.click(approve)
  await fireEvent.click(within(a).getByRole("button", { name: "Dismiss" }))
  await fireEvent.click(within(b).getByRole("button", { name: "Approve" }))
  await waitFor(() => expect(mocks.decide).toHaveBeenCalledTimes(2))
  first.reject(new DittoBackendError({ status: 500, message: "private" }))
  await waitFor(() => expect(notifyError).toHaveBeenCalledTimes(1))
  await waitFor(() =>
    expect(within(a).getByRole("button", { name: "Approve" })).toBeEnabled()
  )
  expect(within(b).getByRole("button", { name: "Approving…" })).toBeDisabled()
  second.resolve({ status: "ok" })
  await waitFor(() =>
    expect(within(b).getByRole("button", { name: "Approve" })).toBeEnabled()
  )
})

it("scopes pending rows and late failures to the clicked graph", async () => {
  const first = deferred()
  const second = deferred()
  const [kg, setKg] = createSignal("app-team")
  mocks.reactiveKg = kg
  mocks.decide.mockImplementation((graph) =>
    graph === "app-team" ? first.promise : second.promise
  )
  show()
  await fireEvent.click(screen.getByRole("button", { name: "Approve" }))
  await waitFor(() =>
    expect(mocks.decide).toHaveBeenCalledWith("app-team", "proposal", "approve")
  )
  setKg("app-other")
  flush()
  await waitFor(() =>
    expect(screen.getByRole("button", { name: "Approve" })).toBeEnabled()
  )
  await fireEvent.click(screen.getByRole("button", { name: "Approve" }))
  await waitFor(() =>
    expect(mocks.decide).toHaveBeenCalledWith(
      "app-other",
      "proposal",
      "approve"
    )
  )
  first.reject(new DittoBackendError({ status: 500, message: "private" }))
  await first.promise.catch(() => {})
  expect(screen.getByRole("button", { name: "Approving…" })).toBeDisabled()
  expect(notifyError).not.toHaveBeenCalled()
  second.resolve({ status: "ok" })
  await waitFor(() =>
    expect(screen.getByRole("button", { name: "Approve" })).toBeEnabled()
  )
})
