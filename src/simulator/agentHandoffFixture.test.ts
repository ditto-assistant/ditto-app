import { describe, expect, it } from "vitest"
import {
  agentHandoffApprovalRow,
  agentHandoffConversation,
} from "./agentHandoffFixture"

describe("agent handoff fixture", () => {
  it("records each message_agent call with the arguments its approval row holds", () => {
    const turns = agentHandoffConversation()
    expect(turns.length).toBeGreaterThan(0)
    let inspected = 0
    for (const turn of turns) {
      const call = turn.output?.find((part) => part.type === "tool_call")
      const result = turn.output?.find((part) => part.type === "tool_result")
      expect(call?.toolCall?.name).toBe("message_agent")
      const proposal = JSON.parse(result?.toolCallResponse?.output ?? "{}")
      const row = agentHandoffApprovalRow(proposal.approvalId)
      const callArgs = JSON.parse(call?.toolCall?.args ?? "")
      expect(callArgs.message).toEqual(expect.any(String))
      expect(callArgs).toEqual(proposal.spec.arguments)
      expect(callArgs).toEqual(row?.arguments)
      inspected++
    }
    expect(inspected).toBe(turns.length)
  })
})
