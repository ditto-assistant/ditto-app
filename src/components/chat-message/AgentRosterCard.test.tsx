import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@solidjs/testing-library"
import { createSignal } from "solid-js"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import {
  type AgentRosterAgent,
  type AgentRosterCard as AgentRosterCardData,
  type AgentRosterState,
  AgentRosterStateSchema,
  parseAgentRosterResult,
} from "@/api/agentRosters"
import { ChatAgentSchema } from "@/api/chatAgents"
import { setTestFlags } from "@/test/featureFlags"
import { AgentRosterCard } from "./AgentRosterCard"

// The roster's server state, the add and dismiss calls, and navigation are
// faked; everything the card decides is real.
const [serverState, setServerState] = createSignal<
  AgentRosterState | undefined
>()
const addCalls: string[] = []
let addImpl: (agent: AgentRosterAgent) => Promise<AgentRosterState>
const dismissCalls: string[] = []
const [loadError, setLoadError] = createSignal(false)
const refetch = vi.fn()
const openThread = vi.fn()
const registerThreadMetadata = vi.fn()

vi.mock(
  "@/hooks/useFeatures",
  async () => (await import("@/test/featureFlags")).featuresMock
)
vi.mock("@/hooks/useAgentRoster", () => ({
  useAgentRoster: () => ({
    get data() {
      return serverState()
    },
    get isSuccess() {
      return serverState() !== undefined
    },
    get isError() {
      return loadError()
    },
    refetch,
    isRefetchError: false,
  }),
  useAddRosterAgent: () => ({
    mutate: async (vars: { rosterId: string; agent: AgentRosterAgent }) => {
      addCalls.push(vars.agent.id)
      const next = await addImpl(vars.agent)
      setServerState(next)
      return next
    },
  }),
  useDismissAgentRoster: () => ({
    mutate: async (rosterId: string) => {
      dismissCalls.push(rosterId)
      const next = { ...serverState()!, dismissedAt: new Date() }
      setServerState(next)
      return next
    },
  }),
}))
vi.mock("@/hooks/useSurfaceCoordinator", () => ({
  useSurfaceCoordinator: () => ({ openThread }),
}))
vi.mock("@/hooks/useThreads", () => ({
  useThreads: () => ({ registerThreadMetadata }),
}))

const ROSTER_ID = "ros_" + "a".repeat(32)
const agent = (id: string, name: string): AgentRosterAgent => ({
  id,
  name,
  role: `${name} role`,
  description: `${name} description.`,
  why: `Because you connected HubSpot (${name}).`,
  welcome: `Hello from ${name}. What first?`,
  avatar: { body: 1, tint: 2, eyewear: 0, headwear: 3, extra: 0 },
})
const card: AgentRosterCardData = {
  kind: "agent_roster",
  version: 1,
  rosterId: ROSTER_ID,
  title: "Your sales crew",
  source: "chat",
  agents: [
    agent("aaaa1111", "Lead Follow-up"),
    agent("bbbb2222", "Pipeline Watch"),
    agent("cccc3333", "Deal Notes"),
  ],
}
const state = (
  added: Record<string, string> = {},
  extra: Partial<AgentRosterState> = {}
): AgentRosterState => ({
  rosterId: ROSTER_ID,
  source: "chat",
  dismissedAt: null,
  entries: card.agents.map((a) =>
    added[a.id]
      ? {
          entryId: a.id,
          status: "added" as const,
          agentId: added[a.id],
          agent: ChatAgentSchema.parse({
            id: added[a.id],
            kind: "chat",
            name: a.name,
            metadata: { avatar: a.avatar },
          }),
        }
      : { entryId: a.id, status: "available" as const }
  ),
  ...extra,
})
const added = (ids: string[]) =>
  Object.fromEntries(ids.map((id) => [id, `agent-${id}`]))

const rows = () => screen.getAllByTestId("agent-roster-entry")
const row = (name: string) =>
  rows().find((r) => within(r).queryByText(name) !== null)!

beforeEach(() => {
  setTestFlags({ suggest_agents: true })
  setServerState(undefined)
  setLoadError(false)
  refetch.mockReset()
  addCalls.length = 0
  dismissCalls.length = 0
  openThread.mockReset()
  registerThreadMetadata.mockReset()
  // By default each add succeeds and the server reports it added.
  addImpl = async (a) => {
    const done = new Set([
      ...(serverState()
        ?.entries.filter((e) => e.status === "added")
        .map((e) => e.entryId) ?? []),
      a.id,
    ])
    return state(added([...done]))
  }
})
afterEach(() => {
  cleanup()
  setTestFlags({})
})

