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
import { createSignal, For, Loading } from "solid-js"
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
  agentsPending: undefined as Deferred<unknown> | undefined,
  keys: undefined as unknown,
  agents: undefined as unknown,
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
const agent = (name = "Research agent") => ({ id: "agent-1", name })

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
  useCreateMCPKey: () => ({ isPending: false, mutateAsync: vi.fn() }),
  useRevokeMCPKey: () => ({ mutate: vi.fn() }),
}))
vi.mock("@/hooks/useChatAgents", () => ({
  CHAT_AGENTS_QUERY_KEY: "chatAgents",
  useChatAgents: () =>
    useQuery(() => ({
      queryKey: ["chatAgents", kgID(), uid()],
      queryFn: () =>
        state.agentsPending?.promise ?? Promise.resolve(state.agents),
      retry: false,
    })),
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
  AgentConnectionForm: (props: { agents?: { id: string; name: string }[] }) => (
    <div aria-label="Agent choices">
      <For each={props.agents}>{(item) => <button>{item.name}</button>}</For>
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
  state.agentsPending = undefined
  state.keys = { keys: [keyItem()] }
  state.agents = { agents: [agent()] }
  setUID("mcp-user")
  flush()
  setKgID("kg-test")
  flush()
})
afterEach(() => cleanup())

describe("MCPKeysTabContent query resets", () => {
  it("retains key and agent rows with a focused draft through delayed resets", async () => {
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
    const agentButton = await screen.findByRole("button", {
      name: "Research agent",
    })
    const nameInput = screen.getByLabelText("API key name")
    fireEvent.input(nameInput, { target: { value: "unsaved MCP key" } })
    flush()
    nameInput.focus()

    const keysPending = deferred<unknown>()
    const agentsPending = deferred<unknown>()
    state.keysPending = keysPending
    state.agentsPending = agentsPending
    const resets = Promise.all([
      client.resetQueries({
        queryKey: ["mcpKeys", "mcp-user"],
        exact: true,
      }),
      client.resetQueries({
        queryKey: ["chatAgents", "kg-test", "mcp-user"],
        exact: true,
      }),
    ])
    await waitFor(() => {
      expect(client.getQueryState(["mcpKeys", "mcp-user"])?.fetchStatus).toBe(
        "fetching"
      )
      expect(
        client.getQueryState(["chatAgents", "kg-test", "mcp-user"])?.fetchStatus
      ).toBe("fetching")
    })
    expect(
      screen.getByText("Desktop key").closest("div.rounded-lg.border")
    ).toBe(keyRow)
    expect(screen.getByRole("button", { name: "Research agent" })).toBe(
      agentButton
    )
    expect(screen.getByLabelText("API key name")).toBe(nameInput)
    expect(nameInput).toHaveValue("unsaved MCP key")
    expect(document.activeElement).toBe(nameInput)
    expect(screen.queryByTestId("parent-fallback")).toBeNull()

    keysPending.resolve({ keys: [keyItem("Renamed desktop key")] })
    agentsPending.resolve({ agents: [agent("Renamed research agent")] })
    await resets
    await screen.findByText("Renamed desktop key")
    expect(
      screen.getByText("Renamed desktop key").closest("div.rounded-lg.border")
    ).toBe(keyRow)
    expect(screen.getByRole("button", { name: "Renamed research agent" })).toBe(
      agentButton
    )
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
    client.setQueryData(["chatAgents", "kg-test", "other-user"], {
      agents: [agent("Other agent")],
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
    client.setQueryData(["chatAgents", "kg-test", "mcp-user"], { agents: [] })
    await waitFor(() => expect(screen.queryByText("Desktop key")).toBeNull())
    expect(screen.queryByRole("button", { name: "Research agent" })).toBeNull()

    setUID("other-user")
    flush()
    await screen.findByText("Other key")
    expect(screen.queryByDisplayValue("private draft")).toBeNull()
    fireEvent.click(screen.getByRole("button", { name: "Create Key" }))
    flush()
    expect(
      await screen.findByRole("button", { name: "Other agent" })
    ).toBeInTheDocument()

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

  it("replaces graph-scoped agents without clearing the global key-name draft", async () => {
    const client = new QueryClient({
      defaultOptions: { queries: { retry: false } },
    })
    client.setQueryData(["chatAgents", "kg-two", "mcp-user"], {
      agents: [agent("Second graph agent")],
    })
    render(() => (
      <QueryClientProvider client={client}>
        <MCPKeysTabContent autoOpenCreate />
      </QueryClientProvider>
    ))
    await screen.findByRole("button", { name: "Research agent" })
    const input = screen.getByLabelText("API key name")
    fireEvent.input(input, { target: { value: "global key draft" } })
    flush()

    setKgID("kg-two")
    flush()
    expect(
      await screen.findByRole("button", { name: "Second graph agent" })
    ).toBeInTheDocument()
    expect(screen.queryByRole("button", { name: "Research agent" })).toBeNull()
    expect(input).toHaveValue("global key draft")
  })
})
