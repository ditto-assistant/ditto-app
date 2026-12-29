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
import { createSignal, Loading } from "solid-js"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import MCPServersTabContent from "./MCPServersTabContent"

type Deferred<T> = { promise: Promise<T>; resolve: (value: T) => void }
const deferred = <T,>() => {
  let resolve!: (value: T) => void
  return {
    promise: new Promise<T>((done) => (resolve = done)),
    resolve,
  } satisfies Deferred<T>
}

const state = vi.hoisted(() => ({
  pending: undefined as Deferred<unknown> | undefined,
  error: undefined as unknown,
}))
const [uid, setUID] = createSignal<string | undefined>("mcp-user")
const server = (name = "Stable MCP") => ({
  id: "server-1",
  user_id: "mcp-user",
  name,
  description: "Original metadata",
  transport: "sse" as const,
  config: { url: "https://mcp.example.test/sse" },
  enabled: true,
  created_at: "2026-01-01T00:00:00Z",
  updated_at: "2026-01-01T00:00:00Z",
})
const servers = (name = "Stable MCP") => ({ servers: [server(name)] })
const tools = (description = "Original tool metadata") => ({
  tools: [{ name: "stable_tool", description, inputSchema: {} }],
})

const routerMocks = vi.hoisted(() => ({
  searchParams: {} as Record<string, string | undefined>,
  setSearchParams: vi.fn(),
}))

vi.mock("@/components/apps/ConnectionReach", () => ({
  AccountReach: (props: { mcp?: boolean }) => (
    <p data-testid={props.mcp ? "mcp-reach" : "account-reach"} />
  ),
  HistoryReach: (props: { app: string }) => (
    <p data-testid="history-reach">{props.app}</p>
  ),
}))
vi.mock("@solidjs/router", () => ({
  useSearchParams: () => [
    routerMocks.searchParams,
    routerMocks.setSearchParams,
  ],
}))

vi.mock("@/hooks/useAuth", () => ({
  useAuth: () => ({
    user: () => (uid() ? { uid: uid() } : null),
    isLoading: () => false,
  }),
}))
vi.mock("@/lib/fetchDittoAPI", () => ({
  fetchDittoAPIOrThrow: (url: string) => {
    if (state.error !== undefined) return Promise.reject(state.error)
    if (state.pending) return state.pending.promise
    return Promise.resolve(url.endsWith("/tools") ? tools() : servers())
  },
}))
vi.mock("@/hooks/useConfirmationDialog", () => ({
  useConfirmationDialog: () => ({ showConfirmationDialog: vi.fn() }),
}))
vi.mock("@/lib/analytics", () => ({ track: vi.fn() }))

beforeEach(() => {
  state.pending = undefined
  state.error = undefined
  setUID("mcp-user")
  flush()
})
afterEach(() => cleanup())