describe("parseAgentRosterResult", () => {
  it("reads only suggest_agents' own roster", () => {
    const output = JSON.stringify({ ...card, note: "for the model" })
    expect(parseAgentRosterResult("suggest_agents", output)?.rosterId).toBe(
      ROSTER_ID
    )
    expect(parseAgentRosterResult("search_web", output)).toBeNull()
    expect(parseAgentRosterResult(undefined, output)).toBeNull()
  })

  it("drops one malformed agent instead of hiding the team", () => {
    const parsed = parseAgentRosterResult("suggest_agents", {
      ...card,
      agents: [
        card.agents[0],
        { ...card.agents[1], avatar: { ...card.agents[1].avatar, tint: 5 } },
        card.agents[2],
      ],
    })
    expect(parsed?.agents.map((a) => a.id)).toEqual(["aaaa1111", "cccc3333"])
  })

  it("refuses a malformed roster", () => {
    for (const bad of [
      { ...card, rosterId: "ros_nothex" },
      { ...card, agents: [] },
      { ...card, agents: Array(7).fill(card.agents[0]) },
      { ...card, agents: [{ ...card.agents[0], why: "" }] },
      {
        ...card,
        agents: [
          { ...card.agents[0], avatar: { ...card.agents[0].avatar, body: 9 } },
        ],
      },
    ]) {
      expect(parseAgentRosterResult("suggest_agents", bad)).toBeNull()
    }
  })

  it("refuses a roster state whose entry id cannot match a card agent", () => {
    expect(AgentRosterStateSchema.safeParse(state()).success).toBe(true)
    const bad = {
      ...state(),
      entries: [{ entryId: "Lead-Follow-up", status: "added" }],
    }
    expect(AgentRosterStateSchema.safeParse(bad).success).toBe(false)
  })
})

