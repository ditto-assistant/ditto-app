import { z } from "zod"

/**
 * Agent-to-agent handoffs (FB-128). When an agent messages another agent with
 * the backend's `message_agent` tool, the call is held for the person's
 * approval; once approved, the server sends the message into the target
 * agent's dedicated thread, waits briefly for its reply, and records the
 * outcome on the approval row as a `DirectAgentMessageResult`
 * (backend pkg/core/direct_agent_messaging.go).
 *
 * The asking chat draws that exchange as a thread under the turn that asked
 * for it, like a Slack or Discord thread, instead of a bare "Approved" card.
 * Everything here comes from the server row, never from the chat envelope.
 */

export const MESSAGE_AGENT_TOOL = "message_agent"

const nonEmpty = (value: unknown): string =>
  typeof value === "string" ? value.trim() : ""

/** The parts of `DirectAgentMessageResult` the thread draws. */
const DirectAgentMessageResultSchema = z
  .object({
    // Every recorded send has a status; a result without one is not a
    // handoff this thread can describe.
    status: z.string().min(1),
    agent_id: z.string().nullish(),
    agent_name: z.string().nullish(),
    thread_id: z.string().nullish(),
    // The resolved target's Space graph id; the backend omits it for the
    // person's own Space (ReachableAgent.SpaceKGID is "" there).
    space_kg_id: z.string().nullish(),
    space_name: z.string().nullish(),
    answer: z.string().nullish(),
  })
  .passthrough()

/**
 * Where the target agent's reply stands:
 * - `sending`: approved, and the server is still delivering it and waiting.
 * - `answered`: the agent replied; `text` is its answer when the server could
 *   read it back (it may only be in the agent's own chat).
 * - `working`: the server stopped waiting before the agent finished; the
 *   reply lands in the agent's own chat.
 * - `failed` / `canceled`: no reply is coming. The server's failure text is
 *   technical and never shown.
 */
export type AgentHandoffReply =
  | { state: "sending" }
  | { state: "answered"; text?: string }
  | { state: "working" }
  | { state: "failed" }
  | { state: "canceled" }

export interface AgentHandoff {
  /** The agent that was messaged. */
  targetAgentId: string
  targetName: string
  /** The target agent's thread that received the message. */
  targetThreadId: string
  /** The Space the target lives in, when it is not the person's own. */
  spaceName?: string
  /** The agent that asked (owner of the chat the card sits in). */
  sourceAgentId: string
  /** What the asking agent sent. */
  request: string
  reply: AgentHandoffReply
}

const replyFromResult = (
  result: z.infer<typeof DirectAgentMessageResultSchema>
): AgentHandoffReply => {
  switch (result.status) {
    case "completed": {
      const text = nonEmpty(result.answer)
      return text ? { state: "answered", text } : { state: "answered" }
    }
    case "failed":
      return { state: "failed" }
    case "canceled":
      return { state: "canceled" }
    case "pending":
    case "queued":
    case "running":
      return { state: "working" }
    default:
      // The send finished with an outcome this client does not know: say
      // no reply is coming rather than spinning forever.
      return { state: "failed" }
  }
}

/**
 * Read an approved `message_agent` row as a handoff. Returns null for any
 * other tool, an undecided or rejected row, or a row without the message, so
 * the caller keeps its ordinary approval card.
 *
 * `sending` is true while the approval is being applied (the person just
 * tapped Approve, or the row is `applying`): the thread opens at once with
 * the request and a "sending" reply instead of waiting for the result.
 */
export function agentHandoffFromApproval(
  row:
    | {
        toolName: string
        status: string
        arguments?: Record<string, unknown> | null
        result?: unknown
      }
    | undefined,
  options: { sending?: boolean } = {}
): AgentHandoff | null {
  if (!row || row.toolName !== MESSAGE_AGENT_TOOL) return null
  const args = row.arguments ?? {}
  const request = nonEmpty(args.message)
  if (!request) return null

  const applied = row.status === "applied"
  // "sending" only while the row is still undecided or being applied: a row
  // that came back rejected, failed or expired keeps its approval card.
  const inFlight = row.status === "pending" || row.status === "applying"
  if (!applied && !(options.sending && inFlight)) return null

  const parsed = DirectAgentMessageResultSchema.safeParse(row.result)
  const result = parsed.success ? parsed.data : undefined
  // An applied row always records the send's result; one that does not is not
  // a handoff this thread can describe.
  if (applied && !result) return null

  const targetName =
    nonEmpty(result?.agent_name) || nonEmpty(args.agent_name) || ""
  if (!targetName) return null

  // The Space the target actually lives in, named only outside the person's
  // own Space. Which Space that is comes from its graph id, never its name: a
  // shared Space can be called "Personal" too. The server's result carries the
  // resolved target's `space_kg_id`, omitted for the personal Space; before the
  // result exists, the call arguments' `space` is the graph id, empty for
  // personal.
  const resultSpaceName = nonEmpty(result?.space_name)
  const spaceName = resultSpaceName
    ? nonEmpty(result?.space_kg_id)
      ? resultSpaceName
      : ""
    : nonEmpty(args.space)
      ? nonEmpty(args.space_name)
      : ""

  return {
    ...(spaceName ? { spaceName } : {}),
    targetAgentId: nonEmpty(result?.agent_id) || nonEmpty(args.agent),
    targetName,
    targetThreadId: nonEmpty(result?.thread_id) || nonEmpty(args.thread_id),
    sourceAgentId: nonEmpty(args.source_agent_id),
    request,
    reply: result ? replyFromResult(result) : { state: "sending" },
  }
}
