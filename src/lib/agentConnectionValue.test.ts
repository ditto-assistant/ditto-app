import { describe, expect, it } from "vitest"
import { isAttachableAgent } from "./agentConnectionValue"

const agent = { id: "a", kind: "chat", status: "active" } as const

describe("isAttachableAgent", () => {
  it("accepts the person's agents and an app's own agent", () => {
    expect(isAttachableAgent(agent)).toBe(true)
    expect(isAttachableAgent({ ...agent, kind: "mcp" })).toBe(true)
    expect(isAttachableAgent({ ...agent, status: "archived" })).toBe(false)
  })

  it.each([
    { id: "external:inference-abcdef012345" },
    { id: " Inference:work" },
    { mainThreadId: "inference:work" },
    { metadata: { inference: { endpointId: "ep" } } },
  ])("refuses a Router endpoint known by %o", (marker) => {
    expect(isAttachableAgent({ ...agent, ...marker })).toBe(false)
  })
})