describe("AgentRosterCard", () => {
  it("draws the lineup with each agent's role and reason, and waits for the server before offering adds", async () => {
    render(() => <AgentRosterCard card={card} />)
    expect(screen.getByText("Your sales crew")).toBeInTheDocument()
    for (const a of card.agents) {
      expect(screen.getByText(a.name)).toBeInTheDocument()
      expect(screen.getByText(a.role)).toBeInTheDocument()
      expect(screen.getByText(a.why)).toBeInTheDocument()
    }
    expect(screen.getByRole("button", { name: "Create all" })).toBeDisabled()
    expect(
      screen.getByRole("button", { name: "Add Lead Follow-up" })
    ).toBeDisabled()

    setServerState(state())
    await waitFor(() =>
      expect(screen.getByRole("button", { name: "Create all" })).toBeEnabled()
    )
    expect(
      screen.getByRole("button", { name: "Add Lead Follow-up" })
    ).toBeEnabled()
    expect(screen.getByRole("button", { name: "Not now" })).toBeEnabled()
  })

  it("shows entries the server already added, after a reload or from another device, with a way into each chat", async () => {
    setServerState(state(added(["aaaa1111"])))
    render(() => <AgentRosterCard card={card} />)
    const first = row("Lead Follow-up")
    expect(first.dataset.entryStatus).toBe("added")
    expect(within(first).getByText("Added")).toBeInTheDocument()
    expect(
      screen.queryByRole("button", { name: "Add Lead Follow-up" })
    ).toBeNull()
    expect(screen.getByRole("button", { name: "Add the rest" })).toBeEnabled()

    fireEvent.click(screen.getByRole("button", { name: "Open Lead Follow-up" }))
    expect(registerThreadMetadata).toHaveBeenCalledOnce()
    expect(openThread).toHaveBeenCalledWith("agent-aaaa1111")
  })

  it("offers no Open chat for an added entry with no agent to open", () => {
    const bare = state(added(["aaaa1111"]))
    bare.entries[0] = { entryId: "aaaa1111", status: "added" }
    setServerState(bare)
    render(() => <AgentRosterCard card={card} />)
    expect(within(row("Lead Follow-up")).getByText("Added")).toBeInTheDocument()
    expect(
      screen.queryByRole("button", { name: "Open Lead Follow-up" })
    ).toBeNull()
  })

  it("opens an added agent's main thread when its id differs from the agent's", () => {
    const withMain = state(added(["aaaa1111"]))
    const entry = withMain.entries[0]
    if (entry.status !== "added" || !entry.agent) throw new Error("fixture")
    entry.agent = { ...entry.agent, mainThreadId: "thread-main-1" }
    setServerState(withMain)
    render(() => <AgentRosterCard card={card} />)
    fireEvent.click(screen.getByRole("button", { name: "Open Lead Follow-up" }))
    expect(registerThreadMetadata).toHaveBeenCalledWith(
      expect.objectContaining({
        id: "thread-main-1",
        agentId: "agent-aaaa1111",
      }),
      [expect.objectContaining({ id: "agent-aaaa1111" })]
    )
    expect(openThread).toHaveBeenCalledWith("thread-main-1")
  })

  it("creates the whole team one agent at a time, each row showing its own progress", async () => {
    setServerState(state())
    const releases: Array<() => void> = []
    const base = addImpl
    addImpl = (a) =>
      new Promise((resolve) => releases.push(() => resolve(base(a))))
    render(() => <AgentRosterCard card={card} />)

    fireEvent.click(screen.getByRole("button", { name: "Create all" }))
    await waitFor(() => expect(addCalls).toEqual(["aaaa1111"]))
    expect(row("Lead Follow-up").dataset.entryStatus).toBe("adding")
    expect(row("Pipeline Watch").dataset.entryStatus).toBe("available")
    expect(
      screen.getByRole("button", { name: /Creating your team/ })
    ).toBeDisabled()

    releases[0]()
    await waitFor(() => expect(addCalls).toEqual(["aaaa1111", "bbbb2222"]))
    expect(row("Lead Follow-up").dataset.entryStatus).toBe("added")
    releases[1]()
    await waitFor(() => expect(addCalls).toHaveLength(3))
    releases[2]()
    await waitFor(() =>
      expect(screen.getByText(/Your team is ready/)).toBeInTheDocument()
    )
    expect(screen.queryByRole("button", { name: "Create all" })).toBeNull()
    expect(addCalls).toEqual(["aaaa1111", "bbbb2222", "cccc3333"])
  })

  it("keeps going past a failed agent and offers that row a retry", async () => {
    setServerState(state())
    const base = addImpl
    let failOnce = true
    addImpl = async (a) => {
      if (a.id === "bbbb2222" && failOnce) {
        failOnce = false
        throw new Error("upstream exploded with secret detail")
      }
      return base(a)
    }
    render(() => <AgentRosterCard card={card} />)
    fireEvent.click(screen.getByRole("button", { name: "Create all" }))
    await waitFor(() => expect(addCalls).toHaveLength(3))

    const failed = row("Pipeline Watch")
    await waitFor(() => expect(failed.dataset.entryStatus).toBe("available"))
    expect(within(failed).getByRole("status")).toBeInTheDocument()
    expect(failed.textContent).not.toContain("secret detail")
    await waitFor(() =>
      expect(row("Deal Notes").dataset.entryStatus).toBe("added")
    )

    fireEvent.click(
      within(failed).getByRole("button", {
        name: "Try adding Pipeline Watch again",
      })
    )
    await waitFor(() => expect(failed.dataset.entryStatus).toBe("added"))
    expect(within(failed).queryByRole("status")).toBeNull()
  })

  it("adds one agent with its own button, and ignores a second tap while it is adding", async () => {
    setServerState(state())
    let release!: () => void
    const base = addImpl
    addImpl = (a) =>
      new Promise((resolve) => {
        release = () => resolve(base(a))
      })
    render(() => <AgentRosterCard card={card} />)
    const button = screen.getByRole("button", { name: "Add Deal Notes" })
    fireEvent.click(button)
    fireEvent.click(button)
    await waitFor(() =>
      expect(row("Deal Notes").dataset.entryStatus).toBe("adding")
    )
    expect(addCalls).toEqual(["cccc3333"])
    release()
    await waitFor(() =>
      expect(row("Deal Notes").dataset.entryStatus).toBe("added")
    )
  })

  it("records Not now and keeps the agents addable", async () => {
    setServerState(state())
    render(() => <AgentRosterCard card={card} />)
    fireEvent.click(screen.getByRole("button", { name: "Not now" }))
    await waitFor(() =>
      expect(screen.getByText("Hidden from suggestions")).toBeInTheDocument()
    )
    expect(dismissCalls).toEqual([ROSTER_ID])
    expect(screen.getByRole("button", { name: "Create all" })).toBeEnabled()
  })

  it("draws the onboarding roster from the server's copy when given only its id", async () => {
    setServerState(
      state(
        {},
        {
          source: "onboarding",
          card: { ...card, source: "onboarding", fromTemplates: true },
        }
      )
    )
    render(() => <AgentRosterCard rosterId={ROSTER_ID} />)
    expect(screen.getByText("Your sales crew")).toBeInTheDocument()
    expect(
      screen.getByText("A starter team while Ditto gets to know you")
    ).toBeInTheDocument()
  })

  it("says when the team could not be loaded and offers to try again", () => {
    setLoadError(true)
    render(() => <AgentRosterCard card={card} />)
    expect(screen.getByText("Couldn't load this team.")).toBeInTheDocument()
    expect(screen.queryByRole("button", { name: "Create all" })).toBeNull()
    fireEvent.click(screen.getByRole("button", { name: "Try again" }))
    expect(refetch).toHaveBeenCalledOnce()
  })

  it("says when a team given only its id could not be loaded and offers to try again", () => {
    setLoadError(true)
    render(() => <AgentRosterCard rosterId={ROSTER_ID} />)
    expect(screen.getByText("Couldn't load this team.")).toBeInTheDocument()
    fireEvent.click(screen.getByRole("button", { name: "Try again" }))
    expect(refetch).toHaveBeenCalledOnce()
  })

  it("draws nothing when the feature is off", () => {
    setTestFlags({})
    setServerState(state())
    render(() => <AgentRosterCard card={card} />)
    expect(screen.queryByTestId("agent-roster")).toBeNull()
  })
})
