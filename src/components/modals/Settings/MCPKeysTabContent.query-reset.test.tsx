import { flush } from "solid-js"
/// <reference lib="dom" />
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@solidjs/testing-library"
import {
  QueryClient,
  QueryClientProvider,
  useQuery,
} from "@tanstack/solid-query"
import { createSignal, Loading } from "solid-js"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import MCPKeysTabContent from "./MCPKeysTabContent"
import type { JSX } from "@solidjs/web"

type Deferred<T> = { promise: Promise<T>; resolve: (value: T) => void }
const deferred = <T,>() => {
  let resolve!: (value: T) => void
  const promise = new Promise<T>((done) => (resolve = done))
  return { promise, resolve } satisfies Deferred<T>
}

const state = vi.hoisted(() => ({
  keysPending: undefined as Deferred<unknown> | undefined,
  keys: undefined as unknown,
  createKey: vi.fn(),
  loadAgents: vi.fn(),
}))
const [uid, setUID] = createSignal<string | undefined>("mcp-user")
const [kgID, setKgID] = createSignal("kg-test")

const keyItem = (name = "Desktop key") => ({
  id: 7,
  name,
  createdAt: new Date("2026-09-01T12:00:00Z"),
  lastUsedAt: undefined,
  revokedAt: undefined,
})

vi.mock("lucide-solid", () => {
  const Icon = (props: JSX.SvgSVGAttributes<SVGSVGElement>) => (
    <svg {...props} />
  )
  return {
    AlertCircle: Icon,
    Check: Icon,
    ChevronDown: Icon,
    ClipboardCopy: Icon,
    ExternalLink: Icon,
    Key: Icon,
    Plus: Icon,
    Trash2: Icon,
    X: Icon,
  }
})
vi.mock("@/lib/brand-icons", () => {
  const Icon = (props: JSX.SvgSVGAttributes<SVGSVGElement>) => (
    <svg {...props} />
  )
  return {
    SiClaude: Icon,
    SiCodex: Icon,
    SiCursor: Icon,
    SiGemini: Icon,
    SiGrok: Icon,
    SiOpenai: Icon,
    SiOpencode: Icon,
  }
})
vi.mock("@/hooks/useFeatures", () => ({ useFeature: () => () => false }))
vi.mock("@/hooks/useActiveGraph", () => ({
  useActiveGraphKgID: () => kgID,
}))
vi.mock("@/hooks/useAuth", () => ({
  useAuth: () => ({
    isLoading: () => false,
    user: () => (uid() ? { uid: uid(), providerData: [] } : null),
  }),
}))
vi.mock("@/hooks/useMCPKeys", () => ({
  getMCPKeyDisplayName: (name?: string) => name?.trim() || "Unnamed key",
  useMCPKeysList: () =>
    useQuery(() => ({
      queryKey: ["mcpKeys", uid()],
      queryFn: () => state.keysPending?.promise ?? Promise.resolve(state.keys),
      retry: false,
    })),
  useCreateMCPKey: () => ({ isPending: false, mutate: state.createKey }),
  useRevokeMCPKey: () => ({ mutate: vi.fn() }),
}))
vi.mock("@/hooks/useChatAgents", () => ({
  useChatAgents: (...args: unknown[]) => state.loadAgents(...args),
}))
vi.mock("@/components/agents/AgentConnectionForm", () => ({
  NEW_AGENT_ID: "new",
  defaultAgentConnectionValue: () => ({
    agentId: "",
    newAgentName: "",
    duration: "never",
    cooldownSeconds: 0,
  }),
  agentConnectionValueValid: () => true,
  AgentConnectionForm: (props: {
    showAgent?: boolean
    showCooldown?: boolean
    value: { duration: string }
    onChange: (value: { duration: string }) => void
  }) => (
    <div>
      <span>Expires</span>
      <button
        onClick={() => props.onChange({ ...props.value, duration: "1d" })}
      >
        Choose one day
      </button>
      {props.showAgent !== false && <span>Agent choices</span>}
      {props.showCooldown !== false && <span>Session cooldown</span>}
    </div>
  ),
}))
vi.mock("@/hooks/useConfirmationDialog", () => ({
  useConfirmationDialog: () => ({ showConfirmationDialog: vi.fn() }),
}))
vi.mock("@/lib/analytics", () => ({ track: vi.fn(), ANALYTICS_DOMAIN: "test" }))
vi.mock("@/lib/mcpUrls", () => ({
  getCurrentMCPURL: () => "https://api.test/mcp",
}))

beforeEach(() => {
  state.keysPending = undefined
  state.keys = { keys: [keyItem()] }
  state.createKey.mockReset().mockResolvedValue({ key: "test-key" })
  state.loadAgents.mockReset()
  setUID("mcp-user")
  flush()
  setKgID("kg-test")
  flush()
})
afterEach(() => cleanup())

