import { describe, expect, it } from "vitest"
import { type ChatAgent, ChatAgentSchema } from "@/api/chatAgents"
import { forwardedMessageText, forwardTargets } from "./ForwardToAgentMenu"

const agent = (fields: Partial<ChatAgent> & { id: string }): ChatAgent =>
  ChatAgentSchema.parse({ kind: "chat", status: "active", ...fields })

const main = {
  agentId: "main",
  mainThreadId: "main",
  name: "Main Ditto",
  virtual: false,
}

const labels = { mainLabel: "Ditto", untitledLabel: "Untitled agent" }

describe("forwardTargets", () => {
  const agents = [
    agent({ id: "research", name: "Research", mainThreadId: "t-research" }),
    agent({ id: "writer", name: "", mainThreadId: "t-writer" }),
    agent({ id: "no-chat", name: "No chat yet", mainThreadId: "" }),
    agent({
      id: "archived",
      name: "Archived",
      mainThreadId: "t-arch",
      status: "archived",
    }),
    agent({
      id: "slack",
      kind: "connector",
      name: "Slack",
      mainThreadId: "t-slack",
    }),
    agent({ id: "main", kind: "main", name: "", mainThreadId: "main" }),
  ]

  it("lists Main and openable chat agents, never apps or the current agent", () => {
    const targets = forwardTargets({
      kgID: "",
      agents,
      main,
      currentAgentId: "research",
      ...labels,
    })
    expect(targets.map((target) => [target.agentId, target.name])).toEqual([
      ["main", "Ditto"],
      ["writer", "Untitled agent"],
    ])
    expect(targets[0]).toMatchObject({ draftThreadId: "main", main: true })
    expect(targets[1]).toMatchObject({
      draftThreadId: "t-writer",
      main: false,
    })
  })

  it("keeps namesake labels and thread destinations stable when one is current", () => {
    const options = {
      kgID: "",
      agents: [
        agent({ id: "agent-111111", name: "Research", mainThreadId: "t-one" }),
        agent({ id: "agent-222222", name: "Research", mainThreadId: "t-two" }),
      ],
      main,
      ...labels,
    }
    const targets = forwardTargets({ ...options, currentAgentId: "main" })
    expect(
      targets.map(({ name, draftThreadId }) => [name, draftThreadId])
    ).toEqual([
      ["Research · 111111", "t-one"],
      ["Research · 222222", "t-two"],
    ])
    expect(
      forwardTargets({ ...options, currentAgentId: "agent-111111" })[1]
    ).toEqual(targets[1])
  })

  it("never offers the legacy Instruction keeper", () => {
    const targets = forwardTargets({
      kgID: "",
      agents: [
        ...agents,
        agent({
          id: "ditto-instruction-sync",
          name: "Instruction keeper",
          mainThreadId: "ditto-instruction-sync",
        }),
      ],
      main,
      currentAgentId: "research",
      ...labels,
    })
    expect(targets.map((target) => target.agentId)).not.toContain(
      "ditto-instruction-sync"
    )
  })

  it("never offers Router endpoints, Ditto Code or app inboxes stored as chat agents", () => {
    const targets = forwardTargets({
      kgID: "",
      agents: [
        ...agents,
        agent({
          id: "external:inference-abcdef012345",
          name: "inference:ditto-code",
          mainThreadId: "external:inference-abcdef012345",
        }),
        agent({
          id: "legacy-code",
          name: "ditto-code",
          mainThreadId: "t-legacy-code",
        }),
        agent({
          id: "other-apps",
          name: "Other apps",
          mainThreadId: "t-other-apps",
          metadata: { mcpAutoCreated: true, mcpInbox: true },
        }),
      ],
      main,
      currentAgentId: "research",
      codeAgentIds: new Set(["legacy-code"]),
      ...labels,
    })
    expect(targets.map((target) => target.agentId)).toEqual(["main", "writer"])
  })

  it("leaves Main out when the message is already in Main's chat", () => {
    const targets = forwardTargets({
      kgID: "",
      agents,
      main,
      currentAgentId: "main",
      ...labels,
    })
    expect(targets.map((target) => target.agentId)).toEqual([
      "research",
      "writer",
    ])
  })

  it("drafts into a Space Main's own thread, and a virtual Main's alias", () => {
    const space = {
      agentId: "main:kg-1",
      mainThreadId: "main:kg-1",
      name: "Team Ditto",
      virtual: false,
    }
    expect(
      forwardTargets({
        kgID: "kg-1",
        agents: [],
        main: space,
        currentAgentId: "x",
        ...labels,
      })[0]
    ).toMatchObject({ draftThreadId: "main:kg-1", name: "Team Ditto" })
    expect(
      forwardTargets({
        kgID: "kg-1",
        agents: [],
        main: { ...space, virtual: true },
        currentAgentId: "x",
        ...labels,
      })[0]
    ).toMatchObject({ draftThreadId: "main" })
  })

  it("skips agents from another graph", () => {
    const targets = forwardTargets({
      kgID: "kg-1",
      agents: [
        agent({ id: "a", name: "Here", mainThreadId: "t-a", kgId: "kg-1" }),
        agent({
          id: "b",
          name: "Elsewhere",
          mainThreadId: "t-b",
          kgId: "kg-2",
        }),
      ],
      main,
      currentAgentId: "main",
      ...labels,
    })
    expect(targets.map((target) => target.agentId)).toEqual(["a"])
  })
})

describe("forwardedMessageText", () => {
  it("heads the trimmed message with where it came from", () => {
    expect(
      forwardedMessageText("  Handoff note\n", "Forwarded from Research:")
    ).toBe("Forwarded from Research:\n\nHandoff note")
  })
})
