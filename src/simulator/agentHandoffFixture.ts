/**
 * FB-128: agent-to-agent handoffs (`message_agent`) drawn as a thread under
 * the turn that asked for them. Main Ditto messages two of the simulator's
 * agents; the decided approval rows carry the backend's
 * `DirectAgentMessageResult` (pkg/core/direct_agent_messaging.go) so every
 * reply state the thread renders is reachable: answered, still working in the
 * target's chat, and failed.
 */
import type { ContentV2, Memory } from "@/api/getMemories"

export const AGENT_HANDOFF_THREAD_ID = "sim-agent-handoff"

interface HandoffFixture {
  approvalId: string
  turnId: string
  prompt: string
  lead: string
  target: { id: string; name: string; threadId: string }
  message: string
  result: Record<string, unknown>
  timestamp: string
  space?: { kgId: string; name: string }
}

const RESEARCH = {
  id: "sim-chat-agent",
  name: "Research agent",
  threadId: "sim-agent-research-main",
}
const OPS = {
  id: "sim-chat-agent-ops",
  name: "Ops agent",
  threadId: "sim-agent-ops-main",
}

const handoffs: HandoffFixture[] = [
  {
    approvalId: "sim-agent-handoff-answered",
    turnId: "sim-agent-handoff-answered-turn",
    prompt: "Ask the Research agent what it found on Lisbon hotels.",
    lead: "I'll check with the Research agent.",
    target: RESEARCH,
    message:
      "What did you find on hotels in Lisbon for March 14 to 18? Two adults, walkable to Alfama, under €220 a night.",
    result: {
      message_id: "sim-agent-handoff-answered-msg",
      status: "completed",
      agent_id: RESEARCH.id,
      agent_name: RESEARCH.name,
      thread_id: RESEARCH.threadId,
      space_name: "Personal",
      pair_id: "sim-agent-research-reply",
      answer:
        "Three good fits for March 14–18:\n\n- **Memmo Alfama**: €205/night, rooftop pool, 4 min to the Sé.\n- **Santiago de Alfama**: €198/night, quiet street, breakfast included.\n- **Lisboa Carmo**: €176/night, a 12 min walk but the best reviews for light sleepers.\n\nAll three have free cancellation until March 7.",
    },
    timestamp: "2026-04-30T02:40:00.000Z",
  },
  {
    approvalId: "sim-agent-handoff-working",
    turnId: "sim-agent-handoff-working-turn",
    prompt: "Have the Ops agent check whether the March invoice went out.",
    lead: "Asking the Ops agent now.",
    target: OPS,
    space: { kgId: "app_sim_aurora_team", name: "Aurora team" },
    message:
      "Did the March invoice for Aurora go out? If it did, when, and to which address?",
    result: {
      message_id: "sim-agent-handoff-working-msg",
      status: "pending",
      agent_id: OPS.id,
      agent_name: OPS.name,
      thread_id: OPS.threadId,
      space_name: "Aurora team",
      instructions:
        "The target agent is still working on this message in its dedicated thread. Do not resend the same message.",
    },
    timestamp: "2026-04-30T02:42:00.000Z",
  },
  {
    approvalId: "sim-agent-handoff-failed",
    turnId: "sim-agent-handoff-failed-turn",
    prompt: "Ask the Ops agent to pause the weekly digest.",
    lead: "I'll ask the Ops agent to pause it.",
    target: OPS,
    message: "Please pause the weekly digest workflow until further notice.",
    result: {
      message_id: "sim-agent-handoff-failed-msg",
      status: "failed",
      agent_id: OPS.id,
      agent_name: OPS.name,
      thread_id: OPS.threadId,
      space_name: "Personal",
      failure: "The agent's model request timed out.",
      instructions: "The target agent could not complete the request.",
    },
    timestamp: "2026-04-30T02:44:00.000Z",
  },
]

const args = (h: HandoffFixture) => ({
  agent: h.target.id,
  agent_name: h.target.name,
  // The backend names a Space only outside the personal one.
  ...(h.space ? { space: h.space.kgId, space_name: h.space.name } : {}),
  ownership: h.space ? "shared_space" : "personal",
  thread_id: h.target.threadId,
  message: h.message,
  source_agent_id: "main",
  source_thread_id: AGENT_HANDOFF_THREAD_ID,
})

const turn = (h: HandoffFixture): Memory => {
  const callId = `${h.approvalId}-call`
  const output: ContentV2[] = [
    { type: "text", content: h.lead },
    {
      type: "tool_call",
      content: "",
      toolCall: {
        id: callId,
        name: "message_agent",
        args: JSON.stringify(args(h)),
      },
    },
    {
      type: "tool_result",
      content: "",
      toolCallResponse: {
        id: callId,
        output: JSON.stringify({
          kind: "tool_approval_proposal",
          approvalId: h.approvalId,
          status: "awaiting_confirmation",
          spec: {
            approvalId: h.approvalId,
            toolName: "message_agent",
            toolTitle: `Message agent ${h.target.name}`,
            fields: [
              { key: "agent_name", label: "Agent" },
              { key: "space_name", label: "Space" },
              { key: "message", label: "Message" },
            ],
            arguments: args(h),
          },
        }),
      },
    },
  ]
  return {
    id: h.turnId,
    score: 1,
    timestamp: new Date(h.timestamp),
    vector_distance: 0.82,
    depth: 0,
    input: [{ type: "text", content: h.prompt }],
    output,
  }
}

/** Newest first, as the conversations feed serves them. */
export const agentHandoffConversation = (): Memory[] =>
  handoffs.map(turn).reverse()

/** The decided server row GET /api/v5/tool-approvals/:id answers. */
export function agentHandoffApprovalRow(
  approvalId: string
): Record<string, unknown> | undefined {
  const h = handoffs.find((item) => item.approvalId === approvalId)
  if (!h) return undefined
  return {
    id: h.approvalId,
    status: "applied",
    toolName: "message_agent",
    toolTitle: `Message agent ${h.target.name}`,
    arguments: args(h),
    result: h.result,
  }
}
