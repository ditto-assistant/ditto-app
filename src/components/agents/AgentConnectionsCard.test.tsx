import { fireEvent, render, screen, waitFor } from "@solidjs/testing-library"
import { createSignal } from "solid-js"
import { createStore } from "solid-js/store"
import { beforeEach, describe, expect, it, vi } from "vitest"
import { DittoHTTPError } from "@/types/errors"
import AgentConnectionsCard from "./AgentConnectionsCard"

interface QueryState {
  isPending: boolean
  isSuccess: boolean
  isError: boolean
  data: Record<string, unknown[]>
  error: unknown
  refetch: () => Promise<unknown>
}

const mocks = vi.hoisted(() => ({
  keys: {} as QueryState,
  grants: {} as QueryState,
  agents: {} as QueryState,
  uid: () => "user-1" as string | undefined,
  kg: (): string | undefined => "",
  updateGrant: vi.fn(),
  createAgent: vi.fn(),
}))

vi.mock("@/hooks/useAuth", () => ({
  useAuth: () => ({ user: () => (mocks.uid() ? { uid: mocks.uid() } : null) }),
}))
vi.mock("@/hooks/useActiveGraph", () => ({
  useActiveGraphKgID: () => () => mocks.kg(),
}))
vi.mock("@/hooks/useMCPKeys", () => ({
  useMCPKeysList: () => mocks.keys,
  useRevokeMCPKey: () => ({ mutate: vi.fn() }),
  getMCPKeyDisplayName: (name: string) => name,
}))
vi.mock("@/hooks/useChatAgents", () => ({
  useOAuthGrants: () => mocks.grants,
  useChatAgents: () => mocks.agents,
  useRevokeOAuthGrant: () => ({ mutate: vi.fn() }),
  useUpdateOAuthGrant: () => ({
    mutateAsync: mocks.updateGrant,
    isPending: false,
  }),
  useCreateChatAgent: () => ({
    mutateAsync: mocks.createAgent,
    isPending: false,
  }),
}))
vi.mock("@/hooks/useConfirmationDialog", () => ({
  useConfirmationDialog: () => ({ showConfirmationDialog: vi.fn() }),
}))
vi.mock("@/lib/analytics", () => ({ track: vi.fn() }))
vi.mock("@/components/agents/AgentConnectionForm", () => ({
  MAIN_AGENT_ID: "main",
  NEW_AGENT_ID: "new",
  AgentPicker: (props: {
    value: string
    onAgent: (id: string) => void
    newAgentName: string
    onNewAgentName: (name: string) => void
  }) => (
    <>
      <select
        aria-label="Agent"
        value={props.value}
        onChange={(event) => props.onAgent(event.currentTarget.value)}
      >
        <option value="">Choose an agent</option>
        <option value="main">Main Agent</option>
        <option value="next">Next</option>
        <option value="new">New agent</option>
        <option value="created">Created agent</option>
      </select>
      <input
        aria-label="New agent name"
        value={props.newAgentName}
        onInput={(event) => props.onNewAgentName(event.currentTarget.value)}
      />
    </>
  ),
}))

const key = {
  id: 1,
  name: "Codex key",
  createdAt: new Date("2026-09-01T12:00:00Z"),
}
const grant = {
  id: "grant-1",
  name: "Claude Desktop",
  clientId: "claude",
  agentId: "main",
  createdAt: new Date("2026-09-01T12:00:00Z"),
  lastUsedAt: null,
  authorizationExpiresAt: null,
  revokedAt: null,
}
const state = (data: QueryState["data"]): QueryState => ({
  data,
  isPending: false,
  isSuccess: true,
  isError: false,
  error: null,
  refetch: vi.fn().mockResolvedValue(undefined),
})

function setup() {
  const [keys, setKeys] = createStore(state({ keys: [] }))
  const [grants, setGrants] = createStore(state({ grants: [] }))
  const [agents] = createStore(state({ agents: [] }))
  const [uid, setUid] = createSignal<string | undefined>("user-1")
  mocks.keys = keys
  mocks.grants = grants
  mocks.agents = agents
  mocks.uid = uid
  const [kg, setKg] = createSignal<string | undefined>("")
  mocks.kg = kg
  mocks.updateGrant.mockReset().mockResolvedValue(grant)
  mocks.createAgent.mockReset().mockResolvedValue({ id: "created" })
  return { setKeys, setGrants, setUid, setKg }
}
const failed = {
  isSuccess: false,
  isError: true,
  isPending: false,
  error: new Error("Network unavailable"),
}

