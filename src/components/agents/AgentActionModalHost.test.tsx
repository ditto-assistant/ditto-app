/// <reference lib="dom" />
import { cleanup, render, screen } from "@solidjs/testing-library"
import { createSignal, flush } from "solid-js"
import { afterEach, describe, expect, it, vi } from "vitest"
import type { ChatAgent } from "@/api/chatAgents"

const mocks = vi.hoisted(() => ({
  agents: [] as ChatAgent[],
  agentsKg: [] as (string | undefined)[],
  dittoOnly: [] as (boolean | undefined)[],
  merge: [] as Record<string, unknown>[],
  transfer: [] as Record<string, unknown>[],
}))

const [activeKgID, setActiveKgID] = createSignal<string | undefined>("")
vi.mock("@/hooks/useActiveGraph", () => ({
  useActiveGraphKgID: () => activeKgID,
}))

vi.mock("@/hooks/useChatAgents", () => ({
  useChatAgents: (options: {
    kg?: () => string | undefined
    dittoAgentsOnly?: boolean
  }) => ({
    get data() {
      mocks.dittoOnly.push(options.dittoAgentsOnly)
      mocks.agentsKg.push(options.kg?.())
      return { agents: mocks.agents }
    },
    isSuccess: true,
    isRefetchError: false,
  }),
}))

vi.mock("@/hooks/useThreads", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/hooks/useThreads")>()),
  useThreads: () => ({ sessions: () => [] }),
}))

// The dialogs have their own tests; here they only record what the host hands
// them.
vi.mock("@/components/agents/MergeAgentsDialog", () => ({
  default: (props: Record<string, unknown>) => {
    mocks.merge.push(props)
    return <div role="dialog" aria-label="merge" />
  },
}))
vi.mock("@/components/agents/TransferAgentDialog", () => ({
  default: (props: Record<string, unknown>) => {
    mocks.transfer.push(props)
    return <div role="dialog" aria-label="transfer" />
  },
}))

import AgentActionModalHost from "@/components/agents/AgentActionModalHost"
import {
  agentActionTarget,
  closeAgentActionModal,
  openMergeAgentModal,
  openTransferAgentModal,
} from "@/components/agents/agentActionModalState"

const agent = (id: string, overrides: Partial<ChatAgent> = {}): ChatAgent => ({
  id,
  kind: "chat",
  name: id,
  mainThreadId: id,
  kgId: "",
  status: "active",
  pinned: false,
  threadCount: 0,
  lastActivityAt: null,
  metadata: {},
  connections: [],
  ...overrides,
})

const research = agent("research", { name: "Research" })
const main = agent("main", { kind: "main", name: "" })
const work = agent("work", { name: "Work" })
const archived = agent("old", { name: "Old", status: "archived" })

describe("AgentActionModalHost", () => {
  afterEach(() => {
    closeAgentActionModal()
    cleanup()
    mocks.merge.length = 0
    mocks.transfer.length = 0
    mocks.agentsKg.length = 0
    mocks.dittoOnly.length = 0
    setActiveKgID("")
    flush()
  })

  it("opens Merge with the Space's other live agents, Main first", () => {
    mocks.agents = [work, research, archived, main]
    const onMerged = vi.fn()
    render(() => <AgentActionModalHost />)

    openMergeAgentModal(research, "", { onMerged })
    flush()

    expect(screen.getByRole("dialog", { name: "merge" })).toBeTruthy()
    const props = mocks.merge.at(-1)!
    expect(props.agent).toBe(research)
    expect(props.currentKgID).toBe("")
    expect(props.open).toBe(true)
    expect((props.candidates as ChatAgent[]).map((a) => a.id)).toEqual([
      "main",
      "work",
    ])
    expect(props.onMerged).toBe(onMerged)
    expect(new Set(mocks.agentsKg)).toEqual(new Set([""]))
    // Only the server can tell an app's inbox from an agent in this list.
    expect(new Set(mocks.dittoOnly)).toEqual(new Set([true]))
    expect(screen.queryByRole("dialog", { name: "transfer" })).toBeNull()

    // Dismissing the dialog closes the host.
    ;(props.onOpenChange as (open: boolean) => void)(false)
    flush()
    expect(agentActionTarget()).toBeNull()
    expect(screen.queryByRole("dialog", { name: "merge" })).toBeNull()
  })

  it("closes Merge when the active Space changes under it", () => {
    mocks.agents = [work, research, main]
    render(() => <AgentActionModalHost />)

    openMergeAgentModal(research, "")
    flush()
    expect(screen.getByRole("dialog", { name: "merge" })).toBeTruthy()

    // "main" and "" are the same Space, so nothing changes.
    setActiveKgID("main")
    flush()
    expect(screen.getByRole("dialog", { name: "merge" })).toBeTruthy()

    // While the Space is resolving, the dialog is hidden but kept.
    setActiveKgID(undefined)
    flush()
    expect(screen.queryByRole("dialog", { name: "merge" })).toBeNull()
    expect(agentActionTarget()?.kind).toBe("merge")
    setActiveKgID("")
    flush()
    expect(screen.getByRole("dialog", { name: "merge" })).toBeTruthy()

    // Another Space closes it: its agents are not merge targets for this one.
    setActiveKgID("app_other_u1")
    flush()
    expect(agentActionTarget()).toBeNull()
    expect(screen.queryByRole("dialog", { name: "merge" })).toBeNull()
  })

  it("never shows Merge when opened for a Space that is no longer active", () => {
    mocks.agents = [work, research, main]
    setActiveKgID("app_other_u1")
    flush()
    render(() => <AgentActionModalHost />)

    openMergeAgentModal(research, "")
    flush()
    expect(mocks.merge).toHaveLength(0)
    expect(agentActionTarget()).toBeNull()
  })

  it("opens Transfer for the agent's own Space", () => {
    render(() => <AgentActionModalHost />)

    openTransferAgentModal(work, "app_other_u1", "Work · abc123")
    flush()

    expect(screen.getByRole("dialog", { name: "transfer" })).toBeTruthy()
    const props = mocks.transfer.at(-1)!
    expect(props.agent).toBe(work)
    expect(props.displayName).toBe("Work · abc123")
    expect(props.currentKgID).toBe("app_other_u1")
    expect(screen.queryByRole("dialog", { name: "merge" })).toBeNull()

    ;(props.onOpenChange as (open: boolean) => void)(false)
    flush()
    expect(agentActionTarget()).toBeNull()
  })
})