describe("MCPKeysTabContent query resets", () => {
  it("retains key rows with a focused draft through delayed resets", async () => {
    const client = new QueryClient({
      defaultOptions: { queries: { retry: false } },
    })
    render(() => (
      <QueryClientProvider client={client}>
        <Loading fallback={<p data-testid="parent-fallback">Loading</p>}>
          <MCPKeysTabContent autoOpenCreate />
        </Loading>
      </QueryClientProvider>
    ))

    const keyName = await screen.findByText("Desktop key")
    const keyRow = keyName.closest("div.rounded-lg.border")!
    const nameInput = screen.getByLabelText("API key name")
    fireEvent.input(nameInput, { target: { value: "unsaved MCP key" } })
    flush()
    nameInput.focus()

    const keysPending = deferred<unknown>()
    state.keysPending = keysPending
    const resets = Promise.all([
      client.resetQueries({
        queryKey: ["mcpKeys", "mcp-user"],
        exact: true,
      }),
    ])
    await waitFor(() => {
      expect(client.getQueryState(["mcpKeys", "mcp-user"])?.fetchStatus).toBe(
        "fetching"
      )
    })
    expect(
      screen.getByText("Desktop key").closest("div.rounded-lg.border")
    ).toBe(keyRow)
    expect(screen.getByLabelText("API key name")).toBe(nameInput)
    expect(nameInput).toHaveValue("unsaved MCP key")
    expect(document.activeElement).toBe(nameInput)
    expect(screen.queryByTestId("parent-fallback")).toBeNull()

    keysPending.resolve({ keys: [keyItem("Renamed desktop key")] })
    await resets
    await screen.findByText("Renamed desktop key")
    expect(
      screen.getByText("Renamed desktop key").closest("div.rounded-lg.border")
    ).toBe(keyRow)
    expect(nameInput).toHaveValue("unsaved MCP key")
    expect(document.activeElement).toBe(nameInput)
  })

  it("honors authoritative empty data and clears account-local drafts on UID changes", async () => {
    const client = new QueryClient({
      defaultOptions: { queries: { retry: false } },
    })
    client.setQueryData(["mcpKeys", "other-user"], {
      keys: [keyItem("Other key")],
    })
    render(() => (
      <QueryClientProvider client={client}>
        <MCPKeysTabContent autoOpenCreate />
      </QueryClientProvider>
    ))

    await screen.findByText("Desktop key")
    const input = screen.getByLabelText("API key name")
    fireEvent.input(input, { target: { value: "private draft" } })
    flush()
    client.setQueryData(["mcpKeys", "mcp-user"], { keys: [] })
    await waitFor(() => expect(screen.queryByText("Desktop key")).toBeNull())
    setUID("other-user")
    flush()
    await screen.findByText("Other key")
    expect(screen.queryByDisplayValue("private draft")).toBeNull()
    fireEvent.click(screen.getByRole("button", { name: "Create Key" }))
    flush()
    expect(screen.getByLabelText("API key name")).toHaveValue("")
    setUID(undefined)
    flush()
    await screen.findByText("Please log in to manage your MCP API keys.")
    expect(screen.queryByText("Other key")).toBeNull()
  })

  it("retains keys for a transient error and clears them and the draft for 403", async () => {
    const client = new QueryClient({
      defaultOptions: { queries: { retry: false } },
    })
    render(() => (
      <QueryClientProvider client={client}>
        <MCPKeysTabContent autoOpenCreate />
      </QueryClientProvider>
    ))
    await screen.findByText("Desktop key")
    const input = screen.getByLabelText("API key name")
    fireEvent.input(input, { target: { value: "error draft" } })
    flush()
    input.focus()
    const query = client.getQueryCache().find({
      queryKey: ["mcpKeys", "mcp-user"],
      exact: true,
    })!

    query.setState({
      ...query.state,
      error: new Error("503 Service Unavailable"),
      status: "error",
      fetchStatus: "idle",
    })
    await waitFor(() => expect(query.state.status).toBe("error"))
    expect(screen.getByText("Desktop key")).toBeInTheDocument()
    expect(input).toHaveValue("error draft")
    expect(document.activeElement).toBe(input)
    expect(document.querySelector('[data-slot="skeleton"]')).toBeNull()

    query.setState({
      ...query.state,
      error: new Error("403 Forbidden"),
      status: "error",
      fetchStatus: "idle",
    })
    await waitFor(() => expect(screen.queryByText("Desktop key")).toBeNull())
    expect(screen.queryByDisplayValue("error draft")).toBeNull()
  })

  it("keeps the global key-name draft when the graph changes without loading agents", async () => {
    const client = new QueryClient({
      defaultOptions: { queries: { retry: false } },
    })
    render(() => (
      <QueryClientProvider client={client}>
        <MCPKeysTabContent autoOpenCreate />
      </QueryClientProvider>
    ))
    await screen.findByText("Desktop key")
    const input = screen.getByLabelText("API key name")
    fireEvent.input(input, { target: { value: "global key draft" } })
    flush()

    fireEvent.click(screen.getByRole("button", { name: "Choose one day" }))
    setKgID("kg-two")
    flush()
    expect(state.loadAgents).not.toHaveBeenCalled()
    expect(input).toHaveValue("global key draft")
    fireEvent.click(screen.getByRole("button", { name: /^Create$/ }))
    await waitFor(() =>
      expect(state.createKey).toHaveBeenCalledWith({
        name: "global key draft",
        expiresIn: "1d",
      })
    )
  })
})

it("creates only automatically organized keys with no opt-out or fixed destination controls", async () => {
  render(() => (
    <QueryClientProvider client={new QueryClient()}>
      <MCPKeysTabContent autoOpenCreate />
    </QueryClientProvider>
  ))
  await screen.findByText("Desktop key")
  expect(
    screen.queryByRole("checkbox", { name: /automatically organize/i })
  ).toBeNull()
  expect(screen.queryByText("Agent choices")).toBeNull()
  expect(screen.queryByText("Session cooldown")).toBeNull()
  expect(state.loadAgents).not.toHaveBeenCalled()
  fireEvent.input(screen.getByLabelText("API key name"), {
    target: { value: "Automatic key" },
  })
  flush()
  fireEvent.click(screen.getByRole("button", { name: /^Create$/ }))
  await waitFor(() =>
    expect(state.createKey).toHaveBeenCalledWith({
      name: "Automatic key",
      expiresIn: "never",
    })
  )
  expect(state.createKey.mock.calls[0][0]).not.toHaveProperty("agentId")
  expect(state.createKey.mock.calls[0][0]).not.toHaveProperty(
    "sessionCooldownSeconds"
  )
})
