/**
 * Long content that must wrap, truncate or scroll inside its own box and never
 * push the chat sideways (the Source Checker report): a long URL, a labelled
 * link, long file names such as `article-ramp-training.md`, a long italic
 * sentence with an unbroken token, a long code line, a wide table, and
 * agent-message cards nested inside an MCP exchange's audit dialog ("Message
 * from Cursor via MCP"). `scripts/tests/simulator-chat-horizontal-overflow.ts`
 * measures this thread at phone and desktop widths.
 */
import type { MessageContext } from "@/types/messageContext"
import type { ContentV2, Memory } from "@/types/memory"

export const CHAT_OVERFLOW_THREAD_ID = "sim-chat-overflow"

const LONG_URL =
  "https://research.example.com/source-checker/2026/12/ramp-training/longitudinal-cohort-study-with-an-unbroken-path-segment-0123456789abcdef0123456789abcdef0123456789abcdef?utm_source=cursor&utm_medium=mcp&utm_campaign=source_checker_article_ramp_training"

const LONG_FILE =
  "drafts/2026/12/article-ramp-training-sources-and-citations-checked-by-source-checker-final-v3.md"

const LONG_TOKEN =
  "ramp_training_cohort_2026_q4_retention_lift_forty_percent_unverified_claim_reference"

const LONG_CODE_LINE = `const sources = await verifySources({ article: "${LONG_FILE}", citations: ["${LONG_URL}"], retries: 3, timeoutMs: 30_000, userAgent: "source-checker/1.0" })`

const LONG_ITALIC = `*The cited figure comes from a press release (internal reference ${LONG_TOKEN}) rather than from the study itself, so Source Checker treats it as unconfirmed until the authors publish their data.*`

/** Everything at once, as one markdown reply. */
const REPORT = [
  "**Checked `article-ramp-training.md` against its sources.** Two of five citations hold up.",
  "",
  `1. Bare link: ${LONG_URL}`,
  `2. Labelled link: [the cohort study](${LONG_URL})`,
  `3. File: \`${LONG_FILE}\``,
  "",
  LONG_ITALIC,
  "",
  "```ts",
  LONG_CODE_LINE,
  "```",
  "",
  "| Claim | Source | File | Status |",
  "| --- | --- | --- | --- |",
  `| Ramp training lifts retention by forty percent | ${LONG_URL} | \`${LONG_FILE}\` | Unconfirmed |`,
  `| Most teams finish ramp training in two weeks | [survey](${LONG_URL}) | \`article-ramp-training.md\` | Confirmed |`,
].join("\n")

const ASK = [
  `Check every citation in \`article-ramp-training.md\` and \`${LONG_FILE}\`.`,
  "",
  `Start with ${LONG_URL}`,
  "",
  LONG_ITALIC,
  "",
  "```ts",
  LONG_CODE_LINE,
  "```",
].join("\n")

const RESEARCH_AGENT = {
  id: "sim-chat-agent",
  name: "Research agent",
  threadId: "sim-agent-research-main",
}

interface OverflowHandoff {
  approvalId: string
  message: string
  answer: string
}

// The approval ids keep the `sim-agent-handoff-` prefix so the simulator's
// decided-row route (mockFetchDittoAPI) serves them.
const FEED_HANDOFF: OverflowHandoff = {
  approvalId: "sim-agent-handoff-overflow-feed",
  message: `Confirm the retention figure in \`${LONG_FILE}\` against ${LONG_URL} and quote the line that supports it.`,
  answer: REPORT,
}

const DIALOG_HANDOFF: OverflowHandoff = {
  approvalId: "sim-agent-handoff-overflow-dialog",
  message: `Cursor asked for a second read of \`article-ramp-training.md\`. Check ${LONG_URL} and reply with the citation table.`,
  answer: REPORT,
}

const HANDOFFS = [FEED_HANDOFF, DIALOG_HANDOFF]

