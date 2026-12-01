import { describe, expect, it } from "vitest"
import type { ChatAgent } from "@/api/chatAgents"
import { resolveMainAgentIdentity } from "@/lib/mainAgentIdentity"
import {
  resolveShareTarget,
  SHARE_CONTACT_LIMIT,
  shareContactsFor,
  shareContactsSignature,
  shareTargetsFor,
} from "./shareTargets"

const agent = (id: string, overrides: Partial<ChatAgent> = {}): ChatAgent => ({
  id,
  kind: "chat",
  name: id,
  mainThreadId: `thread-${id}`,
  kgId: "",
  status: "active",
  pinned: false,
  threadCount: 1,
  lastActivityAt: null,
  metadata: {},
  connections: [],
  ...overrides,
})

const targetsFor = (agents: ChatAgent[]) =>
  shareTargetsFor({
    kgID: undefined,
    agents,
    main: resolveMainAgentIdentity(undefined, agents, []),
    mainLabel: "Main Agent",
    untitledLabel: "Untitled agent",
  })

describe("shareTargetsFor", () => {
  it("offers Main and every active chat agent, Main first", () => {
    const targets = targetsFor([
      agent("writer"),
      agent("archived", { status: "archived" }),
      agent("client", { kind: "client" }),
    ])
    expect(targets.map((target) => target.main)).toEqual([true, false])
    expect(targets[1]).toMatchObject({
      agentId: "writer",
      draftThreadId: "thread-writer",
    })
  })
})

describe("resolveShareTarget", () => {
  it("finds the agent a share-sheet contact named, and nothing for a stale one", () => {
    const targets = targetsFor([agent("writer")])
    expect(resolveShareTarget(targets, "writer")?.agentId).toBe("writer")
    expect(resolveShareTarget(targets, "deleted-agent")).toBeUndefined()
    expect(resolveShareTarget(targets, undefined)).toBeUndefined()
  })
})

describe("shareContactsFor", () => {
  it("keeps Main first, then the most recently active agents, up to the limit", () => {
    const agents = Array.from({ length: SHARE_CONTACT_LIMIT + 3 }, (_, i) =>
      agent(`agent-${i}`, { lastActivityAt: new Date(2026, 0, i + 1) })
    )
    const contacts = shareContactsFor(targetsFor(agents), agents)
    expect(contacts).toHaveLength(SHARE_CONTACT_LIMIT)
    expect(contacts[0]).toMatchObject({ name: targetsFor(agents)[0].name })
    expect(targetsFor(agents)[0].main).toBe(true)
    expect(contacts[1].id).toBe(`agent-${SHARE_CONTACT_LIMIT + 2}`)
    expect(contacts[2].id).toBe(`agent-${SHARE_CONTACT_LIMIT + 1}`)
  })

  it("changes signature when an agent is renamed", () => {
    const before = shareContactsSignature([{ id: "a", name: "Writer" }])
    const after = shareContactsSignature([{ id: "a", name: "Editor" }])
    expect(before).not.toBe(after)
  })
})
