import type { AgentJobEvent } from "@/api/agentJobs"
import type { ContentV2 } from "@/types/memory"

/**
 * A job's recorded events as a conversation, so a task that predates Router
 * code tasks renders with the chat's own message components (tool calls,
 * results, text) instead of a parallel event-card log.
 *
 * Mapping, in event order:
 * - the task prompt (and every later steer/ask) → a user turn;
 * - `agent_action` → a `tool_call` part, and the `agent_observation` that
 *   follows it → that call's `tool_result`;
 * - "think"/"message" actions, `agent_answer` and DOCX progress → text;
 * - status, startup and harness bookkeeping events → dropped (the task header
 *   shows the run's status).
 * The job's final output closes the transcript when no event carried it.
 */
export interface JobTranscriptTurn {
  id: string
  role: "user" | "assistant"
  parts: ContentV2[]
  at: string
}

const NOISE_PATTERNS = [
  "No observation",
  "IMPORTANT: YOU SHOULD NEVER ASK FOR HUMAN RESPONSE",
  "Please continue on whatever approach you think is suitable",
  "please finish the interaction",
]

const DROPPED_TYPES = new Set([
  "status",
  "status_change",
  "startup_phase",
  "iteration",
  "heartbeat",
  "error",
])

const stringField = (payload: Record<string, unknown>, key: string) =>
  typeof payload[key] === "string" ? (payload[key] as string) : ""

function eventText(event: AgentJobEvent): string {
  const p = event.payload
  return (
    stringField(p, "content") ||
    stringField(p, "message") ||
    stringField(p, "action") ||
    stringField(p, "observation") ||
    stringField(p, "answer")
  ).trim()
}

function isNoise(event: AgentJobEvent, text: string): boolean {
  const label = stringField(event.payload, "label").trim().toLowerCase()
  if (["null", "system", "recall"].includes(label)) return true
  if (!text || text === "null") return true
  return NOISE_PATTERNS.some((pattern) => text.includes(pattern))
}

/**
 * Pi can persist the same agent_action twice before a single result (distinct
 * row ids); only adjacent, byte-identical action rows are safe to collapse —
 * a real retry is separated by its observation.
 */
export function collapseAdjacentDuplicateActions(
  events: readonly AgentJobEvent[]
): AgentJobEvent[] {
  const collapsed: AgentJobEvent[] = []
  for (const event of events) {
    const previous = collapsed.at(-1)
    if (
      previous?.eventType === "agent_action" &&
      event.eventType === "agent_action" &&
      previous.payload.label === event.payload.label &&
      previous.payload.content === event.payload.content
    ) {
      continue
    }
    collapsed.push(event)
  }
  return collapsed
}

const text = (content: string): ContentV2 => ({ type: "text", content })

/** A tool call's arguments: the action's JSON as-is, else its text. */
function toolArgs(content: string): string {
  try {
    const parsed: unknown = JSON.parse(content)
    if (parsed && typeof parsed === "object") return content
  } catch {
    // Not JSON: wrap the text so the renderer still shows it.
  }
  return JSON.stringify({ input: content })
}

export function jobTranscript(input: {
  jobId: string
  prompt: string
  createdAt: string
  output?: string | null
  events: readonly AgentJobEvent[]
}): JobTranscriptTurn[] {
  const turns: JobTranscriptTurn[] = []
  if (input.prompt.trim()) {
    turns.push({
      id: `${input.jobId}:prompt`,
      role: "user",
      parts: [text(input.prompt)],
      at: input.createdAt,
    })
  }
  let assistant: JobTranscriptTurn | null = null
  let openCall: string | null = null
  const reply = (event: AgentJobEvent): JobTranscriptTurn => {
    if (!assistant) {
      assistant = {
        id: `${input.jobId}:reply:${event.id}`,
        role: "assistant",
        parts: [],
        at: event.createdAt,
      }
      turns.push(assistant)
    }
    return assistant
  }

  for (const event of collapseAdjacentDuplicateActions(input.events)) {
    const type = event.eventType
    if (DROPPED_TYPES.has(type)) continue
    const body = eventText(event)
    if (type === "user_message") {
      if (!body) continue
      assistant = null
      openCall = null
      turns.push({
        id: `${input.jobId}:user:${event.id}`,
        role: "user",
        parts: [text(body)],
        at: event.createdAt,
      })
      continue
    }
    if (type.startsWith("docx_")) {
      if (body) reply(event).parts.push(text(body))
      continue
    }
    if (isNoise(event, body)) continue
    const label = stringField(event.payload, "label").trim()
    const lower = label.toLowerCase()
    if (type === "agent_action") {
      if (lower.includes("think") || lower.includes("message")) {
        reply(event).parts.push(text(body))
        continue
      }
      if (lower.includes("finish")) {
        reply(event).parts.push(text(body))
        continue
      }
      openCall = `job-${input.jobId}-evt-${event.id}`
      reply(event).parts.push({
        type: "tool_call",
        content: "",
        toolCall: {
          id: openCall,
          name: label || "action",
          args: toolArgs(body),
        },
      })
      continue
    }
    if (type === "agent_observation") {
      if (openCall) {
        reply(event).parts.push({
          type: "tool_result",
          content: "",
          toolCallResponse: { id: openCall, output: body },
        })
        openCall = null
      } else {
        reply(event).parts.push(text(body))
      }
      continue
    }
    // agent_answer and anything else with words in it.
    reply(event).parts.push(text(body))
  }

  const output = (input.output ?? "").trim()
  if (output) {
    const last = turns.at(-1)
    const lastText =
      last?.role === "assistant"
        ? last.parts.filter((part) => part.type === "text").at(-1)?.content
        : undefined
    if (lastText?.trim() !== output) {
      if (last?.role === "assistant") last.parts.push(text(output))
      else
        turns.push({
          id: `${input.jobId}:output`,
          role: "assistant",
          parts: [text(output)],
          at: input.createdAt,
        })
    }
  }
  return turns.filter((turn) => turn.parts.length > 0)
}