describe("MCP connections loading and recovery", () => {
  beforeEach(() => vi.clearAllMocks())

  it.each(["partner:guide offline_access", "partner:guide memory:read"])(
    "classifies partner-only grants narrowly (%s)",
    (scope) => {
      const { setGrants } = setup()
      setGrants({ data: { grants: [{ ...grant, scope }] } })
      render(() => <AgentConnectionsCard />)
      const partnerOnly = scope === "partner:guide offline_access"
      expect(!!screen.queryByText(/Partner guides and workflows/)).toBe(
        partnerOnly
      )
      expect(
        !!screen.queryByRole("button", { name: "Edit Claude Desktop" })
      ).toBe(!partnerOnly)
      expect(!!screen.queryByText(/Writes into/)).toBe(!partnerOnly)
    }
  )

  it("shows setup advice only after both sources succeed empty", () => {
    setup()
    render(() => <AgentConnectionsCard />)
    expect(screen.getByText(/No connections yet/)).toBeTruthy()
    expect(screen.queryByRole("alert")).toBeNull()
  })

  it("keeps a pending source distinct from an empty result", () => {
    const { setGrants } = setup()
    setGrants({ isSuccess: false, isPending: true })
    render(() => <AgentConnectionsCard />)
    expect(screen.getByRole("status", { name: "Loading" })).toBeTruthy()
    expect(screen.queryByText(/No connections yet/)).toBeNull()
  })

  it("shows a retryable error instead of setup advice when both requests fail", async () => {
    const { setKeys, setGrants } = setup()
    setKeys(failed)
    setGrants(failed)
    render(() => <AgentConnectionsCard />)
    expect(screen.getByRole("alert").textContent).toContain(
      "could not be loaded"
    )
    expect(screen.queryByText(/No connections yet/)).toBeNull()
    await fireEvent.click(
      screen.getByRole("button", { name: "Retry connections" })
    )
    expect(mocks.keys.refetch).toHaveBeenCalledOnce()
    expect(mocks.grants.refetch).toHaveBeenCalledOnce()
    setKeys({ ...state({ keys: [key] }) })
    setGrants({ ...state({ grants: [] }) })
    await waitFor(() => expect(screen.getByText("Codex key")).toBeTruthy())
    expect(screen.queryByRole("alert")).toBeNull()
  })

  it.each(["keys", "grants"] as const)(
    "retains usable rows and retries only the failed %s source",
    async (source) => {
      const { setKeys, setGrants } = setup()
      setKeys({ data: { keys: [key] } })
      setGrants({ data: { grants: [grant] } })
      if (source === "keys") setKeys({ ...failed, data: { keys: [] } })
      else setGrants({ ...failed, data: { grants: [] } })
      render(() => <AgentConnectionsCard />)
      expect(
        screen.getByText(source === "keys" ? "Claude Desktop" : "Codex key")
      ).toBeTruthy()
      expect(screen.getByRole("alert").textContent).toContain("unavailable")
      expect(screen.queryByText(/No connections yet/)).toBeNull()
      await fireEvent.click(
        screen.getByRole("button", { name: "Retry connections" })
      )
      expect(mocks[source].refetch).toHaveBeenCalledOnce()
      expect(
        mocks[source === "keys" ? "grants" : "keys"].refetch
      ).not.toHaveBeenCalled()
    }
  )

  it("preserves an inline edit during a background query failure", async () => {
    const { setGrants } = setup()
    setGrants({ data: { grants: [grant] } })
    render(() => <AgentConnectionsCard />)
    await fireEvent.click(
      screen.getByRole("button", { name: "Edit Claude Desktop" })
    )
    const input = screen.getByLabelText("Connection name") as HTMLInputElement
    await fireEvent.input(input, { target: { value: "Work laptop" } })
    setGrants(failed)
    expect(screen.getByLabelText("Connection name")).toBe(input)
    expect(input.value).toBe("Work laptop")
    expect(screen.getByRole("alert")).toBeTruthy()
  })

  it("clears retained rows on account change and authorization failure", () => {
    const { setGrants, setUid } = setup()
    setGrants({ data: { grants: [grant] } })
    render(() => <AgentConnectionsCard />)
    expect(screen.getByText("Claude Desktop")).toBeTruthy()
    setGrants({ ...failed, error: new DittoHTTPError(403, "Forbidden") })
    expect(screen.queryByText("Claude Desktop")).toBeNull()
    setGrants(state({ grants: [grant] }))
    expect(screen.getByText("Claude Desktop")).toBeTruthy()
    setUid("user-2")
    expect(screen.queryByText("Claude Desktop")).toBeNull()
  })

  it("renders and sorts dates restored as strings from the query cache", () => {
    const { setKeys, setGrants } = setup()
    setKeys({
      data: {
        keys: [
          {
            ...key,
            createdAt: "2026-09-01T12:00:00Z",
            lastUsedAt: "2026-09-20T12:00:00Z",
            expiresAt: "2026-10-01T12:00:00Z",
          },
        ],
      },
    })
    setGrants({
      data: {
        grants: [{ ...grant, createdAt: "2026-09-10T12:00:00Z" }],
      },
    })

    render(() => <AgentConnectionsCard />)

    const rows = screen.getAllByTestId("agent-connection-row")
    expect(rows).toHaveLength(2)
    expect(rows[0].textContent).toContain("Codex key")
    expect(rows[0].textContent).toContain("2026")
    expect(rows[1].textContent).toContain("Claude Desktop")
  })
})

