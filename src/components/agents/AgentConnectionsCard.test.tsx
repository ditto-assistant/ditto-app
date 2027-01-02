import { fireEvent, render, screen, waitFor } from "@solidjs/testing-library"
import { createSignal, flush } from "solid-js"
import { createStore } from "solid-js"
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
  update: vi.fn(),
  create: vi.fn(),
  keys: {} as QueryState,
  grants: {} as QueryState,
  agents: {} as QueryState,
  chats: {
    data: { enabled: false, connections: [] as unknown[] },
    isSuccess: true,
    isRefetchError: false,
    refetch: () => Promise.resolve(undefined),
  },
  uid: () => "user-1" as string | undefined,
}))

vi.mock("@/hooks/useAuth", () => ({
  useAuth: () => ({ user: () => (mocks.uid() ? { uid: mocks.uid() } : null) }),
}))
vi.mock("@/hooks/useMCPKeys", () => ({
  useMCPKeysList: () => mocks.keys,
  useChatAppChoices: () => mocks.chats,
  useRevokeMCPKey: () => ({ mutate: vi.fn() }),
  getMCPKeyDisplayName: (name: string) => name,
}))
vi.mock("@/hooks/useChatAgents", () => ({
  useOAuthGrants: () => mocks.grants,
  useChatAgents: () => mocks.agents,
  useRevokeOAuthGrant: () => ({ mutate: vi.fn() }),
  useUpdateOAuthGrant: () => ({ mutate: mocks.update, isPending: false }),
  useCreateChatAgent: () => ({ mutate: mocks.create, isPending: false }),
}))
vi.mock("@/hooks/useConfirmationDialog", () => ({
  useConfirmationDialog: () => ({ showConfirmationDialog: vi.fn() }),
}))
vi.mock("@/lib/analytics", () => ({ track: vi.fn() }))
vi.mock("@/components/agents/AgentConnectionForm", () => ({
  MAIN_AGENT_ID: "main",
  NEW_AGENT_ID: "new",
  AgentPicker: (props: {
    onAgent: (id: string) => void
    onNewAgentName: (value: string) => void
  }) => (
    <button
      type="button"
      onClick={() => {
        props.onAgent("new")
        props.onNewAgentName("Research")
      }}
    >
      Agent picker
    </button>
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
  const patchKeys = (patch: Partial<QueryState>) => {
    setKeys((state) => {
      Object.assign(state, patch)
    })
    flush()
  }
  const patchGrants = (patch: Partial<QueryState>) => {
    setGrants((state) => {
      Object.assign(state, patch)
    })
    flush()
  }
  return {
    setKeys: patchKeys,
    setGrants: patchGrants,
    setUid: (uid: string) => {
      setUid(uid)
      flush()
    },
  }
}
const failed = {
  isSuccess: false,
  isError: true,
  isPending: false,
  error: new Error("Network unavailable"),
}

describe("Apps connected to your memory: loading and recovery", () => {
  beforeEach(() => vi.clearAllMocks())

  it.each(["partner:guide offline_access", "partner:guide memory:read"])(
    "classifies partner-only grants narrowly (%s)",
    async (scope) => {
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

  it("displays separate handles and revoke actions for each shared account", () => {
    const { setGrants } = setup()
    setGrants({
      data: {
        grants: [
          {
            ...grant,
            scope: "openid",
            connectorAccounts: [
              { provider: "google_analytics", id: "aaaaaaaa-1111" },
              { provider: "google_analytics", id: "aaaaaaaa-2222" },
            ],
          },
        ],
      },
    })
    render(() => <AgentConnectionsCard />)
    expect(screen.getByText("aaaaaaaa-1111")).toBeVisible()
    expect(screen.getByText("aaaaaaaa-2222")).toBeVisible()
    expect(
      screen.getByRole("button", {
        name: /Stop sharing account aaaaaaaa-1111 with/,
      })
    ).toBeVisible()
    expect(
      screen.getByRole("button", {
        name: /Stop sharing account aaaaaaaa-2222 with/,
      })
    ).toBeVisible()
    expect(screen.queryByText(/Writes into/)).toBeNull()
  })

  it("shows setup advice only after both sources succeed empty", async () => {
    setup()
    render(() => <AgentConnectionsCard />)
    expect(screen.getByText(/No connections yet/)).toBeTruthy()
    expect(screen.queryByRole("alert")).toBeNull()
  })

  it("keeps a pending source distinct from an empty result", async () => {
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

  it.each(["keyboard", "pointer", "moved"])(
    "keeps connection retry focus local for %s input",
    async (input) => {
      const { setGrants } = setup()
      setGrants({ ...failed, data: { grants: [] } })
      render(() => (
        <>
          <AgentConnectionsCard />
          <button>Elsewhere</button>
        </>
      ))
      const retry = screen.getByRole("button", { name: "Retry connections" })
      const title = screen.getByText("Apps connected to your memory")
      const elsewhere = screen.getByRole("button", { name: "Elsewhere" })
      retry.focus()
      await fireEvent.click(retry, { detail: input === "pointer" ? 1 : 0 })
      if (input === "moved") elsewhere.focus()
      setGrants({ isSuccess: true, isError: false, data: { grants: [grant] } })
      flush()
      await screen.findByText("Claude Desktop")
      expect(retry).not.toBeInTheDocument()
      if (input === "moved") expect(elsewhere).toHaveFocus()
      else expect(document.activeElement === title).toBe(input === "keyboard")
    }
  )

  it("hands keyboard focus to the name and back to the same row on Cancel", async () => {
    const { setGrants } = setup()
    setGrants({
      data: {
        grants: [grant, { ...grant, id: "second", name: "Work laptop" }],
      },
    })
    render(() => <AgentConnectionsCard />)
    const edit = () => screen.getByRole("button", { name: "Edit Work laptop" })
    edit().focus()
    await fireEvent.click(edit(), { detail: 0 })
    const name = screen.getByLabelText("Connection name")
    await new Promise(requestAnimationFrame)
    expect.soft(name).toHaveFocus()
    const cancel = screen.getByRole("button", { name: "Cancel" })
    cancel.focus()
    await fireEvent.click(cancel, { detail: 0 })
    await new Promise(requestAnimationFrame)
    expect(edit()).toHaveFocus()
  })

  it("respects focus moved elsewhere after opening the editor", async () => {
    const { setGrants } = setup()
    setGrants({
      data: {
        grants: [grant, { ...grant, id: "second", name: "Work laptop" }],
      },
    })
    render(() => <AgentConnectionsCard />)
    const first = screen.getByRole("button", { name: "Edit Claude Desktop" })
    first.focus()
    await fireEvent.click(first, { detail: 0 })
    const next = screen.getByRole("button", { name: "Edit Work laptop" })
    next.focus()
    await new Promise(requestAnimationFrame)
    expect(next).toHaveFocus()
  })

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

  it("clears retained rows on account change and authorization failure", async () => {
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

  it("renders and sorts dates restored as strings from the query cache", async () => {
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

describe("Apps connected to your memory: chat apps (DITTO-2804)", () => {
  beforeEach(() => vi.clearAllMocks())

  it("offers a chat picker for keys and chats:read connections only while the account may use chats", () => {
    const { setKeys, setGrants } = setup()
    mocks.chats = {
      data: { enabled: false, connections: [] },
      isSuccess: true,
      isRefetchError: false,
      refetch: () => Promise.resolve(undefined),
    }
    setKeys({ data: { keys: [{ ...key, tools: [], chatConnections: [] }] } })
    setGrants({
      data: {
        grants: [
          {
            ...grant,
            scope: "mcp:read chats:read",
            chatConnections: [
              {
                connection_id: "tg",
                account_binding:
                  "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa",
                platform: "telegram",
              },
            ],
          },
          {
            ...grant,
            id: "grant-2",
            name: "Cursor",
            scope: "mcp:read",
            chatConnections: [],
          },
        ],
      },
    })
    const off = render(() => <AgentConnectionsCard />)
    expect(screen.queryByRole("button", { name: /Chat apps for/ })).toBeNull()
    off.unmount()

    mocks.chats = {
      data: { enabled: true, connections: [] },
      isSuccess: true,
      isRefetchError: false,
      refetch: () => Promise.resolve(undefined),
    }
    render(() => <AgentConnectionsCard />)
    expect(
      screen.getByRole("button", { name: "Chat apps for Codex key" })
    ).toBeInTheDocument()
    expect(
      screen.getByRole("button", { name: "Chat apps for Claude Desktop" })
    ).toBeInTheDocument()
    // A connection approved without chats:read needs a fresh consent.
    expect(
      screen.queryByRole("button", { name: "Chat apps for Cursor" })
    ).toBeNull()
    expect(screen.getByText(/Reads 1 chat apps/)).toBeInTheDocument()
  })
})

describe("connection edit ownership", () => {
  beforeEach(() => vi.clearAllMocks())

  it.each(["keyboard", "moved", "pointer"])(
    "restores dropped focus only after a successful keyboard save (%s)",
    async (action) => {
      const { setGrants } = setup()
      setGrants({
        data: {
          grants: [
            { ...grant, scope: "mcp:read" },
            { ...grant, scope: "mcp:read", id: "second", name: "Work laptop" },
          ],
        },
      })
      const saved = Promise.withResolvers<void>()
      mocks.update.mockReturnValueOnce(saved.promise)
      render(() => <AgentConnectionsCard />)
      const edit = () =>
        screen.getByRole("button", { name: "Edit Work laptop" })
      await fireEvent.click(edit(), { detail: 1 })
      const save = screen.getByRole("button", { name: "Save" })
      save.focus()
      await fireEvent.click(save, { detail: action === "pointer" ? 1 : 0 })
      const first = screen.getByRole("button", { name: "Edit Claude Desktop" })
      if (action === "moved") first.focus()
      await new Promise(requestAnimationFrame)
      expect(save).toBeInTheDocument()
      saved.resolve()
      await saved.promise
      flush()
      await new Promise(requestAnimationFrame)
      expect(save).not.toBeInTheDocument()
      if (action === "keyboard") expect(edit()).toHaveFocus()
      if (action === "moved") expect(first).toHaveFocus()
      if (action === "pointer") expect(edit()).not.toHaveFocus()
    }
  )

  it.each(["switch", "reopen", "continue"])(
    "preserves the new draft after a late save (%s)",
    async (action) => {
      const { setGrants } = setup()
      setGrants({
        data: {
          grants: [
            { ...grant, scope: "mcp:read" },
            { ...grant, scope: "mcp:read", id: "second", name: "Editor" },
          ],
        },
      })
      const created = Promise.withResolvers<{ id: string }>()
      const saved = Promise.withResolvers<void>()
      mocks.create.mockReturnValueOnce(created.promise)
      mocks.update.mockReturnValueOnce(saved.promise)
      render(() => <AgentConnectionsCard />)
      const click = async (name: string) => {
        await fireEvent.click(screen.getByRole("button", { name }))
        flush()
      }
      const typeName = async (value: string) => {
        await fireEvent.input(screen.getByLabelText("Connection name"), {
          target: { value },
        })
        flush()
      }
      await click("Edit Claude Desktop")
      await typeName("  First draft  ")
      await click("Agent picker")
      await click("Save")
      expect(mocks.create).toHaveBeenCalledWith({ name: "Research" })
      if (action === "reopen") await click("Cancel")
      if (action !== "continue")
        await click(action === "switch" ? "Edit Editor" : "Edit Claude Desktop")
      await typeName("New draft")
      created.resolve({ id: "created" })
      await created.promise
      expect.soft(mocks.update).toHaveBeenCalledExactlyOnceWith({
        grantId: grant.id,
        input: { name: "First draft", agentId: "created" },
      })
      saved.resolve()
      await saved.promise
      flush()
      expect(screen.queryByLabelText("Connection name")).toHaveValue(
        "New draft"
      )
      if (action === "continue") {
        await click("Save")
        expect(mocks.create).toHaveBeenCalledTimes(1)
        expect(mocks.update).toHaveBeenLastCalledWith({
          grantId: grant.id,
          input: { name: "New draft", agentId: "created" },
        })
      }
    }
  )

  it.each(["creation", "update", "reopen", "account"])(
    "retries only unfinished work for the same connection draft (%s)",
    async (scenario) => {
      mocks.create.mockReset()
      const { setGrants, setUid } = setup()
      setGrants({ data: { grants: [{ ...grant, scope: "mcp:read" }] } })
      const created = Promise.withResolvers<{ id: string }>()
      const saved = Promise.withResolvers<void>()
      mocks.create.mockReturnValueOnce(created.promise)
      if (scenario !== "account")
        mocks.create.mockResolvedValueOnce({ id: "second" })
      if (scenario !== "creation" && scenario !== "account")
        mocks.update.mockReturnValueOnce(saved.promise)
      render(() => <AgentConnectionsCard />)
      const click = async (name: string) => {
        await fireEvent.click(screen.getByRole("button", { name }))
        flush()
      }
      await click("Edit Claude Desktop")
      await click("Agent picker")
      await click("Save")
      if (scenario === "account") setUid("user-2")
      if (scenario === "creation") created.reject(failed.error)
      else created.resolve({ id: "first" })
      await created.promise.catch(() => {})
      flush()
      if (scenario === "account") {
        expect(mocks.update).not.toHaveBeenCalled()
        expect(screen.queryByLabelText("Connection name")).toBeNull()
        return
      }
      if (scenario !== "creation") {
        expect(mocks.update).toHaveBeenCalledOnce()
        if (scenario === "reopen") {
          await click("Cancel")
          await click("Edit Claude Desktop")
          await click("Agent picker")
        }
        saved.reject(failed.error)
        await saved.promise.catch(() => {})
        flush()
      }
      await click("Save")
      expect(mocks.create).toHaveBeenCalledTimes(scenario === "update" ? 1 : 2)
      expect(mocks.update).toHaveBeenLastCalledWith({
        grantId: grant.id,
        input: {
          name: grant.name,
          agentId: scenario === "update" ? "first" : "second",
        },
      })
    }
  )

  it("retains a new picker choice made while updating the same row", async () => {
    const { setGrants } = setup()
    setGrants({ data: { grants: [{ ...grant, scope: "mcp:read" }] } })
    const saved = Promise.withResolvers<void>()
    mocks.update.mockReturnValueOnce(saved.promise)
    mocks.create.mockResolvedValueOnce({ id: "created" })
    render(() => <AgentConnectionsCard />)
    const click = async (name: string) => {
      await fireEvent.click(screen.getByRole("button", { name }))
      flush()
    }
    await click("Edit Claude Desktop")
    await click("Save")
    await click("Agent picker")
    saved.resolve()
    await saved.promise
    flush()
    await click("Save")
    expect(mocks.create).toHaveBeenCalledWith({ name: "Research" })
  })
})