describe("MCPServersTabContent query resets", () => {
  it("retains the expanded row, tool, and focused editor draft across delayed resets", async () => {
    const client = new QueryClient({
      defaultOptions: {
        queries: { retry: false },
        mutations: { retry: false },
      },
    })
    render(() => (
      <QueryClientProvider client={client}>
        <Loading fallback={<p data-testid="parent-fallback">Loading</p>}>
          <MCPServersTabContent />
        </Loading>
      </QueryClientProvider>
    ))

    const rowButton = await screen.findByRole("button", { name: /Stable MCP/ })
    const row = rowButton.closest("div.rounded-lg.border")!
    fireEvent.click(rowButton)
    flush()
    await screen.findByText("stable_tool")
    fireEvent.click(screen.getByRole("button", { name: "Edit server" }))
    flush()
    const nameInput = screen.getByLabelText("Name *")
    fireEvent.input(nameInput, { target: { value: "Unsaved editor draft" } })
    flush()
    nameInput.focus()

    const listReset = deferred<unknown>()
    const toolReset = deferred<unknown>()
    state.pending = listReset
    const resetList = client.resetQueries({
      queryKey: ["mcpServers", "mcp-user"],
      exact: true,
    })
    await waitFor(() =>
      expect(client.getQueryState(["mcpServers", "mcp-user"])).toMatchObject({
        status: "pending",
        fetchStatus: "fetching",
      })
    )
    state.pending = toolReset
    const resetTools = client.resetQueries({
      queryKey: ["mcpServerTools", "server-1", "mcp-user"],
      exact: true,
    })
    await waitFor(() =>
      expect(
        client.getQueryState(["mcpServerTools", "server-1", "mcp-user"])
      ).toMatchObject({ status: "pending", fetchStatus: "fetching" })
    )
    expect(
      screen
        .getByRole("button", { name: /Stable MCP/ })
        .closest("div.rounded-lg.border")
    ).toBe(row)
    expect(screen.getByText("stable_tool")).toBeTruthy()
    expect(screen.getByLabelText("Name *")).toBe(nameInput)
    expect(nameInput).toHaveValue("Unsaved editor draft")
    expect(document.activeElement).toBe(nameInput)
    expect(screen.queryByTestId("parent-fallback")).toBeNull()

    listReset.resolve(servers("Fresh MCP metadata"))
    toolReset.resolve(tools("Fresh tool metadata"))
    await Promise.all([resetList, resetTools])
    await screen.findByText("Fresh MCP metadata")
    await screen.findByText("Fresh tool metadata")
    expect(
      screen.getByText("Fresh MCP metadata").closest("div.rounded-lg.border")
    ).toBe(row)
    expect(screen.getByLabelText("Name *")).toBe(nameInput)
    expect(nameInput).toHaveValue("Unsaved editor draft")
    expect(document.activeElement).toBe(nameInput)

    state.pending = undefined
    client.setQueryData(["mcpServers", "mcp-user"], { servers: [] })
    await waitFor(() =>
      expect(screen.queryByText("Fresh MCP metadata")).toBeNull()
    )
    expect(screen.queryByDisplayValue("Unsaved editor draft")).toBeNull()
  })

  it("clears rows and the editor when auth is revoked", async () => {
    const client = new QueryClient({
      defaultOptions: { queries: { retry: false } },
    })
    render(() => (
      <QueryClientProvider client={client}>
        <MCPServersTabContent />
      </QueryClientProvider>
    ))
    await screen.findByText("Stable MCP")
    fireEvent.click(screen.getByRole("button", { name: "Edit server" }))
    flush()
    const nameInput = screen.getByLabelText("Name *")
    fireEvent.input(nameInput, { target: { value: "must clear" } })
    flush()
    const query = client
      .getQueryCache()
      .find({ queryKey: ["mcpServers", "mcp-user"], exact: true })!
    query.setState({
      ...query.state,
      error: new Error("403 Forbidden"),
      status: "error",
      fetchStatus: "idle",
    })
    await waitFor(() => expect(screen.queryByText("Stable MCP")).toBeNull())
    expect(screen.queryByDisplayValue("must clear")).toBeNull()
  })

  it("keeps an authoritative empty tool result visible through its reset and a transient error", async () => {
    const client = new QueryClient({
      defaultOptions: { queries: { retry: false } },
    })
    render(() => (
      <QueryClientProvider client={client}>
        <MCPServersTabContent />
      </QueryClientProvider>
    ))
    const rowButton = await screen.findByRole("button", { name: /Stable MCP/ })
    fireEvent.click(rowButton)
    flush()
    await screen.findByText("stable_tool")

    const pending = deferred<unknown>()
    state.pending = pending
    const reset = client.resetQueries({
      queryKey: ["mcpServerTools", "server-1", "mcp-user"],
      exact: true,
    })
    await waitFor(() =>
      expect(
        client.getQueryState(["mcpServerTools", "server-1", "mcp-user"])
      ).toMatchObject({ status: "pending", fetchStatus: "fetching" })
    )
    expect(screen.getByText("stable_tool")).toBeTruthy()
    pending.resolve({ tools: [] })
    await reset
    const emptyLabel = await screen.findByText("No tools available")

    const nextPending = deferred<unknown>()
    state.pending = nextPending
    const emptyReset = client.resetQueries({
      queryKey: ["mcpServerTools", "server-1", "mcp-user"],
      exact: true,
    })
    await waitFor(() =>
      expect(
        client.getQueryState(["mcpServerTools", "server-1", "mcp-user"])
      ).toMatchObject({ status: "pending", fetchStatus: "fetching" })
    )
    expect(screen.getByText("No tools available")).toBe(emptyLabel)
    nextPending.resolve({ tools: [] })
    await emptyReset

    const query = client.getQueryCache().find({
      queryKey: ["mcpServerTools", "server-1", "mcp-user"],
      exact: true,
    })!
    query.setState({
      ...query.state,
      error: new Error("503 unavailable"),
      status: "error",
      fetchStatus: "idle",
    })
    await waitFor(() =>
      expect(screen.getByText("No tools available")).toBeTruthy()
    )
    expect(screen.queryByText("Failed to load tools")).toBeNull()
  })

  it("adopts a new account's warm cache without retaining its editor draft", async () => {
    const client = new QueryClient({
      defaultOptions: { queries: { retry: false } },
    })
    client.setQueryData(
      ["mcpServers", "other-mcp-user"],
      servers("Other account MCP")
    )
    render(() => (
      <QueryClientProvider client={client}>
        <MCPServersTabContent />
      </QueryClientProvider>
    ))
    await screen.findByText("Stable MCP")
    fireEvent.click(screen.getByRole("button", { name: "Edit server" }))
    flush()
    fireEvent.input(screen.getByLabelText("Name *"), {
      target: { value: "private draft" },
    })
    flush()
    setUID("other-mcp-user")
    flush()
    await screen.findByText("Other account MCP")
    expect(screen.queryByText("Stable MCP")).toBeNull()
    expect(screen.queryByDisplayValue("private draft")).toBeNull()
  })
})
