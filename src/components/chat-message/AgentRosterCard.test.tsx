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
  type AgentRosterUpdate,
  parseAgentRosterResult,
  parseAgentRosterUpdate,
} from "@/api/agentRosters"
import { ChatAgentSchema } from "@/api/chatAgents"
import { setTestFlags } from "@/test/featureFlags"
import { DittoBackendError, DittoHTTPError } from "@/types/errors"
import {
  AgentRosterCard,
  AgentRosterUpdateMarker,
  resetAgentRosterRows,
} from "./AgentRosterCard"
import { CardChatProvider, CardOutcomeProvider } from "./cardOutcome"

// The roster's server state, the add and dismiss calls, and navigation are
// faked; everything the card decides is real.
const [serverState, setServerState] = createSignal<
  AgentRosterState | undefined
>()
const addCalls: string[] = []
let addImpl: (agent: AgentRosterAgent) => Promise<AgentRosterState>
const dismissCalls: string[] = []
const [loadError, setLoadError] = createSignal(false)
const [loadErrorValue, setLoadErrorValue] = createSignal<unknown>(undefined)
const refetch = vi.fn()
const openThread = vi.fn()
const registerThreadMetadata = vi.fn()
const adopted: AgentRosterUpdate[] = []
const [updatedCards, setUpdatedCards] = createSignal<
  Record<string, AgentRosterCardData>
>({})

