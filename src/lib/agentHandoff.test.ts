import { describe, expect, it } from "vitest"
import { agentHandoffFromApproval } from "./agentHandoff"

const args = {
  agent: "agent-research",
  agent_name: "Research agent",
  thread_id: "research-main",
  message: "  What did you find on Lisbon hotels?  ",
  source_agent_id: "main",
}

const applied = (result: unknown, extra: Record<string, unknown> = {}) => ({
  toolName: "message_agent",
  status: "applied",
  arguments: args,
  result,
  ...extra,
})

describe("agentHandoffFromApproval", () => {
  it("reads an answered handoff from the server's DirectAgentMessageResult", () => {
    expect(
      agentHandoffFromApproval(
        applied({
          status: "completed",
          agent_id: "agent-research",
          agent_name: "Research agent",
          thread_id: "research-main",
          answer: "  Three good fits.  ",
          pair_id: "pair-1",
        })
      )
    ).toEqual({
      targetAgentId: "agent-research",
      targetName: "Research agent",
      targetThreadId: "research-main",
      sourceAgentId: "main",
      request: "What did you find on Lisbon hotels?",
      reply: { state: "answered", text: "Three good fits." },
    })
  })

  it("names the target's Space only outside the personal one", () => {
    expect(
      agentHandoffFromApproval(applied({ status: "completed" }))
    ).not.toHaveProperty("spaceName")
    expect(
      agentHandoffFromApproval(
        applied(
          { status: "completed" },
          {
            arguments: {
              ...args,
              space: "app_aurora_owner",
              space_name: "Aurora team",
            },
          }
        )
      )?.spaceName
    ).toBe("Aurora team")
  })

  it("keeps a completed reply whose text stayed in the agent's own chat", () => {
    expect(
      agentHandoffFromApproval(applied({ status: "completed" }))?.reply
    ).toEqual({ state: "answered" })
  })

  it.each([
    ["pending", "working"],
    ["queued", "working"],
    ["running", "working"],
    ["timed_out", "failed"],
    ["failed", "failed"],
    ["canceled", "canceled"],
  ])("maps result status %s to %s", (status, state) => {
    expect(agentHandoffFromApproval(applied({ status }))?.reply.state).toBe(
      state
    )
  })

  it("never carries the server's failure text", () => {
    const handoff = agentHandoffFromApproval(
      applied({ status: "failed", failure: "pq: deadlock detected" })
    )
    expect(JSON.stringify(handoff)).not.toContain("deadlock")
  })

  it("opens as sending while the approval is applied", () => {
    expect(
      agentHandoffFromApproval(
        { toolName: "message_agent", status: "pending", arguments: args },
        { sending: true }
      )?.reply
    ).toEqual({ state: "sending" })
  })

  it.each(["rejected", "failed", "expired"])(
    "keeps the approval card for a %s row even while a decision is in flight",
    (status) => {
      expect(
        agentHandoffFromApproval(
          { toolName: "message_agent", status, arguments: args },
          { sending: true }
        )
      ).toBeNull()
    }
  )

  it.each([
    ["another tool", { toolName: "gmail_send" }],
    ["an undecided row", { status: "pending" }],
    ["a rejected row", { status: "rejected" }],
    ["a failed approval", { status: "failed" }],
    ["a row without a message", { arguments: { ...args, message: " " } }],
    ["a row without an agent name", { arguments: { ...args, agent_name: "" } }],
  ])("leaves %s to the approval card", (_, extra) => {
    expect(
      agentHandoffFromApproval(applied({ status: "completed" }, extra))
    ).toBeNull()
  })

  it("names the resolved target's Space, not the one the call asked for", () => {
    const asked = {
      ...args,
      space: "app_aurora_owner",
      space_name: "Aurora team",
    }
    // The server resolved the target in a different shared Space.
    expect(
      agentHandoffFromApproval(
        applied(
          {
            status: "completed",
            space_kg_id: "app_borealis_owner",
            space_name: "Borealis team",
          },
          { arguments: asked }
        )
      )?.spaceName
    ).toBe("Borealis team")
    // ...or in the person's own Space, which the thread leaves unnamed.
    expect(
      agentHandoffFromApproval(
        applied(
          { status: "completed", space_name: "Personal" },
          { arguments: asked }
        )
      )
    ).not.toHaveProperty("spaceName")
    // A shared Space can be named "Personal": its graph id, not its name,
    // says it is not the person's own, so the thread still names it.
    expect(
      agentHandoffFromApproval(
        applied(
          {
            status: "completed",
            space_kg_id: "app_shared_owner",
            space_name: "Personal",
          },
          { arguments: asked }
        )
      )?.spaceName
    ).toBe("Personal")
    // While sending there is no result yet, so the call's Space stands.
    expect(
      agentHandoffFromApproval(
        { toolName: "message_agent", status: "pending", arguments: asked },
        { sending: true }
      )?.spaceName
    ).toBe("Aurora team")
  })

  it("prefers the server's resolved target over the call's arguments", () => {
    const handoff = agentHandoffFromApproval(
      applied({
        status: "completed",
        agent_id: "agent-research-2",
        agent_name: "Research",
        thread_id: "research-2-main",
      })
    )
    expect(handoff).toMatchObject({
      targetAgentId: "agent-research-2",
      targetName: "Research",
      targetThreadId: "research-2-main",
    })
  })

  it("leaves an applied row without a readable result to the approval card", () => {
    expect(agentHandoffFromApproval(applied(undefined))).toBeNull()
    expect(agentHandoffFromApproval(applied("not json"))).toBeNull()
    expect(agentHandoffFromApproval(applied({}))).toBeNull()
    expect(agentHandoffFromApproval(applied({ status: "" }))).toBeNull()
  })
})