describe("MCP save destination recovery", () => {
  beforeEach(() => vi.clearAllMocks())

  it("only matches exact agent bindings and exposes unattached connections explicitly", async () => {
    const { setGrants } = setup()
    setGrants({
      data: {
        grants: [{ ...grant, name: "Same display name", agentId: null }],
      },
    })
    render(() => (
      <AgentConnectionsCard agentId="agent-exact" destinationsOnly />
    ))
    expect(screen.getByRole("status").textContent).toContain(
      "No connection is explicitly attached"
    )
    expect(screen.queryByText("Same display name")).toBeNull()
    await fireEvent.click(
      screen.getByRole("button", { name: "Show all connections" })
    )
    expect(screen.getByText("Same display name")).toBeTruthy()
    expect(screen.getByText("No fixed agent")).toBeTruthy()
    expect(mocks.updateGrant).not.toHaveBeenCalled()
  })

  it("keeps renaming separate from routing an unattached grant", async () => {
    const { setGrants } = setup()
    setGrants({ data: { grants: [{ ...grant, agentId: null }] } })
    render(() => <AgentConnectionsCard />)
    await fireEvent.click(
      screen.getByRole("button", { name: "Edit Claude Desktop" })
    )
    await fireEvent.input(screen.getByLabelText("Connection name"), {
      target: { value: "Work laptop" },
    })
    await fireEvent.click(screen.getByRole("button", { name: "Save" }))
    expect(mocks.updateGrant).toHaveBeenCalledExactlyOnceWith({
      grantId: "grant-1",
      input: { name: "Work laptop" },
    })
    expect(screen.queryByText(/server limitation/)).toBeNull()
  })

  it("requires an explicit destination and saves only when requested", async () => {
    const { setGrants } = setup()
    setGrants({ data: { grants: [{ ...grant, agentId: null }] } })
    render(() => <AgentConnectionsCard destinationsOnly />)
    await fireEvent.click(
      screen.getByRole("button", {
        name: "Change destination for Claude Desktop",
      })
    )
    expect(
      (screen.getByRole("button", { name: "Save" }) as HTMLButtonElement)
        .disabled
    ).toBe(true)
    expect(screen.queryByText(/does not guarantee/)).toBeNull()
    await fireEvent.change(screen.getByLabelText("Agent"), {
      target: { value: "next" },
    })
    expect(screen.getByText(/does not guarantee/).textContent).toContain(
      "previous destination"
    )
    expect(mocks.updateGrant).not.toHaveBeenCalled()
    await fireEvent.click(screen.getByRole("button", { name: "Cancel" }))
    expect(mocks.updateGrant).not.toHaveBeenCalled()
    await fireEvent.click(
      screen.getByRole("button", {
        name: "Change destination for Claude Desktop",
      })
    )
    await fireEvent.change(screen.getByLabelText("Agent"), {
      target: { value: "next" },
    })
    await fireEvent.click(screen.getByRole("button", { name: "Save" }))
    expect(mocks.updateGrant).toHaveBeenCalledExactlyOnceWith({
      grantId: "grant-1",
      input: { name: "Claude Desktop", agentId: "next" },
    })
    await waitFor(() =>
      expect(screen.getByRole("status").textContent).toContain(
        "server limitation"
      )
    )
    expect(screen.getByRole("status").textContent).toContain(
      "Check where your next save appears"
    )
  })

  it("retains a failed edit and reuses an already-created agent on retry", async () => {
    const { setGrants } = setup()
    setGrants({ data: { grants: [grant] } })
    mocks.updateGrant.mockRejectedValueOnce(new Error("Unavailable"))
    render(() => <AgentConnectionsCard destinationsOnly />)
    await fireEvent.click(
      screen.getByRole("button", {
        name: "Change destination for Claude Desktop",
      })
    )
    await fireEvent.change(screen.getByLabelText("Agent"), {
      target: { value: "new" },
    })
    await fireEvent.input(screen.getByLabelText("New agent name"), {
      target: { value: "Research" },
    })
    await fireEvent.click(screen.getByRole("button", { name: "Save" }))
    await waitFor(() =>
      expect(screen.getByRole("alert").textContent).toContain(
        "could not be saved"
      )
    )
    expect((screen.getByLabelText("Agent") as HTMLSelectElement).value).toBe(
      "created"
    )
    await fireEvent.click(screen.getByRole("button", { name: "Save" }))
    await waitFor(() =>
      expect(screen.queryByLabelText("Connection name")).toBeNull()
    )
    expect(mocks.createAgent).toHaveBeenCalledOnce()
    expect(mocks.updateGrant).toHaveBeenLastCalledWith({
      grantId: "grant-1",
      input: { name: "Claude Desktop", agentId: "created" },
    })
  })

  it("abandons the grant write when Space changes during agent creation", async () => {
    const { setGrants, setKg } = setup()
    setGrants({ data: { grants: [grant] } })
    let complete!: (value: { id: string }) => void
    mocks.createAgent.mockImplementation(
      () =>
        new Promise((resolve) => {
          complete = resolve
        })
    )
    render(() => <AgentConnectionsCard destinationsOnly />)
    await fireEvent.click(
      screen.getByRole("button", {
        name: "Change destination for Claude Desktop",
      })
    )
    await fireEvent.change(screen.getByLabelText("Agent"), {
      target: { value: "new" },
    })
    await fireEvent.input(screen.getByLabelText("New agent name"), {
      target: { value: "Research" },
    })
    await fireEvent.click(screen.getByRole("button", { name: "Save" }))
    setKg("other-space")
    complete({ id: "created" })
    await Promise.resolve()
    expect(mocks.updateGrant).not.toHaveBeenCalled()
    expect(screen.queryByLabelText("Connection name")).toBeNull()
  })

  it("offers key setup without implying an existing key can be changed or revoked here", async () => {
    const { setKeys } = setup()
    setKeys({ data: { keys: [key] } })
    const openSetup = vi.fn()
    render(() => (
      <AgentConnectionsCard destinationsOnly onOpenSetup={openSetup} />
    ))
    expect(
      screen.getByText(/API key destinations are chosen during setup/)
    ).toBeTruthy()
    expect(
      screen.queryByRole("button", { name: /Change destination/ })
    ).toBeNull()
    expect(screen.queryByRole("button", { name: /Revoke/ })).toBeNull()
    await fireEvent.click(
      screen.getByRole("button", { name: "Open MCP setup" })
    )
    expect(openSetup).toHaveBeenCalledOnce()
  })
})