const handoffArgs = (h: OverflowHandoff) => ({
  agent: RESEARCH_AGENT.id,
  agent_name: RESEARCH_AGENT.name,
  ownership: "personal",
  thread_id: RESEARCH_AGENT.threadId,
  message: h.message,
  source_agent_id: "main",
  source_thread_id: CHAT_OVERFLOW_THREAD_ID,
})

/** A `message_agent` call and its approval envelope. `status` is the
 * envelope's: a settled one lets an MCP exchange fold into its note. */
const handoffParts = (h: OverflowHandoff, status: string): ContentV2[] => {
  const callId = `${h.approvalId}-call`
  return [
    {
      type: "tool_call",
      content: "",
      toolCall: {
        id: callId,
        name: "message_agent",
        args: JSON.stringify(handoffArgs(h)),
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
          status,
          spec: {
            approvalId: h.approvalId,
            toolName: "message_agent",
            toolTitle: `Message agent ${RESEARCH_AGENT.name}`,
            fields: [
              { key: "agent_name", label: "Agent" },
              { key: "message", label: "Message" },
            ],
            arguments: handoffArgs(h),
          },
        }),
      },
    },
  ]
}

const text = (content: string): ContentV2 => ({ type: "text", content })

const turn = (
  id: string,
  minute: number,
  input: string,
  output: ContentV2[]
): Memory => ({
  id,
  score: 1,
  timestamp: new Date(`2026-04-30T03:${String(minute).padStart(2, "0")}:00Z`),
  vector_distance: 0.82,
  depth: 0,
  input: [text(input)],
  output,
})

const peerContext: MessageContext = {
  peerMessage: {
    messageID: "sim-chat-overflow-peer-message",
    threadID: "sim-chat-overflow-peer-thread",
    sender: {
      kind: "agent",
      address: "agent_source_checker",
      name: "Source Checker",
      username: "source-checker",
    },
    recipient: { kind: "agent", address: "agent_main", name: "Main Agent" },
    subject: `Citations for ${LONG_FILE}`,
    crossAccount: true,
    relayAnswer: true,
  },
}

/** Newest first, as the conversations feed serves them. */
export const chatOverflowConversation = (): Memory[] => [
  // Inline: the reply itself, then an agent handoff card under the turn.
  turn("sim-chat-overflow-inline", 12, ASK, [
    text(REPORT),
    text("I asked the Research agent to confirm the retention figure."),
    ...handoffParts(FEED_HANDOFF, "awaiting_confirmation"),
  ]),
  // "Message from Cursor via MCP": the same content, and a nested handoff
  // card, read inside the audit dialog.
  {
    ...turn("sim-chat-overflow-mcp", 10, ASK, [
      text(REPORT),
      text("I asked the Research agent for a second read."),
      ...handoffParts(DIALOG_HANDOFF, "applied"),
    ]),
    messageOrigin: "mcp",
    metadata: { _dittoMCPSender: { harness: "cursor" } },
  },
  // "Message from Source Checker via Ditto": a peer agent's message.
  {
    ...turn("sim-chat-overflow-peer", 8, ASK, [text(REPORT)]),
    messageOrigin: "mcp",
    messageContext: peerContext,
  },
]

/** The decided server row GET /api/v5/tool-approvals/:id answers. */
export function chatOverflowApprovalRow(
  approvalId: string
): Record<string, unknown> | undefined {
  const h = HANDOFFS.find((item) => item.approvalId === approvalId)
  if (!h) return undefined
  return {
    id: h.approvalId,
    status: "applied",
    toolName: "message_agent",
    toolTitle: `Message agent ${RESEARCH_AGENT.name}`,
    arguments: handoffArgs(h),
    result: {
      message_id: `${h.approvalId}-msg`,
      status: "completed",
      agent_id: RESEARCH_AGENT.id,
      agent_name: RESEARCH_AGENT.name,
      thread_id: RESEARCH_AGENT.threadId,
      space_name: "Personal",
      pair_id: `${h.approvalId}-reply`,
      answer: h.answer,
    },
  }
}