vi.mock(
  "@/hooks/useFeatures",
  async () => (await import("@/test/featureFlags")).featuresMock
)
vi.mock("@/hooks/useAgentRoster", async () => {
  const actual = await vi.importActual<typeof import("@/hooks/useAgentRoster")>(
    "@/hooks/useAgentRoster"
  )
  return {
    isAgentRosterUnavailable: actual.isAgentRosterUnavailable,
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
      get error() {
        return loadErrorValue()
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
    useAdoptRosterUpdate: () => async (update: AgentRosterUpdate) => {
      adopted.push(update)
      setUpdatedCards((all) => ({
        ...all,
        [update.card.rosterId]: update.card,
      }))
    },
    latestUpdatedCard: (rosterId: string) => updatedCards()[rosterId],
    useDismissAgentRoster: () => ({
      mutate: async (rosterId: string) => {
        dismissCalls.push(rosterId)
        const next = { ...serverState()!, dismissedAt: new Date() }
        setServerState(next)
        return next
      },
    }),
  }
})
// Setup's agents answer (DITTO-2985); the hook itself is tested with the
// setup flow in src/components/onboarding/setupAgentsAnyRoster.test.tsx.
const recordSetupAgents = vi.hoisted(() => vi.fn())
vi.mock("@/components/onboarding/useRecordSetupAgents", () => ({
  useRecordSetupAgents: () => recordSetupAgents,
}))
vi.mock("@/hooks/useAuth", () => ({
  useAuth: () => ({ user: () => ({ uid: "u-roster" }) }),
}))
// FB-1: what the card tells Ditto once agents exist.
const reportChatCardOutcome = vi.hoisted(() =>
  vi.fn(async () => ({ ok: { status: "accepted" } }))
)
vi.mock("@/api/chatCardOutcome", () => ({ reportChatCardOutcome }))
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
  revision: 1,
  inSetup: false,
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
  setLoadErrorValue(undefined)
  refetch.mockReset()
  addCalls.length = 0
  dismissCalls.length = 0
  openThread.mockReset()
  registerThreadMetadata.mockReset()
  recordSetupAgents.mockReset()
  reportChatCardOutcome.mockClear()
  adopted.length = 0
  setUpdatedCards({})
  resetAgentRosterRows()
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
    // The agents it has not reached yet show they are queued.
    expect(row("Pipeline Watch").dataset.entryStatus).toBe("queued")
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

  it("keeps an add already in flight showing as adding when Create all starts", async () => {
    setServerState(state())
    const base = addImpl
    const releases = new Map<string, () => void>()
    addImpl = (a) =>
      new Promise((resolve) => {
        releases.set(a.id, () => resolve(base(a)))
      })
    render(() => <AgentRosterCard card={card} />)
    fireEvent.click(screen.getByRole("button", { name: "Add Deal Notes" }))
    await waitFor(() =>
      expect(row("Deal Notes").dataset.entryStatus).toBe("adding")
    )
    fireEvent.click(screen.getByRole("button", { name: "Create all" }))
    await waitFor(() =>
      expect(row("Lead Follow-up").dataset.entryStatus).toBe("adding")
    )
    expect(row("Deal Notes").dataset.entryStatus).toBe("adding")
    // Create all finishes the others; the earlier add still owns its row.
    releases.get("aaaa1111")!()
    await waitFor(() => expect(releases.has("bbbb2222")).toBe(true))
    releases.get("bbbb2222")!()
    await waitFor(() =>
      expect(row("Pipeline Watch").dataset.entryStatus).toBe("added")
    )
    expect(row("Deal Notes").dataset.entryStatus).toBe("adding")
    expect(addCalls.filter((agentId) => agentId === "cccc3333")).toHaveLength(1)
    releases.get("cccc3333")!()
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
    setLoadErrorValue(new DittoHTTPError(500, "internal error"))
    render(() => <AgentRosterCard card={card} />)
    expect(screen.getByText("Couldn't load this team.")).toBeInTheDocument()
    expect(screen.queryByRole("button", { name: "Create all" })).toBeNull()
    fireEvent.click(screen.getByRole("button", { name: "Try again" }))
    expect(refetch).toHaveBeenCalledOnce()
  })

  it("hides Add and Try again when the server confirms the roster is gone (404)", () => {
    setLoadError(true)
    setLoadErrorValue(
      new DittoBackendError({
        status: 404,
        code: "agent_roster_not_found",
        message: "That suggested team is no longer available.",
      })
    )
    render(() => <AgentRosterCard card={card} />)
    expect(screen.getByText("Your sales crew")).toBeInTheDocument()
    expect(
      screen.getByText("This suggested team is no longer available.")
    ).toBeInTheDocument()
    expect(screen.queryByRole("button", { name: "Try again" })).toBeNull()
    expect(screen.queryByRole("button", { name: "Create all" })).toBeNull()
    expect(
      screen.queryByRole("button", { name: "Add Lead Follow-up" })
    ).toBeNull()
  })

  it("shows unavailable without Try again when a rosterId-only card returns agent_roster_not_found", () => {
    setLoadError(true)
    setLoadErrorValue(
      new DittoBackendError({
        status: 404,
        code: "agent_roster_not_found",
        message: "That suggested team is no longer available.",
      })
    )
    render(() => <AgentRosterCard rosterId={ROSTER_ID} />)
    expect(
      screen.getByText("This suggested team is no longer available.")
    ).toBeInTheDocument()
    expect(screen.queryByRole("button", { name: "Try again" })).toBeNull()
  })

  it("keeps Try again for a bare HTTP 404 without agent_roster_not_found", () => {
    setLoadError(true)
    setLoadErrorValue(new DittoHTTPError(404, "not found"))
    render(() => <AgentRosterCard card={card} />)
    expect(screen.getByText("Couldn't load this team.")).toBeInTheDocument()
    fireEvent.click(screen.getByRole("button", { name: "Try again" }))
    expect(refetch).toHaveBeenCalledOnce()
  })

  it("keeps Adding visible for an in-flight add when a refetch returns agent_roster_not_found", async () => {
    setServerState(state())
    let release!: () => void
    addImpl = (a) =>
      new Promise((resolve) => {
        release = () => resolve(state(added([a.id])))
      })
    render(() => <AgentRosterCard card={card} />)
    fireEvent.click(screen.getByRole("button", { name: "Add Lead Follow-up" }))
    await waitFor(() =>
      expect(row("Lead Follow-up").dataset.entryStatus).toBe("adding")
    )

    setLoadError(true)
    setLoadErrorValue(
      new DittoBackendError({
        status: 404,
        code: "agent_roster_not_found",
        message: "That suggested team is no longer available.",
      })
    )
    await waitFor(() =>
      expect(
        screen.getByText("This suggested team is no longer available.")
      ).toBeInTheDocument()
    )
    expect(
      within(row("Lead Follow-up")).getByText("Adding")
    ).toBeInTheDocument()
    expect(
      screen.queryByRole("button", { name: "Add Pipeline Watch" })
    ).toBeNull()
    release()
  })

  it("hides Add and Create all while keeping Added and Removed status when a refetch returns 404 with cached data", async () => {
    const cached = state(added(["aaaa1111"]))
    cached.entries[1] = { entryId: "bbbb2222", status: "removed" }
    setServerState(cached)
    render(() => <AgentRosterCard card={card} />)
    expect(screen.getByRole("button", { name: "Add the rest" })).toBeEnabled()
    expect(
      screen.getByRole("button", { name: "Open Lead Follow-up" })
    ).toBeInTheDocument()
    expect(
      within(row("Pipeline Watch")).getByText("Removed")
    ).toBeInTheDocument()

    setLoadError(true)
    setLoadErrorValue(
      new DittoBackendError({
        status: 404,
        code: "agent_roster_not_found",
        message: "That suggested team is no longer available.",
      })
    )
    await waitFor(() =>
      expect(
        screen.getByText("This suggested team is no longer available.")
      ).toBeInTheDocument()
    )
    expect(screen.queryByRole("button", { name: "Add the rest" })).toBeNull()
    expect(screen.queryByRole("button", { name: "Create all" })).toBeNull()
    expect(screen.queryByRole("button", { name: "Try again" })).toBeNull()
    expect(screen.queryByRole("button", { name: "Add Deal Notes" })).toBeNull()
    expect(
      screen.getByRole("button", { name: "Open Lead Follow-up" })
    ).toBeInTheDocument()
    expect(
      within(row("Pipeline Watch")).getByText("Removed")
    ).toBeInTheDocument()
  })

  it("says when a team given only its id could not be loaded and offers to try again", () => {
    setLoadError(true)
    setLoadErrorValue(new DittoHTTPError(503, "unavailable"))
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

describe("telling Ditto what was added (FB-1)", () => {
  const inChat = () =>
    render(() => (
      <CardChatProvider sessionId={() => "main"}>
        <CardOutcomeProvider
          scope={{ kind: "agent_roster", toolCallId: "call_roster" }}
        >
          <AgentRosterCard card={card} />
        </CardOutcomeProvider>
      </CardChatProvider>
    ))
  const reports = () =>
    reportChatCardOutcome.mock.calls.map((call) => call as unknown[])

  it("reports once after Create all finishes, naming the roster, not the agents", async () => {
    setServerState(state())
    inChat()
    fireEvent.click(screen.getByRole("button", { name: "Create all" }))
    await waitFor(() =>
      expect(screen.getByText(/Your team is ready/)).toBeInTheDocument()
    )
    await waitFor(() => expect(reports()).toHaveLength(1))
    expect(reports()[0]).toEqual([
      "u-roster",
      "call_roster",
      {
        kind: "agent_roster",
        decision: "applied",
        title: undefined,
        sessionId: "main",
        rosterId: ROSTER_ID,
      },
    ])
  })

  it("reports each single add, so a later add is heard too", async () => {
    setServerState(state())
    inChat()
    fireEvent.click(screen.getByRole("button", { name: "Add Deal Notes" }))
    await waitFor(() => expect(reports()).toHaveLength(1))
    fireEvent.click(screen.getByRole("button", { name: "Add Lead Follow-up" }))
    await waitFor(() => expect(reports()).toHaveLength(2))
  })

  it("still reports an add that finishes during Create all when the run's own adds fail", async () => {
    setServerState(state())
    let release!: () => void
    let failRun!: () => void
    const runGate = new Promise<void>((resolve) => {
      failRun = resolve
    })
    const base = addImpl
    addImpl = (a) =>
      a.id === "cccc3333"
        ? new Promise((resolve) => {
            release = () => resolve(base(a))
          })
        : runGate.then(() => Promise.reject(new Error("down")))
    inChat()
    fireEvent.click(screen.getByRole("button", { name: "Add Deal Notes" }))
    await waitFor(() =>
      expect(row("Deal Notes").dataset.entryStatus).toBe("adding")
    )
    fireEvent.click(screen.getByRole("button", { name: "Create all" }))
    await waitFor(() => expect(addCalls).toEqual(["cccc3333", "aaaa1111"]))
    // The lone add lands while the run is still going…
    release()
    await waitFor(() =>
      expect(row("Deal Notes").dataset.entryStatus).toBe("added")
    )
    expect(reports()).toHaveLength(0)
    // …and every add of the run itself fails: Ditto still hears once.
    failRun()
    await waitFor(() => expect(addCalls).toHaveLength(3))
    await waitFor(() => expect(reports()).toHaveLength(1))
    expect(reports()[0][2]).toMatchObject({ rosterId: ROSTER_ID })
  })

  it("reports nothing when no agent was added", async () => {
    setServerState(state())
    addImpl = async () => {
      throw new Error("down")
    }
    inChat()
    fireEvent.click(screen.getByRole("button", { name: "Create all" }))
    await waitFor(() => expect(addCalls).toHaveLength(3))
    await waitFor(() =>
      expect(
        screen.getByRole("button", { name: "Create all" })
      ).not.toBeDisabled()
    )
    expect(reports()).toHaveLength(0)
  })

  it("reports nothing outside a chat (the onboarding roster)", async () => {
    setServerState(state())
    render(() => <AgentRosterCard card={card} />)
    fireEvent.click(screen.getByRole("button", { name: "Add Deal Notes" }))
    await waitFor(() =>
      expect(row("Deal Notes").dataset.entryStatus).toBe("added")
    )
    expect(reports()).toHaveLength(0)
  })
})

describe("live roster (Peyton steer 2026-11-17)", () => {
  const edited = (): AgentRosterCardData => ({
    ...card,
    revision: 2,
    agents: [
      { ...card.agents[0], name: "Scout" },
      agent("dddd4444", "Recruiter"),
      card.agents[2],
      agent("eeee5555", "GitHub Watcher"),
    ],
  })
  const liveState = (
    next: AgentRosterCardData,
    extra: Partial<AgentRosterState> = {}
  ): AgentRosterState => ({
    rosterId: ROSTER_ID,
    source: "chat",
    dismissedAt: null,
    card: next,
    revision: next.revision ?? 1,
    inSetup: false,
    entries: next.agents.map((a) => ({
      entryId: a.id,
      status: "available" as const,
    })),
    ...extra,
  })

  it("redraws the same card in place when the team changes, keeping each row", async () => {
    setServerState(liveState(card))
    render(() => <AgentRosterCard card={card} />)
    const first = row("Lead Follow-up")
    const kept = row("Deal Notes")

    setServerState(liveState(edited()))
    await waitFor(() => expect(screen.getByText("Scout")).toBeInTheDocument())
    expect(screen.getAllByTestId("agent-roster")).toHaveLength(1)
    expect(rows().map((r) => r.dataset.entryId)).toEqual([
      "aaaa1111",
      "dddd4444",
      "cccc3333",
      "eeee5555",
    ])
    // The renamed and the untouched rows are the same DOM nodes as before.
    expect(row("Scout")).toBe(first)
    expect(row("Deal Notes")).toBe(kept)
    expect(screen.queryByText("Pipeline Watch")).toBeNull()
    expect(
      screen.getByRole("button", { name: "Add GitHub Watcher" })
    ).toBeEnabled()
  })

  it("never draws an older tool result over a newer team", () => {
    setServerState(liveState(edited()))
    render(() => <AgentRosterCard card={card} />)
    expect(screen.getByText("Scout")).toBeInTheDocument()
    expect(screen.queryByText("Lead Follow-up")).toBeNull()
  })

  it("in setup, confirms an added agent in place and never opens it", () => {
    setServerState(
      liveState(card, {
        inSetup: true,
        entries: card.agents.map((a, i) => ({
          entryId: a.id,
          status: i === 0 ? ("added" as const) : ("available" as const),
          agentId: i === 0 ? "agent-aaaa1111" : undefined,
        })),
      })
    )
    render(() => <AgentRosterCard card={card} />)
    const first = row("Lead Follow-up")
    expect(
      within(first).getByText("Ready. Chat with Lead Follow-up after setup.")
    ).toBeInTheDocument()
    expect(
      within(first).getByText("Hello from Lead Follow-up.")
    ).toBeInTheDocument()
    expect(screen.queryByRole("button", { name: /^Open / })).toBeNull()
    expect(openThread).not.toHaveBeenCalled()
  })

  it("marks the agents Create all has not reached yet as queued", async () => {
    setServerState(liveState(card))
    let release!: () => void
    addImpl = (a) =>
      new Promise((resolve) => {
        release = () =>
          resolve(
            liveState(card, {
              entries: [
                { entryId: a.id, status: "added" as const },
                ...card.agents
                  .filter((x) => x.id !== a.id)
                  .map((x) => ({
                    entryId: x.id,
                    status: "available" as const,
                  })),
              ],
            })
          )
      })
    render(() => <AgentRosterCard card={card} />)
    fireEvent.click(screen.getByRole("button", { name: "Create all" }))
    await waitFor(() =>
      expect(rows().map((r) => r.dataset.entryStatus)).toEqual([
        "adding",
        "queued",
        "queued",
      ])
    )
    expect(
      screen.getByRole("button", { name: "Add Pipeline Watch" })
    ).toBeDisabled()
    release()
  })

  it("keeps Create all in progress, and Not now off, until the last add settles", async () => {
    setServerState(liveState(card))
    const releases: Array<() => void> = []
    const done = new Set<string>()
    addImpl = (a) =>
      new Promise((resolve) => {
        releases.push(() => {
          done.add(a.id)
          resolve(
            liveState(card, {
              entries: card.agents.map((x) => ({
                entryId: x.id,
                status: done.has(x.id)
                  ? ("added" as const)
                  : ("available" as const),
              })),
            })
          )
        })
      })
    render(() => <AgentRosterCard card={card} />)
    fireEvent.click(screen.getByRole("button", { name: "Create all" }))
    for (let i = 0; i < card.agents.length - 1; i++) {
      await waitFor(() => expect(releases).toHaveLength(i + 1))
      releases[i]()
    }
    // The last add is in flight and nothing is queued any more: the run is
    // still not over.
    await waitFor(() => expect(releases).toHaveLength(card.agents.length))
    await waitFor(() =>
      expect(rows().at(-1)?.dataset.entryStatus).toBe("adding")
    )
    expect(
      screen.getByRole("button", { name: /Creating your team/ })
    ).toBeDisabled()
    expect(screen.getByRole("button", { name: "Not now" })).toBeDisabled()
    releases.at(-1)?.()
    await waitFor(() =>
      expect(
        screen.getByText(
          "Your team is ready. Each agent says hello in its own chat."
        )
      ).toBeInTheDocument()
    )
  })

  it("keeps an add in flight and its error across a remount", async () => {
    setServerState(liveState(card))
    let fail!: () => void
    addImpl = () =>
      new Promise((_, reject) => {
        fail = () => reject(new Error("boom"))
      })
    render(() => <AgentRosterCard card={card} />)
    fireEvent.click(screen.getByRole("button", { name: "Add Lead Follow-up" }))
    await waitFor(() =>
      expect(row("Lead Follow-up").dataset.entryStatus).toBe("adding")
    )

    // The saved reply replaces the streamed one: the card is drawn again.
    cleanup()
    render(() => <AgentRosterCard card={card} />)
    expect(row("Lead Follow-up").dataset.entryStatus).toBe("adding")
    fail()
    await waitFor(() =>
      expect(
        screen.getByRole("button", { name: "Try adding Lead Follow-up again" })
      ).toBeInTheDocument()
    )
    cleanup()
    render(() => <AgentRosterCard card={card} />)
    expect(
      screen.getByRole("button", { name: "Try adding Lead Follow-up again" })
    ).toBeInTheDocument()
  })
})

describe("AgentRosterUpdateMarker", () => {
  const result = {
    ...card,
    revision: 2,
    updated: true,
    changes: [
      {
        op: "rename",
        entryId: "aaaa1111",
        summary: "Renamed Lead Follow-up to Scout",
      },
      { op: "add", entryId: "eeee5555", summary: "Added GitHub Watcher" },
    ],
    created: ["Deal Notes"],
    note: "for the model",
  }

  it("reads only update_agent_roster's own result", () => {
    expect(
      parseAgentRosterUpdate("update_agent_roster", JSON.stringify(result))
        ?.card.revision
    ).toBe(2)
    expect(
      parseAgentRosterUpdate("suggest_agents", JSON.stringify(result))
    ).toBeNull()
    expect(
      parseAgentRosterUpdate(
        "update_agent_roster",
        JSON.stringify({ ...result, updated: false })
      )
    ).toBeNull()
  })

  it("redraws a card whose roster has not loaded yet from a newer update", async () => {
    const update = parseAgentRosterUpdate("update_agent_roster", {
      ...result,
      agents: [{ ...card.agents[0], name: "Scout" }, ...card.agents.slice(1)],
    })!
    render(() => (
      <>
        <AgentRosterCard card={card} />
        <AgentRosterUpdateMarker update={update} />
      </>
    ))
    await waitFor(() => expect(screen.getByText("Scout")).toBeInTheDocument())
    expect(screen.queryByText("Lead Follow-up")).toBeNull()
  })

  it("marks what changed and hands the newer team to the card", async () => {
    const update = parseAgentRosterUpdate("update_agent_roster", result)!
    render(() => <AgentRosterUpdateMarker update={update} />)
    const marker = screen.getByTestId("agent-roster-update")
    expect(marker).toHaveTextContent("Updated the team")
    expect(marker).toHaveTextContent("Renamed Lead Follow-up to Scout")
    expect(marker).toHaveTextContent("Created Deal Notes")
    await waitFor(() => expect(adopted).toHaveLength(1))
    expect(adopted[0].card.revision).toBe(2)
  })
})

describe("AgentRosterCard and setup's agents answer (DITTO-2985)", () => {
  it("records an add and a Not now, on any roster, once each succeeds", async () => {
    setServerState(state())
    render(() => <AgentRosterCard card={card} />)
    fireEvent.click(screen.getByRole("button", { name: "Add Lead Follow-up" }))
    await waitFor(() =>
      expect(recordSetupAgents).toHaveBeenCalledWith("added", "u-roster")
    )
    fireEvent.click(screen.getByRole("button", { name: "Not now" }))
    await waitFor(() =>
      expect(recordSetupAgents).toHaveBeenCalledWith("dismissed", "u-roster")
    )
  })

  it("records nothing for an add that fails", async () => {
    setServerState(state())
    addImpl = async () => {
      throw new Error("nope")
    }
    render(() => <AgentRosterCard card={card} />)
    fireEvent.click(screen.getByRole("button", { name: "Add Lead Follow-up" }))
    await waitFor(() => expect(addCalls).toEqual(["aaaa1111"]))
    await Promise.resolve()
    expect(recordSetupAgents).not.toHaveBeenCalled()
  })
})
