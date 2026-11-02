import { describe, expect, it } from "vitest"
import { ChatAgentSchema } from "@/api/chatAgents"
import { SessionSchema } from "@/api/sessions"
import {
  isCanonicalSpaceMainSession,
  isMainAgentID,
  resolveMainAgentIdentity,
} from "./mainAgentIdentity"

const kgID = "app_design_owner"
const id = `main:${kgID}`
const session = (overrides = {}) =>
  SessionSchema.parse({
    id,
    agentId: id,
    kgID,
    threadKind: "main",
    title: "Design assistant",
    status: "active",
    metadata: { description: "Space context" },
    createdAt: "0001-01-01T00:00:00Z",
    updatedAt: "0001-01-01T00:00:00Z",
    ...overrides,
  })

describe("Main agent identity", () => {
  it("preserves the returned KG and accepts only a canonical Main belonging to it", () => {
    const row = session()
    expect(row.kgID).toBe(kgID)
    expect(isCanonicalSpaceMainSession(row, kgID)).toBe(true)
    expect(resolveMainAgentIdentity(kgID, [], [row])).toEqual({
      agentId: id,
      mainThreadId: id,
      name: "Design assistant",
      virtual: true,
    })
  })

  it.each([
    { kgID: "other" },
    { kgID: undefined },
    { agentId: "other" },
    { threadKind: "normal" },
    { id: "main:other" },
  ])("does not resolve an alias from mismatched metadata %j", (overrides) => {
    expect(isCanonicalSpaceMainSession(session(overrides), kgID)).toBe(false)
    expect(
      resolveMainAgentIdentity(kgID, [], [session(overrides)]).agentId
    ).toBe("main")
  })

  it("uses real directory Main without creating another identity and preserves its name", () => {
    const agent = ChatAgentSchema.parse({
      id,
      mainThreadId: id,
      kgId: kgID,
      name: "Space planner",
    })
    expect(resolveMainAgentIdentity(kgID, [agent], [session()])).toEqual({
      agentId: id,
      mainThreadId: id,
      name: "Space planner",
      virtual: false,
    })
    expect(resolveMainAgentIdentity("other", [agent]).agentId).toBe("main")
    expect(resolveMainAgentIdentity(undefined, [agent]).agentId).toBe("main")
  })

  it("leaves a missing or legacy Main as the server alias and never uses a child name", () => {
    expect(resolveMainAgentIdentity(kgID, [])).toMatchObject({
      agentId: "main",
      name: "Main Ditto",
    })
    const agent = ChatAgentSchema.parse({
      id: "main",
      kgId: kgID,
      name: "Legacy Space assistant",
    })
    expect(resolveMainAgentIdentity(kgID, [agent])).toMatchObject({
      agentId: "main",
      name: "Legacy Space assistant",
    })
    expect(resolveMainAgentIdentity("", [], [session()])).toMatchObject({
      agentId: "main",
      name: "Main Ditto",
    })
  })
})

describe("isMainAgentID", () => {
  it("names personal and Space Mains, nothing else", () => {
    expect(isMainAgentID("main")).toBe(true)
    expect(isMainAgentID(id)).toBe(true)
    expect(isMainAgentID("research")).toBe(false)
    expect(isMainAgentID("mainframe-agent")).toBe(false)
    expect(isMainAgentID(undefined)).toBe(false)
  })
})
